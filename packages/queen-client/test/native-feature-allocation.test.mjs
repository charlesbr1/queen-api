import assert from 'node:assert/strict';
import test from 'node:test';
import { NativeFeatureRenderer } from '../src/head/stable-appearance/NativeFeatureRenderer.mjs';

function fixture(error) {
  const resources = new Set(), constants = new Map(), listeners = new Map();
  let checks = 0, headDisposals = 0;
  const gl = new Proxy({
    NO_ERROR: 0, getParameter: () => 65536, getProgramParameter: () => true,
    getUniformLocation: (_program, name) => name, isContextLost: () => false,
    getError() { checks++; return error; },
  }, { get(target, key) {
    if (key in target) return target[key];
    if (String(key).startsWith('create')) return () => { const resource = {}; resources.add(resource); return resource; };
    if (String(key).startsWith('delete')) return resource => resources.delete(resource);
    if (/^[A-Z0-9_]+$/u.test(key)) { if (!constants.has(key)) constants.set(key, constants.size + 100); return constants.get(key); }
    return () => undefined;
  } });
  const canvas = { width: 1, height: 1, getContext: () => gl,
    addEventListener(name, callback) { listeners.set(name, callback); }, removeEventListener(name) { listeners.delete(name); } };
  const head = { state: 'ready', setPose() { /* No geometry needed at allocation. */ }, dispose() { headDisposals++; } };
  const feature = { frames: [[0, 0, 1, 0]], points: [[[0, 0]]] };
  const rig = { manifest: { size: [1, 1] }, plan: { info: { n: 1 },
    routes: new Map([['0:blink', { features: [feature, feature] }]]),
    select: () => ({ count: 1, fields: [0, 0, 0, 0], weights: [1, 0, 0, 0] }),
  } };
  return { canvas, rig, head, resources, listeners, banks: [new Uint8Array([255, 255, 255, 255])],
    checks: () => checks, headDisposals: () => headDisposals };
}

test('native features without a mouth bank retain one allocation error check', async () => {
  const f = fixture(0);
  const renderer = await NativeFeatureRenderer.create(f.canvas, f.rig, f.banks, { researchBase: f.head });
  try { assert.equal(renderer.state, 'ready'); assert.equal(f.checks(), 1); }
  finally { renderer.dispose(); }
  assert.equal(f.resources.size, 0); assert.equal(f.listeners.size, 0); assert.equal(f.headDisposals(), 1);
});

test('native feature allocation errors still reject and free every resource without a mouth bank', async () => {
  const f = fixture(1282);
  await assert.rejects(NativeFeatureRenderer.create(f.canvas, f.rig, f.banks, { researchBase: f.head }), /Local feature WebGL2 error 1282/u);
  assert.equal(f.checks(), 1); assert.equal(f.resources.size, 0); assert.equal(f.listeners.size, 0); assert.equal(f.headDisposals(), 1);
});
