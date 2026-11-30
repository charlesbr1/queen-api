import test from 'node:test';
import assert from 'node:assert/strict';
import {
  incisorContactKnots,
  sampleIncisorContact,
  speechLipPhotoY,
} from '../src/head/stable-appearance/speech-contact.mjs';

const bank = () => ({
  version: 2,
  oralOrigin: 0,
  upperDentalRegistration: {sourceY: [0]},
  anchors: [{oralPartition: {splitY: .36}}],
});

function photograph({crowns = true, sparse = false} = {}) {
  const pixels = new Uint8Array(256 * 256 * 4);
  for (let y = 128; y < 230; y++) for (let x = 32; x < 224; x++) {
    pixels.set([18, 9, 5, 255], (y * 256 + x) * 4);
    if (crowns && x >= 58 && x <= 198 && y >= 145 && y <= 166) {
      pixels.set([190, 182, 171, 255], (y * 256 + x) * 4);
    }
    if (sparse && x >= 58 && x <= 198 && y === 180) {
      pixels.set([190, 182, 171, 255], (y * 256 + x) * 4);
    }
  }
  return pixels;
}

const close = (actual, expected, tolerance = 1e-7) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};

test('No incisor datum is invented for unsupported banks or absent central enamel', () => {
  const pixels = photograph();
  assert.equal(incisorContactKnots({...bank(), version: 1}, pixels), null);
  assert.equal(incisorContactKnots({...bank(), upperDentalRegistration: undefined}, pixels), null);
  assert.equal(incisorContactKnots(bank(), photograph({crowns: false})), null);
  // One missing central window must disable contact instead of bridging a hole.
  for (let x = 122; x <= 133; x++) for (let y = 128; y < 200; y++) {
    pixels.set([18, 9, 5, 255], (y * 256 + x) * 4);
  }
  assert.equal(incisorContactKnots(bank(), pixels), null);
});

test('An isolated bright strip is not a supported incisor crown', () => {
  assert.equal(incisorContactKnots(bank(), photograph({crowns: false, sparse: true})), null);
});

test('Continuous enamel produces a bounded datum without modifying photograph or descriptor', () => {
  const descriptor = bank(), pixels = photograph(), before = pixels.slice();
  const beforeDescriptor = structuredClone(descriptor);
  const knots = incisorContactKnots(descriptor, pixels);
  assert.ok(knots instanceof Float32Array);
  assert.equal(knots.length, 21);
  const edge = (166 - 128) / 127 * .65;
  for (let i = 0; i <= 200; i++) close(sampleIncisorContact(knots, -.5 + i / 200), edge);
  assert.deepEqual(pixels, before);
  assert.deepEqual(descriptor, beforeDescriptor);
});

test('An isolated lower highlight cannot drag a supported central incisal datum downward', () => {
  const pixels = photograph();
  pixels.set([220, 214, 205, 255], (186 * 256 + 128) * 4);
  const knots = incisorContactKnots(bank(), pixels);
  assert.ok(knots);
  close(sampleIncisorContact(knots, 0), (166 - 128) / 127 * .65);
});

test('Zero contacts preserve every queried photo coordinate exactly', () => {
  for (const y of [-1, -.42, -.1, -0, 0, .1, .72, 1]) {
    assert.ok(Object.is(speechLipPhotoY(y, [-.02, .20], [-.08, .28], [0, 0]), y));
  }
});

test('Labiodental lift translates the whole lower vermilion and leaves the upper lip fixed', () => {
  const live = [-.04, .24], outer = [-.10, .32], delta = [0, -.12];
  for (let i = 0; i <= 20; i++) {
    const y = live[1] + delta[1] + i / 20 * (outer[1] - live[1]);
    close(speechLipPhotoY(y, live, outer, delta), y - delta[1], 1e-14);
  }
  for (const y of [-.42, -.20, outer[0], live[0]]) {
    assert.equal(speechLipPhotoY(y, live, outer, delta), y);
  }
  assert.equal(speechLipPhotoY(.72, live, outer, delta), .72);
});

test('Signed photo inverse is C1 and monotone for bounded contacts with a positive aperture', () => {
  // Deterministic geometry sweep, independent of the displacement implementation.
  // A complete seal is an occlusion of two surfaces, not a bijective C1 map.
  for (let shape = 0; shape < 80; shape++) {
    const noseFloor = -.42, top = noseFloor + .10;
    const upper = -.07 + shape % 7 * .012;
    const gap = .09 + shape % 9 * .018;
    const live = [upper, upper + gap];
    const outer = [upper - .06, live[1] + .08];
    const amount = (shape % 11) / 12;
    const delta = [.40 * gap * amount, -.50 * gap * amount];
    assert.ok(delta[0] <= outer[0] - top);
    assert.ok(-delta[1] <= .72 - outer[1]);
    const next = live.map((y, i) => y + delta[i]);
    const edge = outer.map((y, i) => y + delta[i]);
    const mid = (next[0] + next[1]) / 2;
    const sample = y => speechLipPhotoY(y, live, outer, delta, noseFloor);
    for (let i = 0; i < 2; i++) {
      close(sample(next[i]), live[i], 1e-13);
      close(sample(edge[i]), outer[i], 1e-13);
    }
    const epsilon = 1e-7;
    for (const y of [top, edge[0], next[0], mid, next[1], edge[1], .72]) {
      const left = (sample(y) - sample(y - epsilon)) / epsilon;
      const right = (sample(y + epsilon) - sample(y)) / epsilon;
      close(left, right, .001);
    }
    for (let i = 0; i <= 600; i++) {
      const y = top + (.72 - top) * i / 600;
      const derivative = (sample(y + epsilon) - sample(y - epsilon)) / (2 * epsilon);
      assert.ok(derivative >= .25 - 1e-6, `Fold or unbounded compression: ${derivative}`);
    }
  }
});

test('A fully occluded aperture keeps finite sampling on each side of its contact seam', () => {
  const live = [0, .10], outer = [-.06, .18], delta = [.04, -.06];
  const seam = .04;
  for (const y of [seam - 1e-8, seam, seam + 1e-8]) {
    assert.ok(Number.isFinite(speechLipPhotoY(y, live, outer, delta)));
  }
  // The two lip surfaces keep distinct source coordinates at their shared seam.
  close(speechLipPhotoY(seam - 1e-8, live, outer, delta), live[0], 2e-8);
  close(speechLipPhotoY(seam + 1e-8, live, outer, delta), live[1], 2e-8);
});
