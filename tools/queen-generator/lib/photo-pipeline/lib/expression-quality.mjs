import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord, readJson, freshJson, canonical, within} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat,safeError} from './errors.mjs';
import {prepareNativeManifest,verifyNativeManifest,verifyNativeCaption} from './native-prompt-expansion.mjs';
import {measureFrontalMouthSupport,needsFrontalMouthSupport} from './native-mouth-support.mjs';

export const EXPRESSION_RETRIES = 2;

export function expressionRetryPrompt(request, attempt, {fullSpeechEndpoint=false}={}) {
  requireThat(Number.isInteger(attempt) && attempt >= 0 && attempt <= EXPRESSION_RETRIES,
    'CONTRACT', 'Expression retry budget exceeded');
  const instruction=request.instructionPrompt??request.prompt;
  if (!attempt) return instruction;
  const blink = (request.amount ?? 1) === 1 ? [
    ' Close both eyes completely and gently, as if sleeping. Upper and lower eyelids must meet across the full width of both eyes. No iris, pupil or white of either eye remains visible. Keep the head angle, mouth, eyebrows and lighting unchanged.',
    ' Photograph the exact same pose with both eyes fully shut at the end of a natural blink. Show continuous relaxed closed eyelids with fine lashes, without any gap exposing eyeballs. Do not squint or move the face.',
  ] : [
    ' Keep both eyelids partially closed to the requested amount, equally on both eyes. Keep some iris visible. Preserve the head angle, mouth and eyebrows.',
    ' Show the intermediate stage of a natural bilateral blink exactly as requested, neither fully open nor fully closed. Preserve the face and its pose.',
  ];
  const mouth = [
    ' Open the mouth clearly by lowering the jaw, with a visible gap between the lips and natural teeth inside. Preserve the head angle, eyes, lighting and identity.',
    ' Photograph this same face and head pose in the requested open-mouth expression. Keep the tongue inside the mouth, the lips separated, and the teeth anatomically natural.',
  ];
  const fullMouth = [
    ' Show a full, comfortable speaking opening, saying AH with the jaw lowered and relaxed lips. The opening is visibly larger than slightly parted lips. Keep the head angle, eyes, lighting and identity unchanged.',
    ' Photograph the full open stage of a natural spoken AH. Lower the jaw so the mouth forms a clear open oval, rather than a small parted-lip expression. Keep the head fixed, the tongue inside, and the teeth anatomically natural.',
  ];
  return instruction + (request.channel === 'blink' ? blink : fullSpeechEndpoint ? fullMouth : mouth)[attempt - 1];
}

async function record(file) {
  const {path: p, sha256, bytes} = await fileRecord(file);
  return {path: p, sha256, bytes};
}

/** Acquire only refused expressions, always from their immutable head anchor.
 * Each pass records its own requests, native receipts and measurements. The
 * first accepted image is final; retries never overwrite a successful frame.
 */
export async function selectExpressionViews(ctx, out, initial, head, manifest, validateNative) {
  const sources = ctx.runtime.sources, attempts = [], selected = new Map();
  let pending = initial.frames.map(frame => ({...frame, qualityAttempt: 0}));
  let stoppedAttempt=0,phase='preparation';
  try {
    for (let attempt = 0; attempt <= EXPRESSION_RETRIES; attempt++) {
      stoppedAttempt=attempt;phase='preparation';
      const folder = path.join(out, 'pass-' + attempt);
      await fs.mkdir(folder, {mode: 0o700});
      if (attempt) {
        const frames = pending.map(frame => {
          const original = manifest.frames.find(row => row.id === frame.id);
          return {...original, prompt: expressionRetryPrompt(frame, attempt,{fullSpeechEndpoint:needsFrontalMouthSupport(ctx.runtime.recipe,frame)})};
        });
        const input = path.join(folder, 'manifest.json'), native = path.join(folder, 'native');
        phase='prompt-preparation';
        const expanded=await prepareNativeManifest(ctx,folder,{...manifest,frames});
        const proofs=await verifyNativeManifest(ctx,folder,expanded,frames);
        await freshJson(input,expanded);
        phase='photographic-acquisition';
        await ctx.run({executable: 'pythonFlux', args: [sources.expressionFlux, '--manifest', input, '--output', native]}, {out});
        phase='photographic-provenance';
        const receipt = await record(path.join(native, 'receipt.json'));
        const generated = (await readJson(receipt.path)).value;
        requireThat(generated.manifestSha256 === (await record(input)).sha256 && generated.frames.length === frames.length,
          'CONTRACT', 'Expression retry receipt differs from the exact request');
        pending = await Promise.all(pending.map(async frame => {
          const request = expanded.frames.find(row => row.id === frame.id);
          const rgb = await imageRecord(path.join(native, frame.id + '.png'), {size: 768});
          const candidate = {...frame, prompt: request.prompt, generationId: frame.id, rgb,
            generationReceipt: receipt, inferenceRun: true, qualityAttempt: attempt,
            ...(proofs.has(frame.id)?{promptExpansion:proofs.get(frame.id)}:{})};
          validateNative(generated, candidate);
          return candidate;
        }));
      }
      phase='measurement';
      for (const frame of pending) {
        const vision = path.join(folder, frame.id + '.json');
        await ctx.run({executable: 'vision', args: [frame.rgb.path, vision]}, {out});
        frame.landmarks = await record(vision);
        const measured = (await readJson(vision)).value;
        requireThat(canonical(measured.imageSize) === '[768,768]' && measured.regions,
          'VISION', 'Native expression landmarks required');
      }
      let eyelidMeasurements;
      if (sources.eyelidMeasure) {
        const input = path.join(folder, 'eyelids-input.json'), output = path.join(folder, 'eyelids.json');
        await freshJson(input, {schema: 'queen.native-eyelids.input.v1', images: [
          ...head.nodes.map((row, i) => ({id: 'head-' + i, rgb: row.rgb})),
          ...pending.filter(row => row.channel === 'blink').map(row => ({id: row.id, rgb: row.rgb})),
        ]});
        await ctx.run({executable: 'pythonEyelids', args: [sources.eyelidMeasure, '--manifest', input,
          '--model', sources.eyelidModel, '--output', output]}, {out});
        eyelidMeasurements = await record(output);
      }
      const input = path.join(folder, 'quality-input.json'), output = path.join(folder, 'quality.json');
      await freshJson(input, {schema: 'queen.expression-quality.input.v1', eyelidMeasurements,
        frames: pending.map(frame => ({...frame, anchorRgb: head.nodes[frame.anchor].rgb,
          anchorLandmarks: head.nodes[frame.anchor].landmarks}))});
      await ctx.run({executable: 'pythonScientific', args: [sources.expressionMeasure, '--manifest', input, '--output', output]}, {out});
      const quality = (await readJson(output)).value;
      requireThat(quality.schema === 'queen.expression-quality.v1' && quality.rows.length === pending.length,
        'CONTRACT', 'Expression quality report is incomplete');
      let qualityPath=output;
      if(pending.some(frame=>needsFrontalMouthSupport(ctx.runtime.recipe,frame))){
        quality.rawMeasurement=await record(output);
        for(const frame of pending){
          if(!needsFrontalMouthSupport(ctx.runtime.recipe,frame))continue;
          const anchor=await readJson(head.nodes[frame.anchor].landmarks.path,{expected:head.nodes[frame.anchor].landmarks});
          const measured=await readJson(frame.landmarks.path,{expected:frame.landmarks});
          const support=measureFrontalMouthSupport(anchor.value,measured.value);
          const matches=quality.rows.filter(row=>row.id===frame.id&&row.imageSha256===frame.rgb.sha256);
          requireThat(matches.length===1&&typeof matches[0].accepted==='boolean','CONTRACT','Native mouth support/image binding differs');
          matches[0].nativeFrontalMouthSupport=support;
          matches[0].accepted=matches[0].accepted&&support.accepted;
        }
        quality.accepted=quality.rows.every(row=>row.accepted);
        qualityPath=path.join(folder,'delivery-quality.json');
        await freshJson(qualityPath,quality);
      }
      phase='qualification';
      const rejected = [];
      for (const frame of pending) {
        const rows = quality.rows.filter(row => row.id === frame.id && row.imageSha256 === frame.rgb.sha256);
        requireThat(rows.length === 1 && typeof rows[0].accepted === 'boolean', 'CONTRACT', 'Expression quality/image binding differs');
        attempts.push({frame, quality: rows[0], measurement: await record(qualityPath), ...(eyelidMeasurements ? {eyelidMeasurements} : {})});
        if (rows[0].accepted) selected.set(frame.id, frame);
        // A retry prompt must always be based on the original request.
        else rejected.push({...frame, prompt: initial.frames.find(row => row.id === frame.id).prompt});
      }
      pending = rejected;
      if (!pending.length) break;
    }
  } catch(error) {
    // Preserve completed decisions even when the next caption, photograph or
    // measurement stops. An unfinished role is not an exhausted quality budget;
    // neither this report nor an accepted sibling can authorize compilation.
    const safe=safeError(error);
    try {
      await freshJson(path.join(out,'selection.failed.json'),{
        schema:'queen.expression-selection.v1',status:'failed',attempts,
        frames:initial.frames.map(row=>selected.get(row.id)).filter(Boolean),
        rejected:[],unfinished:initial.frames.filter(row=>!selected.has(row.id)).map(row=>row.id),
        termination:{kind:'incomplete',phase,attempt:stoppedAttempt,error:{code:safe.code,message:safe.message}},
        visualAccepted:false,
      });
    } catch(reportError) {
      // Keep the producing failure primary if diagnostic storage also fails.
      error.selectionEvidenceUnavailable={code:safeError(reportError).code};
    }
    throw error;
  }
  const complete = pending.length === 0;
  await freshJson(path.join(out, complete ? 'selection.json' : 'selection.failed.json'), {
    schema: 'queen.expression-selection.v1', status: complete ? 'complete' : 'failed',
    attempts, frames: initial.frames.map(row => selected.get(row.id)).filter(Boolean),
    rejected: pending.map(row => row.id), visualAccepted: false,
  });
  requireThat(complete, 'NATIVE_EXPRESSION_QUALITY', 'Native expressions rejected after bounded retries: ' + pending.map(row => row.id).join(', '));
  // Preparation independently remeasures all selected photographs together.
  if (sources.eyelidMeasure) {
    const input = path.join(out, 'eyelids-input.json');
    await freshJson(input, {schema: 'queen.native-eyelids.input.v1', images: [
      ...head.nodes.map((row, i) => ({id: 'head-' + i, rgb: row.rgb})),
      ...[...selected.values()].filter(row => row.channel === 'blink').map(row => ({id: row.id, rgb: row.rgb})),
    ]});
    await ctx.run({executable: 'pythonEyelids', args: [sources.eyelidMeasure, '--manifest', input,
      '--model', sources.eyelidModel, '--output', path.join(out, 'eyelids.json')]}, {out});
  }
}

export async function readSelectedExpressions(ctx, initial, validateNative, head) {
  const root = ctx.stagePaths.visionExpressions;
  const selection = (await readJson(path.join(root, 'selection.json'))).value;
  requireThat(selection.schema === 'queen.expression-selection.v1' && selection.status === 'complete'
    && selection.frames.length === initial.frames.length, 'CONTRACT', 'Complete selected expressions required');
  const seen = new Set();
  for (const frame of selection.frames) {
    const original = initial.frames.find(row => row.id === frame.id);
    requireThat(original && !seen.has(frame.id), 'CONTRACT', 'Unique selected expression IDs required');
    seen.add(frame.id);
    if(ctx.runtime.recipe?.nativePromptInstructionPolicy){
      const manifest=(await readJson(path.join(ctx.stagePaths.expressionManifest,'manifest.json'))).value;
      const base=manifest.frames.find(r=>r.id===frame.id);
      requireThat(base&&frame.instructionPrompt===original.instructionPrompt,'CONTRACT','Selected expression instruction changed');
      await verifyNativeCaption(ctx,frame.promptExpansion,{...base,prompt:expressionRetryPrompt(original,frame.qualityAttempt,{fullSpeechEndpoint:needsFrontalMouthSupport(ctx.runtime.recipe,frame)})},
        {...base,prompt:frame.prompt},[base.input]);
    }else requireThat(frame.prompt===expressionRetryPrompt(original,frame.qualityAttempt,{fullSpeechEndpoint:needsFrontalMouthSupport(ctx.runtime.recipe,frame)}),'CONTRACT','Selected expression prompt differs');
    requireThat(frame.anchor === original.anchor && frame.channel === original.channel && (frame.amount ?? 1) === (original.amount ?? 1),
      'CONTRACT', 'Selected expression differs from its bounded request');
    requireThat(within(root, frame.landmarks.path), 'CONTRACT', 'Selected expression landmarks escaped their stage');
    if (frame.qualityAttempt === 0) {
      requireThat(canonical(frame.rgb) === canonical(original.rgb) && canonical(frame.generationReceipt) === canonical(original.generationReceipt)
        && frame.generationId === original.generationId && canonical(frame.promptExpansion??null)===canonical(original.promptExpansion??null), 'CONTRACT', 'Initial selected observation changed');
    } else requireThat(within(root, frame.rgb.path) && within(root, frame.generationReceipt.path), 'CONTRACT', 'Selected retry escaped its stage');
    for (const file of [frame.rgb, frame.landmarks, frame.generationReceipt]) await fileRecord(file.path, {expected: file});
    validateNative((await readJson(frame.generationReceipt.path)).value, frame);
    if(needsFrontalMouthSupport(ctx.runtime.recipe,frame)){
      requireThat(head?.nodes?.[frame.anchor]?.landmarks,'CONTRACT','Bound native head required for mouth support');
      const anchor=head.nodes[frame.anchor].landmarks;
      const support=measureFrontalMouthSupport((await readJson(anchor.path,{expected:anchor})).value,
        (await readJson(frame.landmarks.path,{expected:frame.landmarks})).value);
      requireThat(support.accepted,'NATIVE_EXPRESSION_QUALITY','Selected native mouth cannot cover the V1 speech aperture');
    }
  }
  return selection.frames;
}
