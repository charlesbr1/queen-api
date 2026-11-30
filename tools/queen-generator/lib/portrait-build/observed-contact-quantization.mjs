import assert from 'node:assert/strict';

/** Bounded authoring proposal only. The caller must replay every required pose. */
export function refineObservedContactQuantization({ current, candidates, supportWeight, evaluate, stepsPixels = [.001,.002,.005,.01,.02,.04], targetArea = .75 }) {
  assert(current instanceof Float32Array && current.length % 2 === 0);
  assert(current.every(Number.isFinite));
  assert(Number.isFinite(supportWeight) && supportWeight >= .25 && supportWeight <= 1);
  assert(Number.isFinite(targetArea) && targetArea >= .5 && targetArea <= 1);
  assert(stepsPixels.length > 0 && stepsPixels.length <= 16);
  assert(stepsPixels.every((v,i) => Number.isFinite(v) && v > 0 && v <= .05 && (i === 0 || v > stepsPixels[i-1])));
  assert(candidates.length > 0 && candidates.length <= 3);
  const identities = new Set();
  for (const c of candidates) {
    assert(Number.isInteger(c.vertex) && c.vertex >= 0 && 2*c.vertex < current.length && !identities.has(c.vertex));
    identities.add(c.vertex);
    assert(Number.isFinite(c.originalX) && Number.isFinite(c.maximumObservationAdjustmentPixels) && c.maximumObservationAdjustmentPixels > 0 && c.maximumObservationAdjustmentPixels <= 10);
  }
  const initialRatio = evaluate(current.slice());
  assert(Number.isFinite(initialRatio));
  const probes = [];
  let selected = null;
  for (const step of stepsPixels) {
    for (const c of candidates) for (const sign of [-1,1]) {
      const values = current.slice();
      values[2*c.vertex] += sign*step/768;
      const adjustment = Math.abs(values[2*c.vertex]*768-c.originalX)*supportWeight;
      if (adjustment > c.maximumObservationAdjustmentPixels + 1e-8) continue;
      const ratio = evaluate(values.slice());
      assert(Number.isFinite(ratio));
      const probe = { vertex:c.vertex, requestedStepPixels:sign*step, actualStepPixels:(values[2*c.vertex]-current[2*c.vertex])*768, observedAdjustmentFromNativeFit:adjustment, ratio };
      probes.push(probe);
      if (ratio >= targetArea && (!selected || Math.abs(probe.actualStepPixels) < Math.abs(selected.probe.actualStepPixels))) selected = { values, probe };
    }
    if (selected) break;
  }
  return { initialRatio, probes, selected, requiredArea:.5, fullPoseReplayRequired:true, productionAccepted:false };
}
