import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { refineHairEdgeMaterial } from '../src/head/stable-appearance/hair-edge-material.mjs';

function fixture(width, height, seed) {
  let state = seed;
  const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return state >>> 24; };
  const pixels = new Uint8Array(width * height * 4), rim = new Uint8Array(width * height);
  for (let i = 0; i < rim.length; i++) {
    const alpha = random();
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.round(random() * alpha / 255);
    pixels[i * 4 + 3] = alpha; rim[i] = random();
  }
  return { pixels, rim };
}

// Byte digests recorded from the original observed-hair-edge-radiance-v2
// implementation. The optimization must preserve every rounding decision.
for (const [width, height, seed, changedPixels, digest] of [
  [1, 19, 321, 3, '15d98d64a3d9528a26838563b46f224638f62ddd3f89bf9e486e28c01bd69e6e'],
  [37, 29, 987, 327, 'c539bf3b1b7379d8ea6740afd3a6a417f000713e7171aad64fcc0cc30c3e9084'],
  [64, 64, 456, 1181, 'd5632e14265fa2131ea77fbc0f247cb4b9b31fc53963390cf439ad6241763096'],
]) test(`hair edge refinement retains exact pixels at ${width}×${height}`, () => {
  const { pixels, rim } = fixture(width, height, seed), before = pixels.slice();
  const result = refineHairEdgeMaterial(pixels, rim, width, height);
  assert.equal(createHash('sha256').update(result.pixels).digest('hex'), digest);
  assert.deepEqual(result.diagnostics, { kind: 'observed-hair-edge-radiance-v2', changedPixels, alphaUnchanged: true });
  assert.deepEqual(pixels, before, 'input materials stay reusable');
  for (let i = 3; i < pixels.length; i += 4) assert.equal(result.pixels[i], pixels[i], 'photographed coverage is unchanged');
});

test('invalid hair material dimensions remain rejected', () => {
  assert.throws(() => refineHairEdgeMaterial(new Uint8Array(4), new Uint8Array(1), 0, 1), /dimensions/u);
  assert.throws(() => refineHairEdgeMaterial(new Uint8Array(4), new Uint8Array(2), 1, 1), /dimensions/u);
});
