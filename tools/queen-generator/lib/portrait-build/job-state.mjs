import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileRecord, readJson, freshJson, fingerprint, tree, verifyTree} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';

// The complete local import closure of calibrate.py. A test resolves its Python
// AST recursively so a newly introduced local dependency cannot be omitted.
export const CALIBRATION_MODULES = Object.freeze([
  'calibrate.py', 'cropped_incisal_2d.py', 'enamel.py', 'incisal_edge.py', 'labial_attachment.py', 'lip_boundaries.py', 'lip_contours.py', 'lip_outer_transition.py',
  'lower_boundary_evidence.py', 'lower_boundary_recovery.py', 'lower_incisal_2d.py', 'lower_registration.py', 'lower_render_support.py',
  'mouth_chart.py', 'native_cavity_chart.py', 'observed_cavity_mask.py', 'observed_oral_crop.py', 'oral_materials.py', 'oral_measurement_error.py', 'oral_seam.py',
  'photographic_articulators.py', 'photographic_calibration.py', 'photographic_oral_materials.py', 'photographic_oral_scene.py',
  'reader_external_curve.py', 'reviewed_lip_boundaries.py', 'seam_recovery.py', 'upper_crown.py', 'upper_incisal_2d.py', 'whole_upper_arcade.py',
]);

export async function calibrationIdentity({input, pythonDirectory, executable, oralDonor}) {
  const modules = await Promise.all(CALIBRATION_MODULES.map(file => fileRecord(path.join(pythonDirectory, file))));
  return {schema: 'queen.calibration-input.v1', input: await fileRecord(input), modules,...(oralDonor?{oralDonor:await fileRecord(oralDonor.path,{expected:oralDonor})}:{}),
    executable: await fileRecord(executable, {executable: true})};
}

const SEAL = 'calibration-complete.json';
export async function reusableCalibration(directory, identity) {
  let sealed;
  try { sealed = (await readJson(path.join(directory, SEAL))).value; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  requireThat(sealed.schema === 'queen.calibration-checkpoint.v1' &&
    sealed.sha256 === fingerprint(sealed.state), 'CACHE_CORRUPT', 'Calibration checkpoint checksum differs');
  // Authenticate the previous output even when code changed. Corruption is not
  // treated as an ordinary cache miss and the completed evidence stays intact.
  await verifyTree(directory, sealed.state.files, {skip: [SEAL]});
  return fingerprint(sealed.state.identity) === fingerprint(identity);
}

export async function sealCalibration(directory, identity) {
  for (const record of [identity.input, ...identity.modules,...(identity.oralDonor?[identity.oralDonor]:[])]) await fileRecord(record.path, {expected: record});
  await fileRecord(identity.executable.path, {executable: true, expected: identity.executable});
  const state = {identity, files: await tree(directory, {skip: [SEAL]})};
  await freshJson(path.join(directory, SEAL), {schema: 'queen.calibration-checkpoint.v1', state, sha256: fingerprint(state)});
}

/** Disjoint wall-clock phases of this invocation, excluding completed inference. */
export function generationTimings(clock = () => performance.now()) {
  const started = clock(), phases = {};
  let active = false;
  return {
    async run(name, action) {
      requireThat(!active && !(name in phases), 'CONFIG', 'Generation timing phases must be distinct and sequential');
      active = true;
      const before = clock();
      try { return await action(); }
      finally { phases[name] = (clock() - before) / 1000; active = false; }
    },
    snapshot() {
      requireThat(!active, 'CONFIG', 'Generation timing phase is still running');
      const elapsedSeconds = (clock() - started) / 1000;
      const phaseSeconds = {...phases};
      const overheadSeconds = Math.max(0, elapsedSeconds - Object.values(phases).reduce((sum, n) => sum + n, 0));
      return {elapsedSeconds, phaseSeconds, overheadSeconds};
    },
  };
}
