import assert from "node:assert/strict";
import { test } from "node:test";
import { speechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import type { PhoneticArticulationPlan } from "../../src/engine/speech/phonetic-articulation-plan.ts";
import { createDurationCoarticulationSupport, writeDurationCoarticulatedPose } from "../../src/engine/speech/duration-coarticulation.ts";
import { VISUAL_CLASS as V, type VisualClass } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";

function planOf(segments: [VisualClass, number, number][]): PhoneticArticulationPlan {
  return {
    classIds: Uint8Array.from(segments, row => row[0]),
    startSamples: Uint32Array.from(segments, row => row[1]),
    endSamples: Uint32Array.from(segments, row => row[2]),
    weights: new Float32Array(segments.length).fill(1),
    acousticAnchorSamples: Uint32Array.from(segments, row => (row[1] + row[2]) / 2),
    segmentCount: segments.length, endSample: speechSampleTime(16000),
    timing: "phone-aligned", source: "aligned-ipa",
  };
}

// Deliberately distinct vectors make the convex bounds independent of rig tuning.
const targets = new Map<VisualClass, number[]>([
  [V.NEUTRAL, [0, 0, 0, 0]], [V.WIDE_EI, [1, 0.5, -1, 0.3]],
  [V.ROUND_OU, [-1, 0.2, -0.8, 0]],
]);
function sampler(plan: PhoneticArticulationPlan, gap = 1920) {
  const support = createDurationCoarticulationSupport(plan, gap);
  const scratch = new Float32Array(4), output = new Float32Array(4);
  return (time: number) => {
    const silent = writeDurationCoarticulatedPose(plan, support, time, 1,
      (id, _weight, _energy, destination) => destination.set(targets.get(id)!), output, scratch);
    return { silent, pose: output.slice() };
  };
}

test("37 ms English gestures undershoot while sustained vowels retain their full target", () => {
  const brief = sampler(planOf([[V.WIDE_EI, 4000, 4592]]));
  const sustained = sampler(planOf([[V.WIDE_EI, 4000, 10400]]));
  const peak = brief(4296).pose;
  assert.equal(peak[0]! > 0.4 && peak[0]! < 0.45, true);
  assert.deepEqual(sustained(7200).pose, Float32Array.from(targets.get(V.WIDE_EI)!));
  assert.deepEqual(brief(2000), { silent: true, pose: new Float32Array(4) });
  assert.deepEqual(brief(6000), { silent: true, pose: new Float32Array(4) });
});

test("connected gaps share support without moving acoustic intervals or anchors", () => {
  const plan = planOf([[V.WIDE_EI, 2000, 4000], [V.WIDE_EI, 4800, 7000]]);
  const before = [plan.startSamples.slice(), plan.endSamples.slice(), plan.acousticAnchorSamples.slice()];
  const support = createDurationCoarticulationSupport(plan, 1920);
  assert.equal(support.ends[0], 4400);
  assert.equal(support.starts[1], 4400);
  assert.deepEqual(sampler(plan)(4400).pose, Float32Array.from(targets.get(V.WIDE_EI)!));
  assert.deepEqual([plan.startSamples, plan.endSamples, plan.acousticAnchorSamples], before);
  const paused = sampler(planOf([[V.WIDE_EI, 2000, 4000], [V.ROUND_OU, 9000, 12000]]));
  assert.deepEqual(paused(6500), { silent: true, pose: new Float32Array(4) });
});

test("explicit neutral segments are not bridged and empty plans are silent", () => {
  const plan = planOf([[V.WIDE_EI, 1000, 2500], [V.NEUTRAL, 3000, 9000], [V.ROUND_OU, 9500, 12000]]);
  const support = createDurationCoarticulationSupport(plan, 1920);
  assert.deepEqual(support.starts, plan.startSamples);
  assert.deepEqual(support.ends, plan.endSamples);
  assert.deepEqual(sampler(plan)(6000), { silent: true, pose: new Float32Array(4) });
  assert.deepEqual(sampler(planOf([]))(0), { silent: true, pose: new Float32Array(4) });
});

test("English target mixtures are continuous, convex and independent of sampling order", () => {
  const plan = planOf([[V.WIDE_EI, 3000, 3592], [V.ROUND_OU, 3592, 7000], [V.WIDE_EI, 7000, 7600]]);
  const sample = sampler(plan);
  let previous = sample(0).pose;
  for (let time = 1; time <= 10000; time++) {
    const current = sample(time).pose;
    assert.equal(current.every(Number.isFinite), true);
    for (let channel = 0; channel < 4; channel++) {
      const values = Array.from(targets.values(), value => value[channel]!);
      assert.equal(current[channel]! >= Math.min(...values) - 1e-7 && current[channel]! <= Math.max(...values) + 1e-7, true);
      assert.equal(Math.abs(current[channel]! - previous[channel]!) < 0.002, true);
    }
    previous = current;
  }
  const reference = Array.from({ length: 61 }, (_, index) => sample(index * 160));
  for (let index = 60; index >= 0; index--) assert.deepEqual(sample(index * 160), reference[index]);
});

test("bounded short-gesture support recovers morphology without changing contact cues or phone anchors", () => {
  const plan = planOf([[V.ROUND_OU, 1000, 4000], [V.WIDE_EI, 4000, 4592], [V.ROUND_OU, 4592, 8000]]);
  const before = structuredClone(plan);
  const supports = [createDurationCoarticulationSupport(plan, 1920, 960),
    createDurationCoarticulationSupport(plan, 1920, 960, 768)];
  const sample = (which: number, t: number) => {
    const out = new Float32Array(6), scratch = new Float32Array(6);
    writeDurationCoarticulatedPose(plan, supports[which]!, t, 1, (id, _w, _e, p) => {
      p.set([...targets.get(id)!, id === V.WIDE_EI ? .7 : 0, id === V.ROUND_OU ? .4 : 0]);
    }, out, scratch);
    return out;
  };
  assert(sample(1, 4296)[0]! > sample(0, 4296)[0]!);
  assert(sample(1, 4296)[0]! < 1, 'a short gesture still undershoots its isolated target');
  let previous = sample(1, 0);
  for (let t = 1; t <= 10000; t++) {
    const a = sample(0, t), b = sample(1, t);
    assert.equal(b[4], a[4]); assert.equal(b[5], a[5]);
    assert(b[0]! >= -1 && b[0]! <= 1);
    assert(Math.abs(b[0]! - previous[0]!) < .005);
    previous = b;
  }
  assert.deepEqual(sample(1, 2000), sample(0, 2000));
  assert.deepEqual(sample(1, 7000), sample(0, 7000));
  assert.deepEqual(plan, before);
});
