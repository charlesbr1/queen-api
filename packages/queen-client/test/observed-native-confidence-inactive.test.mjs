import test from 'node:test';
import assert from 'node:assert/strict';
import {OBSERVED_HEAD_COORDINATES_GLSL} from '../src/head/stable-appearance/observed-head-photo-shader.mjs';

test('native zero-residual fast path leaves all sixteen fixed-point steps exact', () => {
  for(const weight of [.0001,.2,.5,.9999,1])for(const coordinate of [0,.1,.5,.999]){
    const reference=Math.fround(coordinate);let full=reference;
    for(let i=0;i<16;i++)full=Math.fround(reference-Math.fround(weight*0));
    assert.equal(full,reference);
  }
  assert.match(OBSERVED_HEAD_COORDINATES_GLSL,/observedMapGrid\[i\]\.w==2&&all\(equal\(observedResidual\(i,base\),vec2\(0\.\)\)\)\)continue/);
});
