import {hairVolumePose} from '../../../../packages/queen-client/src/head/stable-appearance/hair-volume.mjs';

/** Compare every changed triangle, including independent rear targets and both
 * rear layers after the same depth projection used by the vertex shader. */
export function compareObservedHeadPoseAreas(candidate, baseline, indices, {depthOffsets, yaw, pitch, roll, fadeYawDegrees, strandDepth, lateralScale=1}) {
  let minimumRetainedBaselineArea = 1, trianglesChecked = 0;
  const compare = (after, before, label) => {
    for (let j = 0; j < indices.length; j += 3) {
      const a = indices[j] * 2, b = indices[j + 1] * 2, c = indices[j + 2] * 2;
      if ([a, b, c].every(i => after[i] === before[i] && after[i + 1] === before[i + 1])) continue;
      const area = v => (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a]);
      const old = area(before), next = area(after);
      if (!(old * next > 0 && Math.abs(next) >= Math.abs(old) * .5)) {
        const error = Error(`Observed ${label} correction folds or loses baseline area`);
        error.details = {layer: label, triangle: j / 3, vertices: [indices[j], indices[j + 1], indices[j + 2]],
          baselineSignedArea: old, correctedSignedArea: next, requiredRetainedBaselineArea: .5};
        throw error;
      }
      minimumRetainedBaselineArea = Math.min(minimumRetainedBaselineArea, Math.abs(next / old)); trianglesChecked++;
    }
  };
  compare(candidate.target, baseline.target, 'front');
  const rear = candidate.rearTarget, oldRear = baseline.rearTarget;
  compare(rear, oldRear, 'rear');
  if (rear.some((v, i) => v !== oldRear[i])) {
    const projection = hairVolumePose(yaw, pitch, roll * 6, fadeYawDegrees, lateralScale).projection;
    for (const scale of [1, strandDepth]) {
      const project = target => Float32Array.from(target, (v, i) => Math.fround(v + Math.fround(Math.fround(depthOffsets[Math.floor(i / 2)] * scale) * projection[i % 2])));
      compare(project(rear), project(oldRear), scale === 1 ? 'rear body' : 'rear strands');
    }
  }
  return {minimumRetainedBaselineArea, trianglesChecked};
}
