import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parseArgs, promisify} from 'node:util';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';

const run = promisify(execFile);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const directions = {left: [-1, 0], up: [0, -1], right: [1, 0], down: [0, 1]};
const degreeLimits = {yaw: 1.5, pitch: 1.5, roll: 1};
const maximumMedianFrameErrorPx = 4;
const pythonRoot = path.resolve(import.meta.dirname, '../../python');

export function requireMatchedHairAngles(report) {
  const rejected = report.views.filter(view => view.reasons.length);
  if (rejected.length) {
    throw new Error('Hair angle mismatch. Regenerate ' +
      rejected.map(view => `${view.id} (${view.reasons.join(', ')})`).join('; '));
  }
}

function validatePose(row) {
  if (row?.faces !== 1 || !Object.keys(degreeLimits).every(axis => Number.isFinite(row.angles?.[axis])) ||
      !(row.landmarks?.length >= 468) || !row.landmarks.slice(0, 468).every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) {
    throw new Error(`Could not measure a single face in ${row?.id ?? 'the requested view'}`);
  }
}

export async function checkHairAngles(baseBytes, manifest, inputFile, {python = 'python3', model, referencesOnly = false, targetSha256} = {}) {
  const inputBytes = await fs.readFile(inputFile);
  const input = JSON.parse(inputBytes.toString('utf8'));
  const baseSha256 = sha256(baseBytes);
  if (input.schema !== 'queen.hair.angle-input.v1' || input.baseSha256 !== baseSha256 || !model ||
      Object.keys(input.views ?? {}).length !== Object.keys(directions).length) {
    throw new Error('Hair angle inputs must name the exact base, the four cardinal views and a pose model');
  }
  if (targetSha256 !== undefined && input.targetSha256 !== targetSha256) {
    throw new Error('Hair angle inputs must identify the exact reviewed .queen copy by SHA-256');
  }

  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'queen-hair-angles-'));
  try {
    const images = [];
    const views = [];
    for (const [id, [yaw, pitch]] of Object.entries(directions)) {
      const index = manifest.calibration.controlNodes.findIndex(([y, p]) => y === yaw && p === pitch);
      const source = manifest.sources[index];
      const entry = input.views[id];
      if (source?.kind !== 'native-photo' || typeof entry?.reference !== 'string' ||
          (!referencesOnly && typeof entry.candidate !== 'string')) {
        throw new Error(`Missing native source or candidate for ${id}`);
      }
      const resolve = file => path.resolve(path.dirname(inputFile), file);
      const referencePath = resolve(entry.reference);
      const referenceSha256 = sha256(await fs.readFile(referencePath));
      if (referenceSha256 !== source.rgbSha256) {
        throw new Error(`Wrong ${id} reference. Use the native photo bound to control node ${index} of the base .queen`);
      }
      images.push({id: `reference-${id}`, rgb: {path: referencePath, sha256: referenceSha256}});
      const view = {id, referenceSha256, reasons: []};
      if (entry.editTarget !== undefined) {
        if (typeof entry.editTarget !== 'string' || !entry.editTarget) throw new Error(`Invalid edit target for ${id}`);
        const output = path.join(temp, `edit-target-${id}.png`);
        await run(python, [path.join(pythonRoot, 'normalize_preserved_image.py'), '--native', resolve(entry.editTarget),
          '--output', output, '--receipt', output + '.json']);
        const {source: original} = JSON.parse(await fs.readFile(output + '.json', 'utf8'));
        if (sha256(await fs.readFile(output)) !== referenceSha256) {
          throw new Error(`Wrong ${id} edit target. Its normalized RGB must be the exact native photo`);
        }
        view.editTargetSha256 = original.sha256;
      }
      if (!referencesOnly) {
        const output = path.join(temp, `candidate-${id}.png`);
        await run(python, [path.join(pythonRoot, 'normalize_preserved_image.py'), '--native', resolve(entry.candidate),
          '--output', output, '--receipt', output + '.json', '--require-transparency']);
        const {source: original, output: normalized} = JSON.parse(await fs.readFile(output + '.json', 'utf8'));
        view.candidateSha256 = original.sha256;
        view.normalizedCandidateSha256 = normalized.sha256;
        images.push({id, rgb: normalized});
      }
      views.push(view);
    }
    const measureInput = path.join(temp, 'input.json');
    const measureOutput = path.join(temp, 'measurements.json');
    await fs.writeFile(measureInput, JSON.stringify({schema: 'queen.native-pose.input.v1', images}));
    await run(python, [path.join(pythonRoot, 'measure_native_pose.py'), '--manifest', measureInput,
      '--model', model, '--output', measureOutput]);
    const {rows, modelSha256} = JSON.parse(await fs.readFile(measureOutput, 'utf8'));
    const poses = new Map(rows.map(row => [row.id, row]));
    for (const view of views) {
      const reference = poses.get(`reference-${view.id}`);
      validatePose(reference);
      view.referenceDegrees = reference.angles;
      if (referencesOnly) continue;
      const candidate = poses.get(view.id);
      validatePose(candidate);
      view.candidateDegrees = candidate.angles;
      view.deltaDegrees = {};
      for (const [axis, maximum] of Object.entries(degreeLimits)) {
        const delta = ((candidate.angles[axis] - reference.angles[axis] + 540) % 360) - 180;
        view.deltaDegrees[axis] = delta;
        if (Math.abs(delta) > maximum) view.reasons.push(`${axis} ${delta.toFixed(2)}° exceeds ±${maximum}°`);
      }
      // Compare in the original frame, without translating or scaling either face.
      const errors = reference.landmarks.slice(0, 468).map(([x, y], i) =>
        Math.hypot((x - candidate.landmarks[i][0]) * manifest.size[0], (y - candidate.landmarks[i][1]) * manifest.size[1])
      ).sort((a, b) => a - b);
      view.medianFrameErrorPx = (errors[233] + errors[234]) / 2;
      if (view.medianFrameErrorPx > maximumMedianFrameErrorPx) {
        view.reasons.push(`frame error ${view.medianFrameErrorPx.toFixed(2)} px exceeds ${maximumMedianFrameErrorPx} px`);
      }
    }
    return {schema: 'queen.hair.angle-review.v1', baseSha256, targetSha256, inputSha256: sha256(inputBytes), modelSha256, referencesOnly,
      degreeLimits, maximumMedianFrameErrorPx, views, passed: views.every(view => !view.reasons.length)};
  } finally {
    await fs.rm(temp, {recursive: true, force: true});
  }
}

async function main(args) {
  const {values} = parseArgs({args, options: {
    base: {type: 'string'}, angles: {type: 'string'}, out: {type: 'string'}, python: {type: 'string'},
    model: {type: 'string'}, 'references-only': {type: 'boolean'}, help: {type: 'boolean'},
  }});
  if (values.help) {
    console.log('queen:hair:check-angles --base BASE.queen --angles ANGLES.json --model FACE_LANDMARKER.task [--python PYTHON] [--references-only] [--out REPORT.json]');
    return;
  }
  if (!values.base || !values.angles || !values.model) throw new Error('--base, --angles and --model required');
  const base = await fs.readFile(values.base);
  const {manifest} = await decodeRuntimePortrait(base);
  const report = await checkHairAngles(base, manifest, values.angles, {
    python: values.python, model: values.model, referencesOnly: values['references-only'],
  });
  const json = JSON.stringify(report, null, 2) + '\n';
  if (values.out) await fs.writeFile(values.out, json, {flag: 'wx'});
  console.log(json);
  requireMatchedHairAngles(report);
}

if (process.argv[1] === import.meta.filename) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
