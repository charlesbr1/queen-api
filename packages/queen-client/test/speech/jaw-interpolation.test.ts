import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleJawInterval as sample} from '../../src/buddy/speech/jaw-interpolation.ts';

test('jaw positions remain exact at all original samples and cannot overshoot between them', () => {
  for (const data of [[0, .1, .5, .51, .9, .2, 0], [.4,.4,.4,.4], [0,.8,0,.9,0]]) {
    const v = Float32Array.from(data);
    for (let i = 0; i < v.length - 1; i++) {
      assert.equal(sample(v, i, i + 1, 0), v[i]);
      assert.equal(sample(v, i, i + 1, 1), v[i + 1]);
      let previous = v[i]!;
      for (let t = 0; t <= 1; t += .001) {
        const x = sample(v, i, i + 1, t);
        assert(x >= Math.min(v[i]!, v[i + 1]!) && x <= Math.max(v[i]!, v[i + 1]!));
        assert((x - previous) * (v[i + 1]! - v[i]!) >= -1e-12);
        previous = x;
      }
    }
    assert.equal(sample(v, v.length - 1, v.length - 1, .6), v.at(-1));
  }
});

test('jaw velocity joins continuously without a stop at each grid position', () => {
  const v = Float32Array.from([0,.1,.3,.35,.7,.4,.2,0]);
  const h = 1e-5;
  for (let i = 1; i < v.length - 1; i++) {
    const left = (v[i]! - sample(v, i - 1, i, 1 - h)) / h;
    const right = (sample(v, i, i + 1, h) - v[i]!) / h;
    assert(Math.abs(left - right) < 5e-5);
    if (i < 4) assert(left > 0);
  }
});
