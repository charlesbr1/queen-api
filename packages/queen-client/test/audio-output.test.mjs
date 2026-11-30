import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const directory = await mkdtemp(path.join(tmpdir(), 'queen-audio-output-'));
const bundle = path.join(directory, 'tested.mjs');
await build({ stdin: { contents: `export * from './src/audio/audio-pan.ts'; export * from './src/audio/media-audio-output.ts';`, resolveDir: path.resolve(import.meta.dirname, '..') }, outfile: bundle, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent' });
test.after(() => rm(directory, { recursive: true, force: true }));
let instance = 0;
async function implementation() { return import(pathToFileURL(bundle).href + '?instance=' + ++instance); }

function environment(failure = {}) {
  const state = { contexts: [], sources: [], nodes: [], playCalls: 0 };
  class Parameter {
    value = 1; ramps = []; holds = [];
    cancelAndHoldAtTime(time) { this.holds.push(time); }
    linearRampToValueAtTime(value, time) {
      if (failure.automation) throw new Error('Automation unsupported');
      this.value = value; this.ramps.push({ value, time });
    }
  }
  class Node {
    constructor(kind) { this.kind = kind; this.edges = new Set(); state.nodes.push(this); }
    connect(target) {
      if (target.kind === 'destination' && failure.direct) throw new Error('Direct output failed');
      this.edges.add(target); return target;
    }
    disconnect(target) { if (target === undefined) this.edges.clear(); else this.edges.delete(target); }
  }
  class Context extends EventTarget {
    constructor() { super(); this.state = 'suspended'; this.currentTime = 3; this.destination = new Node('destination'); state.contexts.push(this); }
    async resume() { if (failure.resume) throw new Error('Audio blocked'); if (!failure.staysSuspended) this.state = 'running'; }
    async suspend() { this.state = 'suspended'; this.dispatchEvent(new Event('statechange')); }
    async close() { this.state = 'closed'; }
    createGain() { if (failure.gain) throw new Error('Balance unsupported'); const node = new Node('gain'); node.gain = new Parameter(); return node; }
    createChannelSplitter() { return new Node('splitter'); }
    createChannelMerger() { return new Node('merger'); }
    createMediaElementSource(media) {
      if (failure.externallyCaptured) throw new DOMException('Media is already captured by another source', 'InvalidStateError');
      assert.equal(media.captured, false); media.captured = true;
      const node = new Node('source'); state.sources.push(node); return node;
    }
  }
  class Media extends EventTarget {
    captured = false; paused = true; currentTime = 42; playbackRate = 1; volume = .4; muted = false;
    play() { state.playCalls++; this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  return { state, Context, Node, Media };
}

test('direct centre remains the historical path; pan creates no context and no graph until output', async () => {
  const { QueensAudioOutput } = await implementation();
  const e = environment(), context = new e.Context(), output = new QueensAudioOutput(context), source = new e.Node('source');
  output.setAudioPan(0); assert.equal(e.state.nodes.length, 2);
  const release = output.connect(source); assert.deepEqual([...source.edges], [context.destination]);
  assert.equal(e.state.nodes.length, 2);
  output.setAudioPan(.28); assert.equal(e.state.nodes.length, 7);
  const [input, , left, right, merger] = e.state.nodes.slice(2);
  assert.deepEqual([...source.edges], [input]); assert.deepEqual([...merger.edges], [context.destination]);
  assert.deepEqual(left.gain.ramps, [{ value: .72, time: 3.15 }]);
  assert.deepEqual(right.gain.ramps, [{ value: 1, time: 3.15 }]);
  output.setAudioPan(.28); assert.equal(left.gain.ramps.length, 1);
  output.setAudioPan(-.28); assert.equal(left.gain.value, 1); assert.equal(right.gain.value, .72);
  output.setAudioPan(0); assert.equal(left.gain.value, 1); assert.equal(right.gain.value, 1);
  release(); release(); assert.equal(source.edges.size, 0);
  output.dispose(); output.dispose(); assert.equal(context.state, 'suspended');
  assert.throws(() => output.setAudioPan(0), { name: 'AbortError' });
});

test('panning and releasing the output preserve raw capture branches and source clock', async () => {
  const { QueensAudioOutput } = await implementation();
  const e = environment(), context = new e.Context(), output = new QueensAudioOutput(context), source = new e.Node('source'), capture = new e.Node('capture');
  source.buffer = Float32Array.from([1, -.8, .1]); source.startTime = 12.5; source.connect(capture);
  const release = output.connect(source); output.setAudioPan(-1);
  assert.equal(source.edges.size, 2); assert.ok(source.edges.has(capture));
  const gains = e.state.nodes.filter(node => node.kind === 'gain').slice(1);
  assert.deepEqual(gains.map(node => node.gain.value), [1, 0]);
  assert.equal(source.startTime, 12.5); assert.deepEqual([...source.buffer], [1, -.800000011920929, .10000000149011612]);
  release(); assert.deepEqual([...source.edges], [capture]);
  output.dispose(); assert.deepEqual([...source.edges], [capture]);
});

test('unsupported balance or automation keeps exactly one audible direct route', async () => {
  const { QueensAudioOutput } = await implementation();
  for (const failure of [{ gain: true }, { automation: true }]) {
    const e = environment(failure), context = new e.Context(), output = new QueensAudioOutput(context), source = new e.Node('source');
    const release = output.connect(source); output.setAudioPan(.2);
    assert.deepEqual([...source.edges], [context.destination]);
    output.setAudioPan(-.3); assert.deepEqual([...source.edges], [context.destination]);
    release(); output.dispose();
  }
});

test('strict normalized pan rejects invalid input without allocating output', async () => {
  const { QueensAudioOutput, QueensMediaAudioOutput } = await implementation();
  const e = environment(), output = new QueensAudioOutput(new e.Context()), media = new QueensMediaAudioOutput(new e.Media());
  for (const value of [-1.01, 1.01, NaN, Infinity, '0']) {
    assert.throws(() => output.setAudioPan(value), RangeError); assert.throws(() => media.setAudioPan(value), RangeError);
  }
  assert.equal(output.audioPan, 0); assert.equal(media.audioPan, 0); assert.equal(e.state.nodes.length, 1);
  output.dispose(); await media.dispose();
});

async function withMediaEnvironment(failure, exercise) {
  const e = environment(failure), previous = globalThis.AudioContext;
  globalThis.AudioContext = e.Context;
  try { await exercise(e, await implementation()); }
  finally { if (previous === undefined) delete globalThis.AudioContext; else globalThis.AudioContext = previous; }
}

test('media output is lazy, never plays or mutates transport/volume, and shares one source for replay', async () => {
  await withMediaEnvironment({}, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(), one = new QueensMediaAudioOutput(audio);
    one.setAudioPan(.28); assert.equal(e.state.contexts.length, 0); assert.equal(e.state.sources.length, 0);
    await one.resume(); assert.equal(e.state.playCalls, 0); assert.equal(e.state.sources.length, 1);
    assert.deepEqual([audio.currentTime, audio.playbackRate, audio.volume, audio.muted], [42, 1, .4, false]);
    const two = new QueensMediaAudioOutput(audio); await two.resume();
    assert.equal(e.state.sources.length, 1); assert.equal(e.state.contexts.length, 1);
    await one.dispose(); assert.equal(e.state.contexts[0].state, 'running');
    const a = two.dispose(), b = two.dispose(); assert.equal(a, b); await a;
    assert.equal(e.state.contexts[0].state, 'suspended');
    const three = new QueensMediaAudioOutput(audio); await three.resume();
    assert.equal(e.state.contexts[0].state, 'running'); assert.equal(e.state.sources.length, 1); await three.dispose();
    const another = new QueensMediaAudioOutput(new e.Media()); await another.resume();
    assert.equal(e.state.contexts.length, 1); assert.equal(e.state.sources.length, 2); await another.dispose();
  });
});

test('blocked context before capture leaves native playback available', async () => {
  for (const failure of [{ resume: true }, { staysSuspended: true }]) await withMediaEnvironment(failure, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(), output = new QueensMediaAudioOutput(audio); output.setAudioPan(.2);
    await output.resume(); assert.equal(e.state.sources.length, 0); assert.equal(audio.captured, false);
    await audio.play(); assert.equal(e.state.playCalls, 1); await output.dispose();
  });
});

test('blocked captured context fails visibly and recovery reuses its source without autoplay', async () => {
  const failure = {};
  await withMediaEnvironment(failure, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(), output = new QueensMediaAudioOutput(audio);
    await output.resume(); e.state.contexts[0].state = 'suspended'; failure.resume = true;
    await assert.rejects(output.resume(), /could not resume/); assert.equal(e.state.playCalls, 0); assert.equal(e.state.sources.length, 1);
    failure.resume = false; await output.resume(); assert.equal(e.state.sources.length, 1); await output.dispose();
  });
});

test('an element already captured externally rejects explicitly instead of claiming native playback', async () => {
  await withMediaEnvironment({ externallyCaptured: true }, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(), output = new QueensMediaAudioOutput(audio);
    await assert.rejects(output.resume(), /already captured by an external audio graph/);
    await assert.rejects(output.resume(), /already captured by an external audio graph/);
    assert.equal(e.state.sources.length, 0); assert.equal(e.state.playCalls, 0); assert.equal(e.state.contexts.length, 1);
    await output.dispose();
  });
});

test('interruption pauses the real media clock and reports a fault, even when an observer throws', async () => {
  await withMediaEnvironment({}, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(); let faults = 0;
    const output = new QueensMediaAudioOutput(audio, { onFault: () => { faults++; throw new Error('Host observer'); } });
    await output.resume(); await audio.play(); await e.state.contexts[0].suspend();
    assert.equal(audio.paused, true); assert.equal(audio.currentTime, 42); assert.equal(faults, 1);
    await output.resume(); assert.equal(e.state.playCalls, 1); assert.equal(audio.paused, true); await output.dispose();
  });
});

test('routing failure after capture is explicit and can retry the same source', async () => {
  const failure = { direct: true };
  await withMediaEnvironment(failure, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(), output = new QueensMediaAudioOutput(audio);
    await assert.rejects(output.resume(), /could not resume/); assert.equal(e.state.sources.length, 1);
    failure.direct = false; await output.resume(); assert.equal(e.state.sources.length, 1);
    const gain = [...e.state.sources[0].edges][0];
    assert.equal(gain.kind, 'gain'); assert.ok(gain.edges.has(e.state.contexts[0].destination)); await output.dispose();
  });
});

test('disposal during pending capture releases idle hardware and later replay retains one source', async () => {
  await withMediaEnvironment({}, async (e, { QueensMediaAudioOutput }) => {
    const audio = new e.Media(), output = new QueensMediaAudioOutput(audio), pending = output.resume();
    await output.dispose(); await pending; assert.equal(e.state.contexts[0].state, 'suspended');
    const next = new QueensMediaAudioOutput(audio); await next.resume();
    assert.equal(e.state.sources.length, 1); await next.dispose();
  });
});
