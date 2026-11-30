import assert from 'node:assert/strict';
import test from 'node:test';
import { QueensPortraitHost, QueensPortraitPlayer, QueensStablePortrait } from '../dist/index.js';

function fixture() {
  const originals = { load: QueensStablePortrait.load, request: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame };
  const frames = new Map(), listeners = new Map(), loads = [], renders = [], disposals = [], compositions = [], resizes = [];
  const canvas = { width: 768, height: 768, addEventListener(name, fn) { listeners.set(name, fn); }, removeEventListener(name) { listeners.delete(name); } };
  let frame = 0, pending;
  globalThis.requestAnimationFrame = callback => { frames.set(++frame, callback); return frame; };
  globalThis.cancelAnimationFrame = id => { frames.delete(id); };
  QueensStablePortrait.load = async (_canvas, source, options) => {
    assert.equal('composition' in options, false, 'composition belongs to the player, not archive decoding');
    canvas.width = canvas.height = 768; loads.push(source);
    let composition, width = 768, height = 768, disposed = false;
    const portrait = {
      get diagnostics() { return { state: disposed ? 'disposed' : 'ready', archiveBytes: 1 }; },
      async prepareFrontHair() { /* The fixture has no shoulder locks. */ },
      setComposition(factory) {
        composition?.dispose(); composition = undefined;
        if (factory) composition = factory({ source });
        else { canvas.width = width; canvas.height = height; }
      },
      resize(w, h) { width = w; height = h; resizes.push([source, w, h]); if (!composition) { canvas.width = w; canvas.height = h; } },
      setControls() { /* CPU rendering fixture. */ }, setSpeechPose() { /* CPU rendering fixture. */ },
      render() {
        renders.push([source, composition?.id ?? 'native']);
        if (composition) { canvas.width = composition.width; canvas.height = composition.height; composition.draw(); }
      },
      dispose() { assert.equal(disposed, false, 'each backend is released once'); disposed = true; composition?.dispose(); disposals.push(source); },
    };
    if (pending) await pending;
    return portrait;
  };
  return { canvas, frames, listeners, loads, renders, disposals, compositions, resizes,
    factory(id, draw = () => undefined) { return () => { const composition = { id, width: 3000, height: 600, portraitSize: 1024, draw, dispose() { compositions.push(id); } }; return composition; }; },
    defer() { let release; pending = new Promise(resolve => { release = resolve; }); return release; },
    cleanup() { QueensStablePortrait.load = originals.load; globalThis.requestAnimationFrame = originals.request; globalThis.cancelAnimationFrame = originals.cancel; },
  };
}

test('a cold composition draws before any native frame and restores native dimensions when detached', async () => {
  const f = fixture(); let player;
  try {
    player = await QueensPortraitPlayer.load(f.canvas, 'a', { composition: f.factory('warm') });
    assert.deepEqual(f.renders, [['a', 'warm']]); assert.equal(player.compositionActive, true);
    assert.equal(f.canvas.width, 3000); assert.equal(f.frames.size, 1);
    player.setComposition(undefined);
    assert.deepEqual(f.renders.at(-1), ['a', 'native']); assert.deepEqual([f.canvas.width, f.canvas.height], [768, 768]);
    assert.deepEqual(f.compositions, ['warm']);
    await player.dispose(); assert.deepEqual(f.disposals, ['a']); assert.equal(f.frames.size, 0);
  } finally { await player?.dispose(); f.cleanup(); }
});

test('the default load still draws its native frame and initial factory validation precedes archive work', async () => {
  const f = fixture(); let player;
  try {
    for (const composition of [null, true, {}, 'factory']) await assert.rejects(QueensPortraitPlayer.load(f.canvas, 'invalid', { composition }), /composition must be a function/u);
    assert.deepEqual(f.loads, []);
    player = await QueensPortraitPlayer.load(f.canvas, 'plain');
    assert.deepEqual(f.renders, [['plain', 'native']]); assert.equal(player.compositionActive, false); assert.equal(f.frames.size, 1);
  } finally { await player?.dispose(); f.cleanup(); }
});

test('a throwing factory or first composed draw releases the portrait and composition without a RAF', async () => {
  const f = fixture(), failure = new Error('factory failed');
  try {
    await assert.rejects(QueensPortraitPlayer.load(f.canvas, 'a', { composition: () => { throw failure; } }), error => error === failure);
    await assert.rejects(QueensPortraitPlayer.load(f.canvas, 'b', { composition: f.factory('bad', () => { throw failure; }) }), error => error === failure);
    assert.deepEqual(f.disposals, ['a', 'b']); assert.deepEqual(f.compositions, ['bad']); assert.equal(f.frames.size, 0); assert.equal(f.listeners.size, 0);
  } finally { f.cleanup(); }
});

test('abort during pending load never invokes the factory, and abort inside a factory disposes it before drawing', async () => {
  const f = fixture(), controller = new AbortController(); let calls = 0;
  try {
    const release = f.defer();
    const loading = QueensPortraitPlayer.load(f.canvas, 'a', { signal: controller.signal, composition: () => { calls++; } });
    const rejected = assert.rejects(loading, { name: 'AbortError' }); controller.abort(); release(); await rejected;
    assert.equal(calls, 0); assert.deepEqual(f.renders, []);
    const next = new AbortController(), factory = f.factory('cancelled');
    await assert.rejects(QueensPortraitPlayer.load(f.canvas, 'b', { signal: next.signal, composition: gl => { next.abort(); return factory(gl); } }), { name: 'AbortError' });
    assert.deepEqual(f.renders, []); assert.deepEqual(f.compositions, ['cancelled']); assert.deepEqual(f.disposals, ['a', 'b']);
    assert.equal(f.frames.size, 0);
  } finally { f.cleanup(); }
});

test('host cold, unchanged and changed acquisitions each present the initial composition only once', async () => {
  const f = fixture(), host = new QueensPortraitHost(f.canvas, 1000);
  try {
    for (const [source, id] of [['a', 'warm'], ['a', 'soft'], ['b', 'electric']]) {
      const start = f.renders.length;
      const lease = await host.acquire(source, { sourceKey: source, composition: f.factory(id) });
      assert.deepEqual(f.renders.slice(start), [[source, id]]);
      assert.equal(lease.player.playerState, 'running'); assert.equal(lease.player.compositionActive, true); assert.equal(f.frames.size, 1);
      await lease.release(); assert.equal(f.frames.size, 0);
    }
    assert.deepEqual(f.loads, ['a', 'b']); assert.deepEqual(f.compositions, ['warm', 'soft', 'electric']);
    await host.dispose(); assert.deepEqual(f.disposals, ['a', 'b']);
  } finally { await host.dispose(); f.cleanup(); }
});

test('a prewarmed replacement attaches its initial composition without a native draw or another decode', async () => {
  const f = fixture(), host = new QueensPortraitHost(f.canvas, 1000);
  try {
    const first = await host.acquire('a', { sourceKey: 'a', composition: f.factory('warm') });
    await host.preload('b', 'b'); await first.release();
    const start = f.renders.length;
    const next = await host.acquire('b', { sourceKey: 'b', composition: f.factory('soft') });
    assert.deepEqual(f.renders.slice(start), [['b', 'soft']]); assert.deepEqual(f.loads, ['a', 'b']);
    assert.ok(f.resizes.every(([, width, height]) => width <= 2048 && height <= 2048));
    await next.release(); await host.dispose(); assert.deepEqual(f.disposals.sort(), ['a', 'b']);
  } finally { await host.dispose(); f.cleanup(); }
});

test('a reused factory failure frees the lease and engine, allowing a fresh acquisition', async () => {
  const f = fixture(), host = new QueensPortraitHost(f.canvas, 1000), failure = new Error('factory failed');
  try {
    const first = await host.acquire('a', { sourceKey: 'a' }); await first.release();
    await assert.rejects(host.acquire('a', { sourceKey: 'a', composition: () => { throw failure; } }), error => error === failure);
    assert.equal(host.leased, false); assert.deepEqual(f.disposals, ['a']); assert.equal(f.frames.size, 0);
    const next = await host.acquire('b', { composition: f.factory('soft') }); await next.release(); await host.dispose();
    assert.deepEqual(f.disposals, ['a', 'b']);
  } finally { await host.dispose(); f.cleanup(); }
});

test('invalid composition acquisition preserves the idle engine and factory abort cancels ownership', async () => {
  const f = fixture(), host = new QueensPortraitHost(f.canvas, 1000);
  try {
    const first = await host.acquire('a', { sourceKey: 'a' }); await first.release();
    await assert.rejects(host.acquire('a', { composition: null }), /composition must be a function/u);
    assert.equal(host.leased, false); assert.deepEqual(f.disposals, []);
    const controller = new AbortController(), factory = f.factory('cancelled');
    await assert.rejects(host.acquire('b', { signal: controller.signal, composition: gl => { controller.abort(); return factory(gl); } }), { name: 'AbortError' });
    assert.equal(host.leased, false); assert.deepEqual(f.compositions, ['cancelled']); assert.deepEqual(f.disposals, ['a', 'b']);
    assert.equal(f.frames.size, 0);
  } finally { await host.dispose(); f.cleanup(); }
});

test('abort inside a reused factory frees its composition before any acquisition frame', async () => {
  const f = fixture(), host = new QueensPortraitHost(f.canvas, 1000);
  try {
    const first = await host.acquire('a', { sourceKey: 'a' }); await first.release();
    const controller = new AbortController(), factory = f.factory('cancelled'), start = f.renders.length;
    await assert.rejects(host.acquire('a', { sourceKey: 'a', signal: controller.signal, composition: gl => { controller.abort(); return factory(gl); } }), { name: 'AbortError' });
    assert.deepEqual(f.renders.slice(start), []); assert.deepEqual(f.compositions, ['cancelled']);
    assert.deepEqual(f.loads, ['a']); assert.deepEqual(f.disposals, ['a']); assert.equal(host.leased, false); assert.equal(f.frames.size, 0);
  } finally { await host.dispose(); f.cleanup(); }
});

test('a reused composition draw failure faults once and frees all ownership', async () => {
  const f = fixture(), host = new QueensPortraitHost(f.canvas, 1000), failure = new Error('draw failed'), faults = [];
  try {
    const first = await host.acquire('a', { sourceKey: 'a' }); await first.release();
    await assert.rejects(host.acquire('a', { sourceKey: 'a', composition: f.factory('bad', () => { throw failure; }), onFault: error => faults.push(error) }), error => error === failure);
    assert.deepEqual(faults, [failure]); assert.deepEqual(f.compositions, ['bad']); assert.deepEqual(f.disposals, ['a']);
    assert.equal(host.leased, false); assert.equal(f.frames.size, 0); assert.equal(f.listeners.size, 0);
  } finally { await host.dispose(); f.cleanup(); }
});


test('releasing a lease cancels and joins the old view makeup before reusing its portrait',async()=>{
 const f=fixture(),host=new QueensPortraitHost(f.canvas,1000),load=QueensStablePortrait.load;let cancelled=false;
 QueensStablePortrait.load=async(...args)=>{
  const portrait=await load(...args);
  portrait.setAppearance=async(_update,{signal})=>{
   await new Promise((_,reject)=>signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason);},{once:true}));return true;
  };
  return portrait;
 };
 try{
  const first=await host.acquire('a',{sourceKey:'a'}),pending=first.player.setAppearance({mouth:'red'}),rejected=assert.rejects(pending,{name:'AbortError'});
  await first.release();await rejected;assert.equal(cancelled,true);assert.equal(host.leased,false);
  const next=await host.acquire('a',{sourceKey:'a'});assert.deepEqual(f.loads,['a']);await next.release();
 }finally{await host.dispose();f.cleanup();}
});
