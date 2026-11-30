import assert from "node:assert/strict";
import { test } from "node:test";
import { PreparedSpeechRuntime } from "../../src/engine/speech/prepared-speech.ts";

test("browser speech preparation only downmixes/resamples; source PCM and ceil-length are preserved", async () => {
  const savedContext = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const savedOffline = Object.getOwnPropertyDescriptor(globalThis, "OfflineAudioContext");
  const graphs: { options: OfflineAudioContextOptions; source: { buffer: AudioBuffer | null; start: () => void; connect: (node: unknown) => void };
    destination: object; connections: unknown[]; starts: number }[] = [];
  function buffer(channels: number, length: number, rate: number): AudioBuffer {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate: rate, duration: length / rate,
      getChannelData: (channel: number) => data[channel]!,
      copyToChannel: (source: Float32Array, channel: number) => data[channel]!.set(source),
    } as AudioBuffer;
  }
  class Context {
    createBuffer = buffer;
    async close(): Promise<void> {}
  }
  class Offline {
    readonly destination = {};
    readonly graph;
    constructor(readonly options: OfflineAudioContextOptions) {
      const graph = { options, destination: this.destination, connections: [] as unknown[], starts: 0,
        source: { buffer: null as AudioBuffer | null, start: () => { graph.starts++; }, connect: (node: unknown) => { graph.connections.push(node); } } };
      this.graph = graph;
      graphs.push(graph);
    }
    createBufferSource(): unknown { return this.graph.source; }
    async startRendering(): Promise<AudioBuffer> { return buffer(1, this.options.length, this.options.sampleRate); }
  }
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: Context });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: Context } });
  Object.defineProperty(globalThis, "OfflineAudioContext", { configurable: true, value: Offline });
  const runtime = new PreparedSpeechRuntime({
    lipSync: { readyPromise: Promise.resolve() } as never,
    finiteTimelineTransportReady: () => true, ensureFiniteTimelineTransport: async () => true, setSilence() {},
  });
  try {
    for (const rate of [8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000]) {
      for (const channels of [1, 2]) for (const length of [1, rate + 17]) {
        const input = buffer(channels, length, rate);
        // Below the activity floor, but non-zero and different across channels:
        // mutation of the audible buffer remains detectable on this silent case.
        for (let c = 0; c < channels; c++) input.getChannelData(c).fill((c + 1) * .000001);
        const original = Array.from({ length: channels }, (_, c) => input.getChannelData(c).slice());
        const priorGraphs = graphs.length;
        const speech = await runtime.prepare(input, { transcript: "Silence" });
        const samples = Math.max(1, Math.ceil(length * 16000 / rate));
        if (channels === 1 && rate === 16000) {
          assert.equal(graphs.length, priorGraphs, "Native mono needs no resampling graph");
        } else {
          assert.equal(graphs.length, priorGraphs + 1);
          const graph = graphs.at(-1)!;
          assert.deepEqual(graph.options, { numberOfChannels: 1, length: samples, sampleRate: 16000 });
          assert.deepEqual(graph.connections, [graph.destination]);
          assert.equal(graph.starts, 1);
          assert.notEqual(graph.source.buffer, input, "Retain the defensive playback snapshot");
          for (let c = 0; c < channels; c++) {
            assert.deepEqual(graph.source.buffer!.getChannelData(c), original[c]);
          }
        }
        for (let c = 0; c < channels; c++) {
          assert.deepEqual(input.getChannelData(c), original[c]);
        }
        assert.equal(speech.sampleCount, samples);
        assert.equal(speech.durationSeconds, length / rate);
        assert.equal(speech.relevantSpeechEndSample, 0);
        assert.equal(speech.visualNeutralSample, 0);
      }
    }
  } finally {
    await runtime.destroy();
    if (savedContext) Object.defineProperty(globalThis, "AudioContext", savedContext);
    else Reflect.deleteProperty(globalThis, "AudioContext");
    if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (savedOffline) Object.defineProperty(globalThis, "OfflineAudioContext", savedOffline);
    else Reflect.deleteProperty(globalThis, "OfflineAudioContext");
  }
});
