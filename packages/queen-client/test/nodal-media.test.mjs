import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeNodalMedia } from '../src/head/nodal2d/media.mjs';

async function turn() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
function fixture() {
  const originals = { bitmap: globalThis.createImageBitmap, canvas: globalThis.OffscreenCanvas };
  const requests = [], bitmaps = [], canvases = [], draws = [];
  globalThis.createImageBitmap = (_blob, options) => new Promise((resolve, reject) => {
    assert.deepEqual(options, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const id = requests.length;
    requests.push({ id, reject, resolve: (width = 2) => {
      const bitmap = { width, height: 1, id, closes: 0, rgba: new Uint8ClampedArray([200 + id, 100, 50, 128, 255, 255, 255, id === 0 ? 0 : 255]), close() { this.closes++; } };
      bitmaps.push(bitmap); resolve(bitmap);
    } });
  });
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { this.width = width; this.height = height; canvases.push(this); }
    getContext(kind, options) {
      assert.equal(kind, '2d'); assert.deepEqual(options, { willReadFrequently: true, colorSpace: 'srgb' });
      let bitmap;
      return { clearRect() { /* Fake transparent canvas. */ }, drawImage(next) { bitmap = next; draws.push(next.id); }, getImageData() { return { data: bitmap.rgba }; } };
    }
  };
  return { requests, bitmaps, canvases, draws,
    source: count => ({ manifest: { size: [2, 1] }, media: Array.from({ length: count }, (_, id) => ({ image: new Uint8Array([id]) })) }),
    cleanup: () => { globalThis.createImageBitmap = originals.bitmap; globalThis.OffscreenCanvas = originals.canvas; },
    assertReleased: () => { assert.ok(bitmaps.every(bitmap => bitmap.closes === 1)); assert.ok(canvases.every(canvas => canvas.width === 1 && canvas.height === 1)); },
  };
}

test('bounded bitmap decoding refills ready slots and returns exact bytes in source order', async () => {
  const f = fixture();
  try {
    const pending = decodeNodalMedia(f.source(8)); await turn();
    assert.equal(f.requests.length, 4, 'only four decoders may be outstanding');
    for (const i of [3, 1, 2]) f.requests[i].resolve(); await turn();
    assert.equal(f.requests.length, 7); assert.deepEqual(f.draws, [3, 1, 2]);
    f.requests[0].resolve(); await turn();
    assert.equal(f.requests.length, 8);
    for (const i of [7, 5, 4, 6]) f.requests[i].resolve();
    const banks = await pending;
    assert.deepEqual(f.draws, [3, 1, 2, 0, 7, 5, 4, 6]);
    for (let i = 0; i < banks.length; i++) assert.deepEqual([...banks[i]], [Math.floor(((200 + i) * 128 + 127) / 255), 50, 25, 128, ...(i === 0 ? [0, 0, 0, 0] : [255, 255, 255, 255])]);
    f.assertReleased();
  } finally { f.cleanup(); }
});

test('abort drains and closes all prefetched bitmaps without starting further decodes', async () => {
  const f = fixture(), controller = new AbortController();
  try {
    const pending = decodeNodalMedia(f.source(9), { signal: controller.signal }); await turn();
    const rejected = assert.rejects(pending, { name: 'AbortError' });
    controller.abort();
    for (const i of [3, 1, 0, 2]) f.requests[i].resolve();
    await rejected;
    assert.equal(f.requests.length, 4); assert.deepEqual(f.draws, []); f.assertReleased();
  } finally { f.cleanup(); }
});

test('a failed decode drains later results and propagates the original error', async () => {
  const f = fixture(), failure = new Error('decoder refused');
  try {
    const pending = decodeNodalMedia(f.source(4)); await turn();
    const rejected = assert.rejects(pending, error => error === failure);
    f.requests[1].reject(failure);
    for (const i of [3, 2, 0]) f.requests[i].resolve();
    await rejected; assert.deepEqual(f.draws, []); f.assertReleased();
  } finally { f.cleanup(); }
});

test('invalid dimensions close the failed bitmap and every remaining prefetched image', async () => {
  const f = fixture();
  try {
    const pending = decodeNodalMedia(f.source(4)); await turn();
    const rejected = assert.rejects(pending, /dimensions mismatch/u);
    f.requests[0].resolve(7);
    for (const i of [3, 2, 1]) f.requests[i].resolve();
    await rejected; assert.deepEqual(f.draws, []); f.assertReleased();
  } finally { f.cleanup(); }
});

test('an already aborted preparation starts no bitmap decoder', async () => {
  const f = fixture(), controller = new AbortController(); controller.abort();
  try {
    await assert.rejects(decodeNodalMedia(f.source(6), { signal: controller.signal }), { name: 'AbortError' });
    assert.equal(f.requests.length, 0); f.assertReleased();
  } finally { f.cleanup(); }
});

test('a transform failure closes its refilled slot and leaves later images untouched', async () => {
  const f = fixture(), failure = new Error('invalid material');
  try {
    const pending = decodeNodalMedia(f.source(8), { bitmapLimit: 2, transform() { throw failure; } });
    const rejected = assert.rejects(pending, error => error === failure);
    f.requests[1].resolve(); await turn();
    assert.equal(f.requests.length, 3);
    for (const i of [2, 0]) f.requests[i].resolve();
    await rejected;
    assert.deepEqual(f.draws, [1]); f.assertReleased();
  } finally { f.cleanup(); }
});
