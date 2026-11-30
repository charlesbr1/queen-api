import test from 'node:test';
import assert from 'node:assert/strict';
import { speechSampleTime as at } from '@cercle/queen-commons/internal/buddy/speech/speech-sample-time';
import { VISUAL_CLASS as C } from '@cercle/queen-commons/internal/engine/speech/visual-pronunciation';
import type { PhoneticArticulationPlan } from '../../src/engine/speech/phonetic-articulation-plan.ts';
import { scaleConnectedBilabialRamps } from '../../src/engine/speech/phonetic-lip-timeline.ts';
import { assertQueensBilabialClosureTrack, sampleQueensBilabialClosure } from '../../src/buddy/speech/viseme-cue-track.ts';

const packed = 1048561;
const originalTrack = () => new Uint32Array([0, 1600, 1920, 2880, packed, 2560, 3680, 4000, 5120, packed]);
const morphology = (opening = 0) => {
  const values = new Float32Array(100 * 4);
  for (let frame = 0; frame < 100; frame++) values[frame * 4 + 2] = opening;
  return values;
};
const closure = (track: Uint32Array, sample: number) => sampleQueensBilabialClosure(track, at(sample));
function plan(symbol: string, classId: number, shift = 0): PhoneticArticulationPlan {
  return {
    segmentCount: 3, endSample: at(5120 + shift), timing: 'phone-aligned', source: 'aligned-ipa',
    classIds: Uint8Array.from([C.BILABIAL_CLOSE, classId, C.BILABIAL_CLOSE]),
    startSamples: Uint32Array.from([0, 1920, 3680].map(n => n + shift)),
    endSamples: Uint32Array.from([1920, 3680, 5120].map(n => n + shift)),
    acousticStartSamples: Uint32Array.from([1600, 2400, 3680].map(n => n + shift)),
    acousticEndSamples: Uint32Array.from([1920, 2720, 4000].map(n => n + shift)),
    acousticAnchorSamples: Uint32Array.from([1760, 2560, 3840].map(n => n + shift)),
    weights: Float32Array.from([1, 1, 1]), phoneSymbols: ['m', symbol, 'm'],
  };
}

test('small phonetic strokes reopen between complete measured contacts', () => {
  for (const [symbol, classId] of [['ə', C.SCHWA], ['a', C.OPEN_A], ['i', C.WIDE_EI], ['u', C.ROUND_OU], ['y', C.ROUND_FRONT]] as const) {
    const before = originalTrack(), after = originalTrack();
    scaleConnectedBilabialRamps(plan(symbol, classId), after, morphology());
    assertQueensBilabialClosureTrack(after, at(0), at(5120));
    for (const index of [1, 2, 4, 6, 7, 9]) assert.equal(after[index], before[index]);
    assert(after[3]! < before[3]! && after[5]! > before[5]!);
    for (let n = 0; n <= 5120; n++) {
      const value = closure(after, n);
      assert(value >= 0 && value <= 1);
      assert(value <= closure(before, n) + 1e-14);
      if ((n >= 1600 && n <= 1920) || (n >= 3680 && n <= 4000)) assert.equal(value, 1);
    }
  }
});

test('smaller strokes retain the full-stroke speed and acceleration budgets', () => {
  const referenceStroke = Math.fround(.62) + .16;
  for (const [symbol, classId, opening] of [['ə', C.SCHWA, .18], ['a', C.OPEN_A, .58], ['i', C.WIDE_EI, .26], ['o', C.ROUND_OU, .39]] as const) {
    const track = originalTrack();
    scaleConnectedBilabialRamps(plan(symbol, classId), track, morphology());
    const distance = Math.fround(opening) + .16;
    for (const [offset, start, end, nominalSeconds] of [[0, track[2]!, track[3]!, .06], [5, track[5]!, track[6]!, .07]]) {
      const single = track.slice(offset, offset + 5);
      let previous = closure(single, start) * distance, previousSpeed: number | undefined;
      for (let n = start + 1; n <= end; n++) {
        const position = closure(single, n) * distance;
        const speed = (position - previous) * 16000;
        assert(Math.abs(speed) <= 1.5 * referenceStroke / nominalSeconds + 1e-8);
        if (previousSpeed !== undefined) assert(Math.abs(speed - previousSpeed) * 16000 <= 6 * referenceStroke / nominalSeconds ** 2 + 1e-5);
        previous = position; previousSpeed = speed;
      }
    }
  }
});

test('ramps are continuous at every join and independent of the absolute audio origin', () => {
  const track = originalTrack();
  scaleConnectedBilabialRamps(plan('ə', C.SCHWA), track, morphology());
  for (const n of [track[1]!, track[2]!, track[3]!, track[5]!, track[6]!, track[7]!]) {
    const jump = (h: number) => Math.abs((closure(track, n + h) - closure(track, n)) / h - (closure(track, n) - closure(track, n - h)) / h) * 16000;
    assert(jump(1) < .5);
    assert(jump(1) <= jump(16) / 4 + 1e-8, 'one-sided velocities converge at the join');
  }
  const shifted = Uint32Array.from(originalTrack(), (n, i) => i % 5 === 4 ? n : n + 10000);
  scaleConnectedBilabialRamps(plan('ə', C.SCHWA, 10000), shifted, morphology());
  for (let i = 0; i < track.length; i++) assert.equal(shifted[i], track[i]! + (i % 5 === 4 ? 0 : 10000));
});

test('the largest phonetic stroke and noncompeting gestures retain their original timing', () => {
  const full = originalTrack();
  scaleConnectedBilabialRamps(plan('', C.ROUND_OU), full, morphology());
  assert.deepEqual(full, originalTrack());
  const separate = originalTrack(); separate[3] = separate[5]!;
  const saved = new Uint32Array(separate);
  scaleConnectedBilabialRamps(plan('ə', C.SCHWA), separate, morphology());
  assert.deepEqual(separate, saved);
});

test('a pause, another seal or disconnected phonetic support never licenses faster motion', () => {
  for (const classId of [C.NEUTRAL, C.BILABIAL_CLOSE]) {
    const track = originalTrack();
    scaleConnectedBilabialRamps(plan('', classId), track, morphology());
    assert.deepEqual(track, originalTrack());
  }
  const disconnected: PhoneticArticulationPlan = {
    ...plan('ə', C.SCHWA), segmentCount: 4,
    classIds: Uint8Array.from([C.BILABIAL_CLOSE, C.SCHWA, C.SCHWA, C.BILABIAL_CLOSE]),
    startSamples: Uint32Array.from([0, 1920, 3000, 3680]), endSamples: Uint32Array.from([1920, 2800, 3680, 5120]),
    acousticAnchorSamples: Uint32Array.from([1760, 2560, 3300, 3840]),
    weights: Float32Array.from([1, 1, 1, 1]), phoneSymbols: ['m', 'ə', 'ə', 'm'],
  };
  const track = originalTrack();
  scaleConnectedBilabialRamps(disconnected, track, morphology());
  assert.deepEqual(track, originalTrack());
  for (const side of ['before', 'after']) {
    const edgeGap = plan('ə', C.SCHWA);
    if (side === 'before') edgeGap.startSamples[1] = 2200;
    else edgeGap.endSamples[1] = 3400;
    const unchanged = originalTrack();
    scaleConnectedBilabialRamps(edgeGap, unchanged, morphology());
    assert.deepEqual(unchanged, originalTrack(), `A disconnected ${side}-phone edge is not a connected bridge`);
  }
});

test('contextual raw opening can only lengthen the scaled ramps', () => {
  const quiet = originalTrack(), contextual = originalTrack(), values = morphology(.18);
  scaleConnectedBilabialRamps(plan('ə', C.SCHWA), quiet, values);
  values[13 * 4 + 2] = .6;
  scaleConnectedBilabialRamps(plan('ə', C.SCHWA), contextual, values);
  assert(contextual[3]! > quiet[3]! && contextual[5]! < quiet[5]!);
  assert(contextual[3]! <= originalTrack()[3]! && contextual[5]! >= originalTrack()[5]!);
  values[13 * 4 + 2] = .9;
  const beyondReference = originalTrack();
  scaleConnectedBilabialRamps(plan('ə', C.SCHWA), beyondReference, values);
  assert.deepEqual(beyondReference, originalTrack());
  values[13 * 4 + 2] = NaN;
  assert.throws(() => scaleConnectedBilabialRamps(plan('ə', C.SCHWA), originalTrack(), values), /Nonfinite/);
});

test('three anticipated gestures retain their original ordering and every contact', () => {
  const track = new Uint32Array([0, 1000, 1200, 2400, packed, 1500, 3000, 3200, 4400, packed, 2000, 3500, 3700, 4900, packed]);
  const three: PhoneticArticulationPlan = {
    ...plan('ə', C.SCHWA), segmentCount: 5,
    classIds: Uint8Array.from([C.BILABIAL_CLOSE, C.SCHWA, C.BILABIAL_CLOSE, C.ROUND_OU, C.BILABIAL_CLOSE]),
    startSamples: Uint32Array.from([0, 1200, 3000, 3200, 3500]), endSamples: Uint32Array.from([1200, 3000, 3200, 3500, 5000]),
    acousticAnchorSamples: Uint32Array.from([1100, 2000, 3100, 3350, 3600]),
    weights: Float32Array.from([1, 1, 1, 1, 1]), phoneSymbols: ['m', 'ə', 'm', '', 'm'],
  };
  scaleConnectedBilabialRamps(three, track, morphology());
  assertQueensBilabialClosureTrack(track, at(0), at(5120));
  assert.equal(track[5], 2000, 'the middle attack may not begin after the original third start');
  assert.equal(track[10], 2000, 'the following attack is never accelerated to repair ordering');
  for (const [start, end] of [[1000, 1200], [3000, 3200], [3500, 3700]]) {
    for (let n = start!; n <= end!; n++) assert.equal(closure(track, n), 1);
  }
});
