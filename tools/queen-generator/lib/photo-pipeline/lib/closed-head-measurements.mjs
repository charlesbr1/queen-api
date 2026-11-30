import fs from 'node:fs/promises';
import path from 'node:path';
import {readJson, freshJson, fileRecord} from './files.mjs';
import {imageRecord} from './images.mjs';
import {measurePoseFile, readPoseFile} from './native-pose.mjs';
import {requireThat} from './errors.mjs';

// Cache reuse is bound to the actual 768px image, never its 1024px parent.
// The raw detector documents remain intact and the fitter consumes only the
// reconciled Vision87 file produced by observedPrepare.
export async function prepareClosedHeadMeasurements(ctx, bankFile, out) {
  const {value:bank, record:source} = await readJson(bankFile);
  requireThat(ctx.runtime.recipe.nativePosePolicy && bank.nodes?.length >= 3,
    'CONFIG', 'Observed head preparation requires independent native measurements');
  await fs.mkdir(out, {mode:0o700});
  const rows = [];
  for (const node of bank.nodes) {
    const rgb = await imageRecord(node.rgb.path, {size:768, expected:node.rgb});
    let measurement, value;
    if (node.pointId === 0) {
      ({record:measurement, value} = await measurePoseFile(ctx, out, 'native-neutral', rgb));
    } else {
      measurement = node.nativePoseMeasurement;
      value = await readPoseFile(ctx, ctx.stagePaths.visionRaw, measurement, rgb.sha256);
    }
    requireThat(value.faces === 1 && value.landmarks?.length === 478 &&
      value.landmarks.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)),
      'CONTRACT', 'Complete independent native landmarks required for closed lips');
    rows.push({pointId:node.pointId, rgbSha256:rgb.sha256, measurement, rowId:value.id});
  }
  const file = path.join(out, 'measurements.json');
  await freshJson(file, {schema:'queen.head.closed-measurements.v1', sourceBankSha256:source.sha256, rows});
  return fileRecord(file);
}
