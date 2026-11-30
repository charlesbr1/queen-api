import assert from 'node:assert/strict';
import test from 'node:test';

const source = '../src/head/nodal2d/premultiply-rgba.mjs';
const instantiate = WebAssembly.instantiate.bind(WebAssembly);

function sample() {
  // All channel/alpha pairs, an unaligned view and a three-pixel SIMD tail.
  const pixels = new Uint8Array(4 + 4 * 256 * 256 + 12).subarray(4);
  for (let i = 0; i < pixels.length; i += 4) {
    const channel = (i >>> 2) & 255;
    pixels.set([channel, 255 - channel, channel ^ 85, (i >>> 10) & 255], i);
  }
  const expected = pixels.slice();
  for (let i = 0; i < expected.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      expected[i + channel] = Math.round(pixels[i + channel] * pixels[i + 3] / 255);
    }
  }
  return {pixels, expected};
}

test('premultiplication produces exact RGBA bytes with SIMD and JavaScript', async ({mock}) => {
  for (const mode of ['simd', 'unavailable', 'interrupted']) {
    let compiling, calls = 0;
    const compiler = mock.method(WebAssembly, 'instantiate', bytes => compiling = (async () => {
      if (mode === 'unavailable') throw new WebAssembly.CompileError('SIMD unavailable');
      const {instance} = await instantiate(bytes);
      const exports = instance.exports;
      return {instance: {exports: {...exports, rgba_simd(offset, length) {
        calls++;
        assert.equal(exports.memory.buffer.byteLength, 64 * 1024);
        if (mode === 'interrupted' && calls === 2) throw new WebAssembly.RuntimeError('simulated trap');
        exports.rgba_simd(offset, length);
      }}}};
    })());
    try {
      const {premultiplyRgba} = await import(source + '?' + mode);
      await compiling.catch(() => {});
      const {pixels, expected} = sample();
      const small = pixels.slice(0, 12);
      premultiplyRgba(small);
      assert.deepEqual(small, expected.slice(0, small.length));
      assert.equal(calls, 0);
      premultiplyRgba(pixels);
      assert.equal(calls, {simd: 4, unavailable: 0, interrupted: 2}[mode]);
      assert.deepEqual(pixels, expected, mode);
    } finally {
      compiler.mock.restore();
    }
  }
});
