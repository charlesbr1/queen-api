import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {selectExpressionViews, readSelectedExpressions, expressionRetryPrompt} from '../lib/expression-quality.mjs';
import {nativeExpression} from '../lib/expression-stages.mjs';
import {fileRecord, readJson, freshJson} from '../lib/files.mjs';
import {png} from './fixture-stage.mjs';
import {HeadPipelineError} from '../lib/errors.mjs';
import {summarizeNativeSelection} from '../../portrait-build/native-quality-summary.mjs';
import {measureFrontalMouthSupport,needsFrontalMouthSupport} from '../lib/native-mouth-support.mjs';
import {configureNativeCaptionFixture} from './native-caption-fixture.mjs';
import {prepareNativeManifest,verifyNativeManifest} from '../lib/native-prompt-expansion.mjs';

async function setup(t, acceptedAttempt = 2, corrupt = false, captions = false) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'queen-expression-quality-')));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const out = path.join(root, 'selection'); await fs.mkdir(out);
  const photo = path.join(root, 'photo.png'); await fs.writeFile(photo, png(768));
  const rgb = await fileRecord(photo), landmarks = path.join(root, 'vision.json');
  await freshJson(landmarks, {imageSize: [768, 768], regions: {fixture: true}});
  const requests = ['good-mouth', 'closed-eye'].map((id, i) => ({id, anchor: 0,
    channel: i ? 'blink' : 'jawOpen', amount: 1, label: id, prompt: 'Native ' + id}));
  const frames = requests.map(row => ({...row, rgb, generationId: row.id}));
  const recipe = {model: 'AbstractFramework/flux.2-klein-4b-4bit', revision: '4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd', steps: 4, guidance: 1, seed: 86};
  const input = {role: 'original-photo', path: photo, sha256: rgb.sha256};
  let manifest = {schema: 'queen.face.expression-input.v1', rootPhoto: rgb,
    frames: requests.map(row => ({id: row.id, input, expression: {[row.channel]: 1}, prompt: row.prompt}))};
  const native = {schema: 'queen.face.expression-generation.v1', status: 'complete', targetPackUsed: false,
    posedGuideUsed: false, rootPhoto: rgb, recipe,
    frames: manifest.frames.map(row => ({...row, sha256: rgb.sha256}))};
  const receipt = path.join(root, 'native.json'); await freshJson(receipt, native);
  for (const row of frames) row.generationReceipt = await fileRecord(receipt);
  const generated = [];
  const ctx = {stagePaths: {visionExpressions: out}, runtime: {sources: {expressionFlux: 'generate', expressionMeasure: 'measure'}},
    run: async command => {
      const args = command.args;
      if (command.executable === 'vision') {
        await fs.copyFile(landmarks, args[1]); return;
      }
      const source = (await readJson(args[2])).value, destination = args[4];
      if (command.executable === 'pythonFlux') {
        generated.push(source); await fs.mkdir(destination);
        for (const row of source.frames) await fs.copyFile(photo, path.join(destination, row.id + '.png'));
        await freshJson(path.join(destination, 'receipt.json'), {...native,
          manifestSha256: (await fileRecord(args[2])).sha256,
          frames: source.frames.map(row => ({...row, sha256: corrupt ? '0'.repeat(64) : rgb.sha256}))});
      } else {
        await freshJson(destination, {schema: 'queen.expression-quality.v1', rows: source.frames.map(row => ({id: row.id,
          imageSha256: row.rgb.sha256, accepted: row.id === 'good-mouth' || row.qualityAttempt >= acceptedAttempt}))});
      }
    }};
  const validate = (receipt, row) => nativeExpression(receipt, row, row.rgb.sha256, rgb.sha256, rgb.sha256);
  let captionCalls=[];
  if(captions){
    captionCalls=await configureNativeCaptionFixture(ctx,root);
    const folder=path.join(root,'expression-manifest');await fs.mkdir(folder);ctx.stagePaths.expressionManifest=folder;
    const original=manifest;manifest=await prepareNativeManifest(ctx,folder,original);
    await freshJson(path.join(folder,'manifest.json'),manifest);
    const proofs=await verifyNativeManifest(ctx,folder,manifest,original.frames);
    native.frames=manifest.frames.map(row=>({...row,sha256:rgb.sha256}));await fs.writeFile(receipt,JSON.stringify(native));
    for(const row of frames){row.instructionPrompt=row.prompt;row.prompt=manifest.frames.find(f=>f.id===row.id).prompt;
      row.promptExpansion=proofs.get(row.id);row.generationReceipt=await fileRecord(receipt);}
  }
  return {captionCalls,ctx, out, initial: {frames}, head: {nodes: [{rgb, landmarks: await fileRecord(landmarks)}]}, manifest, validate, generated};
}

test('expression acquisition keeps accepted photos and retries only rejected frames from the same anchor', async t => {
  const f = await setup(t);
  await selectExpressionViews(f.ctx, f.out, f.initial, f.head, f.manifest, f.validate);
  assert.equal(f.generated.length, 2);
  for (const m of f.generated) {
    assert.deepEqual(m.frames.map(row => row.id), ['closed-eye']);
    assert.deepEqual(m.frames[0].input, f.manifest.frames[1].input);
  }
  const rows = await readSelectedExpressions(f.ctx, f.initial, f.validate);
  assert.equal(rows[0].rgb.path, f.initial.frames[0].rgb.path);
  assert.equal(rows[0].qualityAttempt, 0); assert.equal(rows[1].qualityAttempt, 2);
  assert.equal(rows[1].prompt, expressionRetryPrompt(f.initial.frames[1], 2));
});

test('expression retries stop at two without publishing an incomplete selection', async t => {
  const f = await setup(t, 3);
  await assert.rejects(selectExpressionViews(f.ctx, f.out, f.initial, f.head, f.manifest, f.validate),
    error => error.code === 'NATIVE_EXPRESSION_QUALITY');
  assert.equal(f.generated.length, 2);
  await assert.rejects(fs.access(path.join(f.out, 'selection.json')));
  const report = (await readJson(path.join(f.out, 'selection.failed.json'))).value;
  assert.deepEqual(report.rejected, ['closed-eye']); assert.equal(report.attempts.length, 4);
});

test('native retry image provenance is checked before an accepted measurement can select it', async t => {
  const f = await setup(t, 1, true);
  await assert.rejects(selectExpressionViews(f.ctx, f.out, f.initial, f.head, f.manifest, f.validate),
    error => error.code === 'CACHE_EXPRESSION');
  assert.equal(f.generated.length, 1);
});

test('selected retry cannot silently change its prompt or immutable landmark file', async t => {
  const f = await setup(t, 1);
  await selectExpressionViews(f.ctx, f.out, f.initial, f.head, f.manifest, f.validate);
  const file = path.join(f.out, 'selection.json'), selection = (await readJson(file)).value;
  selection.frames[1].prompt += ' move the head';
  await fs.writeFile(file, JSON.stringify(selection));
  await assert.rejects(readSelectedExpressions(f.ctx, f.initial, f.validate), error => error.code === 'CONTRACT');
  selection.frames[1].prompt = expressionRetryPrompt(f.initial.frames[1], 1);
  await fs.writeFile(file, JSON.stringify(selection));
  await fs.writeFile(selection.frames[1].landmarks.path, '{}');
  await assert.rejects(readSelectedExpressions(f.ctx, f.initial, f.validate), error => error.code === 'HASH_MISMATCH');
});

test('accepted initial bank launches no new inference', async t => {
  const f = await setup(t, 0);
  await selectExpressionViews(f.ctx, f.out, f.initial, f.head, f.manifest, f.validate);
  assert.equal(f.generated.length, 0);
  assert.equal((await readSelectedExpressions(f.ctx, f.initial, f.validate)).length, 2);
});


test('captioned expression retries preserve accepted images and expand the original instruction once per attempt',async t=>{
 const f=await setup(t,2,false,true);
 await selectExpressionViews(f.ctx,f.out,f.initial,f.head,f.manifest,f.validate);
 assert.equal(f.captionCalls.length,4); // two initial expressions, two refused-blink retries
 assert.equal(f.generated.length,2);assert.ok(f.generated.every(m=>m.frames.length===1&&m.frames[0].id==='closed-eye'));
 for(const m of f.generated){assert.equal((m.frames[0].prompt.match(/Photograph:/g)||[]).length,1);}
 const rows=await readSelectedExpressions(f.ctx,f.initial,f.validate);
 assert.deepEqual(rows[0].rgb,f.initial.frames[0].rgb);assert.deepEqual(rows[0].promptExpansion,f.initial.frames[0].promptExpansion);
 assert.equal(rows[1].qualityAttempt,2);assert.equal(rows[1].instructionPrompt,'Native closed-eye');
 const file=path.join(f.out,'selection.json'),selection=(await readJson(file)).value;
 selection.frames[1].promptExpansion=selection.frames[0].promptExpansion;await fs.writeFile(file,JSON.stringify(selection));
 await assert.rejects(readSelectedExpressions(f.ctx,f.initial,f.validate),e=>e.code==='CONTRACT');
});

function nativeMouthVision(gap){
 const outer=Array.from({length:14},()=>[360,500]);outer[13]=[300,500];outer[7]=[420,500];
 const eye=x=>[[x,400],[x+5,397],[x+15,397],[x+20,400],[x+15,403],[x+5,403]];
 return {imageSize:[768,768],regions:{outerLips:outer,
  innerLips:[[325,500-gap/2],[360,500-gap/2],[395,500-gap/2],[395,500+gap/2],[360,500+gap/2],[325,500+gap/2]],
  leftEye:eye(280),rightEye:eye(430)}};
}

test('a visibly open native endpoint can still fail full V1 speech coverage',()=>{
 const weak=measureFrontalMouthSupport(nativeMouthVision(0),nativeMouthVision(18));
 assert.equal(weak.accepted,false);assert.equal(weak.action,'acquire-larger-native-mouth-opening');
 assert.ok(weak.requiredIncreaseInAnchorPixels>37&&weak.missingIncreasePixels>20);
 const ample=measureFrontalMouthSupport(nativeMouthVision(0),nativeMouthVision(50));
 assert.equal(ample.accepted,true);assert.equal(ample.geometryChanged,false);
 assert.throws(()=>measureFrontalMouthSupport(nativeMouthVision(0),{regions:{}}),/lip contours/);
 const recipe={expressionComposition:'portrait-v1-features'};
 assert.equal(needsFrontalMouthSupport(recipe,{anchor:0,channel:'blink',amount:1}),false);
 assert.equal(needsFrontalMouthSupport(recipe,{anchor:0,channel:'jawOpen',amount:.5}),false);
 assert.equal(needsFrontalMouthSupport(recipe,{anchor:1,channel:'jawOpen',amount:1}),false);
});

test('native endpoint support uses independent mouth frames and is invariant to pose translation and roll',()=>{
 const transform=(v,scale,angle,dx,dy)=>({imageSize:v.imageSize,regions:Object.fromEntries(Object.entries(v.regions).map(([k,points])=>[k,points.map(([x,y])=>[scale*(Math.cos(angle)*x-Math.sin(angle)*y)+dx,scale*(Math.sin(angle)*x+Math.cos(angle)*y)+dy])]))});
 const a=nativeMouthVision(1),b=nativeMouthVision(50);
 const first=measureFrontalMouthSupport(a,b),moved=measureFrontalMouthSupport(transform(a,1,.2,8,10),transform(b,1.4,-.1,-20,15));
 assert.ok(Math.abs(first.availableIncreaseInAnchorPixels-moved.availableIncreaseInAnchorPixels)<1e-9);
 assert.ok(Math.abs(first.requiredIncreaseInAnchorPixels-moved.requiredIncreaseInAnchorPixels)<1e-9);
 assert.equal(moved.accepted,true);
});

test('portrait acquisition retries only the under-supported native mouth and rechecks it before preparation',async t=>{
 const f=await setup(t,0);f.ctx.runtime.recipe={expressionComposition:'portrait-v1-features'};
 const anchorPath=f.head.nodes[0].landmarks.path;await fs.writeFile(anchorPath,JSON.stringify(nativeMouthVision(0)));
 f.head.nodes[0].landmarks=await fileRecord(anchorPath);
 const originalRun=f.ctx.run;f.ctx.run=async command=>{
  if(command.executable==='vision'){
   await freshJson(command.args[1],nativeMouthVision(command.args[1].includes('pass-0')?18:50));return;
  }
  return originalRun(command);
 };
 await selectExpressionViews(f.ctx,f.out,f.initial,f.head,f.manifest,f.validate);
 assert.equal(f.generated.length,1);assert.deepEqual(f.generated[0].frames.map(r=>r.id),['good-mouth']);
 const file=path.join(f.out,'selection.json'),selection=(await readJson(file)).value;
 const first=selection.attempts.find(a=>a.frame.id==='good-mouth');
 assert.equal(first.quality.accepted,false);assert.equal(first.quality.nativeFrontalMouthSupport.accepted,false);
 const raw=(await readJson(path.join(f.out,'pass-0','quality.json'))).value;
 assert.equal(raw.rows.find(r=>r.id==='good-mouth').accepted,true);
 const rows=await readSelectedExpressions(f.ctx,f.initial,f.validate,f.head);
 assert.equal(rows[1].qualityAttempt,0);assert.deepEqual(rows[1].rgb,f.initial.frames[1].rgb);
 assert.equal(rows[0].qualityAttempt,1);
 // Even a stale or modified selection cannot bypass the repeated native gate.
 await fs.writeFile(rows[0].landmarks.path,JSON.stringify(nativeMouthVision(18)));
 selection.frames[0].landmarks=await fileRecord(rows[0].landmarks.path);
 await fs.writeFile(file,JSON.stringify(selection));
 await assert.rejects(readSelectedExpressions(f.ctx,f.initial,f.validate,f.head),e=>e.code==='NATIVE_EXPRESSION_QUALITY');
});

test('insufficient native mouth stops after two targeted retries without discarding accepted blink evidence',async t=>{
 const f=await setup(t,0);f.ctx.runtime.recipe={expressionComposition:'portrait-v1-features'};
 const anchorPath=f.head.nodes[0].landmarks.path;await fs.writeFile(anchorPath,JSON.stringify(nativeMouthVision(0)));
 f.head.nodes[0].landmarks=await fileRecord(anchorPath);
 const originalRun=f.ctx.run;f.ctx.run=async command=>{
  if(command.executable==='vision'){await freshJson(command.args[1],nativeMouthVision(18));return;}
  return originalRun(command);
 };
 await assert.rejects(selectExpressionViews(f.ctx,f.out,f.initial,f.head,f.manifest,f.validate),e=>e.code==='NATIVE_EXPRESSION_QUALITY');
 assert.equal(f.generated.length,2);assert.ok(f.generated.every(m=>m.frames.length===1&&m.frames[0].id==='good-mouth'));
 const report=(await readJson(path.join(f.out,'selection.failed.json'))).value;
 assert.deepEqual(report.rejected,['good-mouth']);assert.deepEqual(report.frames.map(f=>f.id),['closed-eye']);
 assert.equal(report.attempts.filter(a=>a.quality.nativeFrontalMouthSupport?.accepted===false).length,3);
 await assert.rejects(fs.access(path.join(f.out,'selection.json')));
});


test('a stopped caption retains earlier decisions without exhausting the refused role or generating a retry photo',async t=>{
 const f=await setup(t,2,false,true),run=f.ctx.run;
 const stopped=new HeadPipelineError('TIMEOUT','Native command deadline exceeded');
 f.ctx.run=async command=>{if(command.executable==='pythonPrompt')throw stopped;return run(command);};
 await assert.rejects(selectExpressionViews(f.ctx,f.out,f.initial,f.head,f.manifest,f.validate),e=>e===stopped);
 const report=(await readJson(path.join(f.out,'selection.failed.json'))).value;
 assert.equal(f.generated.length,0);assert.equal(f.captionCalls.length,2);
 assert.equal(report.attempts.length,2);assert.deepEqual(report.frames.map(r=>r.id),['good-mouth']);
 assert.deepEqual(report.unfinished,['closed-eye']);assert.deepEqual(report.rejected,[]);
 assert.deepEqual(report.termination,{kind:'incomplete',phase:'prompt-preparation',attempt:1,error:{code:'TIMEOUT',message:'Native command deadline exceeded'}});
 assert.equal(report.attempts[1].quality.accepted,false);
 for(const a of report.attempts)await fileRecord(a.measurement.path,{expected:a.measurement});
 const summary=summarizeNativeSelection(report,['good-mouth','closed-eye']);
 assert.equal(summary.counts.firstCandidate,1);assert.equal(summary.counts.unfinished,1);assert.equal(summary.counts.rejected,0);
 await assert.rejects(fs.access(path.join(f.out,'selection.json')));
});

test('a failed retry photograph cannot erase accepted siblings or leak native errors into its partial selection',async t=>{
 const f=await setup(t),run=f.ctx.run,stopped=new Error('private child stderr');
 f.ctx.run=async command=>{if(command.executable==='pythonFlux')throw stopped;return run(command);};
 await assert.rejects(selectExpressionViews(f.ctx,f.out,f.initial,f.head,f.manifest,f.validate),e=>e===stopped);
 const report=(await readJson(path.join(f.out,'selection.failed.json'))).value;
 assert.equal(report.termination.phase,'photographic-acquisition');assert.equal(report.termination.error.code,'IO_ERROR');
 assert.ok(!JSON.stringify(report).includes('private child stderr'));assert.deepEqual(report.unfinished,['closed-eye']);
 assert.equal(report.frames[0].rgb.sha256,f.initial.frames[0].rgb.sha256);
 await assert.rejects(fs.access(path.join(f.out,'selection.json')));
});
