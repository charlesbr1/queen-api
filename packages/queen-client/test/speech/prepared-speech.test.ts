import assert from "node:assert/strict";
import { test } from "node:test";

import {
  playbackMediaTimeSeconds,
  PreparedSpeechRuntime,
  ProgressiveSpeechBoundaryError,
  QUEENS_PREPARED_SPEECH_ACTIVATION_TIMEOUT_MS,
  QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
  QUEENS_PREPARED_SPEECH_STAGE_TIMEOUT_MS,
  QUEENS_PREPARED_SPEECH_START_LEAD_MS,
  type PreparedSpeech,
  type PreparedSpeechAudioStartPlan,
  type PreparedSpeechAudioEnvironment,
  type PreparedSpeechLipSyncRuntime,
} from "../../src/engine/speech/prepared-speech.ts";
import {
  type FiniteLipTimeline,
} from "../../src/buddy/speech/finite-lip-timeline.ts";
import type { CompactLipTimelineAnchor as LipTimelinePresentationAnchor } from "../../src/buddy/speech/queens-lip-presentation.ts";
import { speechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

async function waitUntil(
  predicate: () => boolean,
  message: string,
): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  assert.fail(message);
}

test("audio clock fallback includes bounded device output latency", () => {
  const mediaTime = playbackMediaTimeSeconds(
    {
      baseLatency: 0.012,
      outputLatency: 0.021,
      getOutputTimestamp: () => {
        throw new Error("timestamp unavailable");
      },
    },
    3,
    100,
    3.05,
  );
  assert.equal(Math.abs(mediaTime - 100.083) < 1e-9, true);

  const bounded = playbackMediaTimeSeconds(
    { baseLatency: 5, outputLatency: Number.NaN },
    2,
    10,
    2,
  );
  assert.equal(bounded, 11);
});

test("audio clock accepts a fresh hardware timestamp", () => {
  const originSeconds = performance.timeOrigin / 1_000;
  const mediaTime = playbackMediaTimeSeconds(
    {
      baseLatency: 0.012,
      outputLatency: 0.018,
      getOutputTimestamp: () => ({
        contextTime: 1.98,
        performanceTime: 4_980,
      }),
    },
    2,
    originSeconds + 5,
    2.1,
  );

  assert.equal(Math.abs(mediaTime - (originSeconds + 5.1)) < 1e-6, true);
});

test("audio clock rejects a stale post-resume hardware timestamp", () => {
  const originSeconds = performance.timeOrigin / 1_000;
  const mediaTime = playbackMediaTimeSeconds(
    {
      baseLatency: 0.012,
      outputLatency: 0.018,
      getOutputTimestamp: () => ({
        contextTime: 0,
        performanceTime: 0,
      }),
    },
    0.1,
    originSeconds + 5,
    0.2,
  );

  assert.equal(Math.abs(mediaTime - (originSeconds + 5.13)) < 1e-6, true);
});

function decodedAudio(
  duration = 0.1,
  channel = new Float32Array(Math.round(duration * 48_000)),
): AudioBuffer {
  return {
    duration,
    length: channel.length,
    numberOfChannels: 1,
    sampleRate: 48_000,
    getChannelData: () => channel,
  } as unknown as AudioBuffer;
}

function decodedChannels(
  sampleRate: number,
  channels: readonly Float32Array[],
  duration = (channels[0]?.length ?? 0) / sampleRate,
): AudioBuffer {
  const length = channels[0]?.length ?? 0;
  assert.equal(channels.length > 0, true);
  assert.equal(
    channels.every((channel) => channel.length === length),
    true,
  );
  return {
    duration,
    length,
    numberOfChannels: channels.length,
    sampleRate,
    getChannelData: (channel: number) => channels[channel]!,
  } as unknown as AudioBuffer;
}

function writeSine(
  output: Float32Array,
  sampleRateHz: number,
  frequencyHz: number,
  amplitude: number,
): void {
  for (let sample = 0; sample < output.length; sample += 1) {
    output[sample] =
      amplitude * Math.sin((2 * Math.PI * frequencyHz * sample) / sampleRateHz);
  }
}

class FakeAudioEnvironment implements PreparedSpeechAudioEnvironment {
  readonly decoded: AudioBuffer;
  readonly pcm: Float32Array;
  readonly playbackEnded: Deferred<void>[] = [];
  readonly playedBuffers: AudioBuffer[] = [];
  armPlaybackError: Error | null = null;
  startPlaybackError: Error | null = null;
  pendingCondition: Deferred<Float32Array> | null = null;
  playbackStartGate: Deferred<void> | null = null;
  onPlaybackStart: (() => void) | null = null;
  readonly startPlans: PreparedSpeechAudioStartPlan[] = [];
  readonly startedPlans: PreparedSpeechAudioStartPlan[] = [];
  readonly playbackOffsets: number[] = [];
  readonly startDelayMilliseconds: number[] = [];
  readonly mediaRemapOffsets: number[] = [];
  mediaRemapCalls = 0;
  currentContextTimeSeconds = 0;
  readonly audiblePlaybacks: boolean[] = [];
  decodeCalls = 0;
  snapshotCalls = 0;
  conditionCalls = 0;
  playbackCalls = 0;
  closeCalls = 0;
  playbackStopCalls = 0;
  playbackDisposeCalls = 0;
  playbackStartCalls = 0;
  captureBusCreateCalls = 0;
  captureBusConnectCalls = 0;
  captureBusDisposeCalls = 0;
  decodedBytes: Uint8Array | null = null;

  constructor(source: number | AudioBuffer = 0.1) {
    this.decoded = typeof source === "number" ? decodedAudio(source) : source;
    const sampleCount = Math.round(this.decoded.duration * 16_000) + 1;
    this.pcm = Float32Array.from(
      { length: sampleCount },
      (_, index) => index / Math.max(1, sampleCount - 1),
    );
  }

  isAudioBuffer(value: unknown): value is AudioBuffer {
    return (
      typeof value === "object" &&
      value !== null &&
      "duration" in value &&
      "getChannelData" in value
    );
  }

  snapshotDecodedAudio(decoded: AudioBuffer): AudioBuffer {
    this.snapshotCalls += 1;
    return decodedChannels(
      decoded.sampleRate,
      Array.from({ length: decoded.numberOfChannels }, (_, channel) =>
        decoded.getChannelData(channel).slice(),
      ),
      decoded.duration,
    );
  }

  decodeEncodedAudio(bytes: ArrayBuffer): Promise<AudioBuffer> {
    this.decodeCalls += 1;
    this.decodedBytes = new Uint8Array(bytes);
    this.decodedBytes[0] = 255;
    return Promise.resolve(this.decoded);
  }

  conditionForLipSync(): Promise<Float32Array> {
    this.conditionCalls += 1;
    return this.pendingCondition?.promise ?? Promise.resolve(this.pcm);
  }

  createCaptureBus() {
    this.captureBusCreateCalls += 1;
    const stream = {
      id: `progressive-capture-${this.captureBusCreateCalls}`,
    } as unknown as MediaStream;
    let disposed = false;
    return {
      stream,
      connect: (_source: AudioNode): void => {
        assert.equal(disposed, false);
        this.captureBusConnectCalls += 1;
      },
      dispose: (): void => {
        if (disposed) return;
        disposed = true;
        this.captureBusDisposeCalls += 1;
      },
    };
  }

  armPlayback(
    decoded: AudioBuffer,
    captureAudio: boolean,
    audible: boolean,
    captureBus?: ReturnType<FakeAudioEnvironment["createCaptureBus"]>,
  ) {
    this.playbackCalls += 1;
    this.audiblePlaybacks.push(audible);
    if (this.armPlaybackError !== null) {
      return Promise.reject(this.armPlaybackError);
    }
    this.playedBuffers.push(decoded);
    if (captureAudio && captureBus !== undefined) {
      captureBus.connect({} as AudioNode);
    }
    const ended = deferred<void>();
    this.playbackEnded.push(ended);
    let disposed = false;
    let stopped = false;
    let started = false;
    let planIndex = 0;
    const playback = {
      captureStream: captureAudio
        ? captureBus?.stream ??
          ({ id: `capture-${this.playbackCalls}` } as unknown as MediaStream)
        : null,
      ended: ended.promise,
      currentContextTimeSeconds: (): number => this.currentContextTimeSeconds,
      planStart: (delayMilliseconds: number): PreparedSpeechAudioStartPlan => {
        this.startDelayMilliseconds.push(delayMilliseconds);
        const plan = {
          contextTimeSeconds: 12.5 + planIndex * 0.1,
          mediaTimeSeconds: 42.25 + planIndex * 0.1,
        };
        planIndex += 1;
        this.startPlans.push(plan);
        return plan;
      },
      planStartAtContextTime: (
        contextTimeSeconds: number,
      ): PreparedSpeechAudioStartPlan => {
        const offset =
          this.mediaRemapOffsets[this.mediaRemapCalls] ?? 0;
        this.mediaRemapCalls += 1;
        return {
          contextTimeSeconds,
          mediaTimeSeconds:
            42.25 + (contextTimeSeconds - 12.5) + offset,
        };
      },
      startAt: (plan: PreparedSpeechAudioStartPlan, offsetSeconds = 0): void => {
        if (this.startPlaybackError !== null) {
          throw this.startPlaybackError;
        }
        assert.equal(Number.isFinite(plan.contextTimeSeconds), true);
        assert.equal(Number.isFinite(plan.mediaTimeSeconds), true);
        assert.equal(started, false);
        started = true;
        this.startedPlans.push(plan);
        this.playbackOffsets.push(offsetSeconds);
        this.playbackStartCalls += 1;
        this.onPlaybackStart?.();
      },
      stop: (): void => {
        if (stopped) return;
        stopped = true;
        this.playbackStopCalls += 1;
        ended.resolve();
      },
      dispose: (): void => {
        this.playbackDisposeCalls += 1;
        if (disposed) return;
        disposed = true;
        ended.resolve();
      },
    };
    return this.playbackStartGate === null
      ? Promise.resolve(playback)
      : this.playbackStartGate.promise.then(() => playback);
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }
}

function abortable<TResult>(
  promise: Promise<TResult>,
  signal: AbortSignal | undefined,
): Promise<TResult> {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<TResult>((resolve, reject) => {
    const aborted = (): void => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error);
      },
    );
  });
}

class FakeLipSync implements PreparedSpeechLipSyncRuntime {
  readonly readyPromise = Promise.resolve();
  readonly stagedTimelines: FiniteLipTimeline[] = [];
  readonly stageOptions: Array<
    Parameters<PreparedSpeechLipSyncRuntime["stageTimeline"]>[1]
  > = [];
  readonly activationAnchors: LipTimelinePresentationAnchor[] = [];
  readonly activationOptions: Array<
    Parameters<PreparedSpeechLipSyncRuntime["activateTimeline"]>[2]
  > = [];
  readonly cancelReasons: string[] = [];
  readonly cancelOptions: Array<
    Parameters<PreparedSpeechLipSyncRuntime["cancelTimeline"]>[2]
  > = [];
  pendingStage: Deferred<void> | null = null;
  pendingActivation: Deferred<void> | null = null;
  pendingCancellation: Deferred<void> | null = null;
  stageError: Error | null = null;
  activationError: Error | null = null;
  cancelError: Error | null = null;
  private nextSpeechGeneration = 1;
  readonly residentStages = new Set<string>();
  maximumResidentStages = 0;

  async stageTimeline(
    timeline: FiniteLipTimeline,
    options?: Parameters<PreparedSpeechLipSyncRuntime["stageTimeline"]>[1],
  ) {
    if (this.stageError !== null) throw this.stageError;
    this.stageOptions.push(options);
    this.stagedTimelines.push({
      ...timeline,
      values: timeline.values.slice(),
      activity: timeline.activity.slice(),
    });
    await abortable(
      this.pendingStage?.promise ?? Promise.resolve(),
      options?.signal,
    );
    const stageId = `stage-${this.stagedTimelines.length}`;
    this.residentStages.add(stageId);
    this.maximumResidentStages = Math.max(
      this.maximumResidentStages,
      this.residentStages.size,
    );
    return {
      stageId,
      speechGeneration: this.nextSpeechGeneration++,
    };
  }

  async activateTimeline(
    _stage: Parameters<PreparedSpeechLipSyncRuntime["activateTimeline"]>[0],
    anchor: LipTimelinePresentationAnchor,
    options?: Parameters<PreparedSpeechLipSyncRuntime["activateTimeline"]>[2],
  ): Promise<unknown> {
    this.activationAnchors.push(anchor);
    this.activationOptions.push(options);
    if (this.activationError !== null) throw this.activationError;
    await abortable(
      this.pendingActivation?.promise ?? Promise.resolve(),
      options?.signal,
    );
    return { type: "timeline-activated" };
  }

  async cancelTimeline(
    stage: Parameters<PreparedSpeechLipSyncRuntime["cancelTimeline"]>[0],
    reason: Parameters<PreparedSpeechLipSyncRuntime["cancelTimeline"]>[1],
    options?: Parameters<PreparedSpeechLipSyncRuntime["cancelTimeline"]>[2],
  ): Promise<unknown> {
    this.cancelReasons.push(reason);
    this.cancelOptions.push(options);
    if (this.cancelError !== null) throw this.cancelError;
    await (this.pendingCancellation?.promise ?? Promise.resolve());
    this.residentStages.delete(stage.stageId);
    return { type: "timeline-cancelled" };
  }
}

function runtime(
  audioEnvironment = new FakeAudioEnvironment(),
  lipSync = new FakeLipSync(),
  waitForFiniteTimelineTransport: Promise<unknown> = Promise.resolve(true),
  finiteTimelineTransportReady: () => boolean = () => true,
  ensureFiniteTimelineTransport: () => Promise<unknown> = () =>
    waitForFiniteTimelineTransport,
) {
  let silenceCount = 0;
  const preparedSpeech = new PreparedSpeechRuntime({
    lipSync,
    finiteTimelineTransportReady,
    ensureFiniteTimelineTransport,
    setSilence: () => {
      silenceCount += 1;
    },
    audioEnvironment,
  });
  return {
    audioEnvironment,
    lipSync,
    preparedSpeech,
    silenceCount: () => silenceCount,
  };
}

test("speech preparation is deterministic and phonetic", async () => {
  const audioEnvironment = new FakeAudioEnvironment();
  const lipSync = new FakeLipSync();
  const preparedSpeech = new PreparedSpeechRuntime({
    lipSync,
    finiteTimelineTransportReady: () => true,
    ensureFiniteTimelineTransport: () => Promise.resolve(true),
    setSilence: () => {},
    audioEnvironment,
  });

  const speech = await preparedSpeech.prepare(audioEnvironment.decoded, {
    transcript: "Bonjour.",
  });

  assert.deepEqual(speech.lipTimelineMetadata, {
    strategy: "phonetic",
    timing: "proportional",
    source: "text-rules",
    alignmentConfidence: null,
    reason: "empty-audio",
  });
});

test("speech preparation builds an authored audio-clock timeline", async () => {
  const sampleRateHz = 48_000;
  const channel = new Float32Array(sampleRateHz);
  writeSine(channel, sampleRateHz, 190, 0.12);
  const audioEnvironment = new FakeAudioEnvironment(
    decodedChannels(sampleRateHz, [channel]),
  );
  writeSine(audioEnvironment.pcm, 16_000, 190, 0.12);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );

  const speech = await harness.preparedSpeech.prepare(audioEnvironment.decoded, {
    transcript: "Bonsoir Naruto",
  });
  assert.deepEqual(speech.lipTimelineMetadata, {
    strategy: "phonetic",
    timing: "proportional",
    source: "text-rules",
    alignmentConfidence: null,
    reason: "alignment-unavailable",
  });
  assert.equal(Object.isFrozen(speech.lipTimelineMetadata), true);

  const playback = await harness.preparedSpeech.play(speech);
  assert.equal(lipSync.stagedTimelines.length, 1);
  assert.equal(
    lipSync.stagedTimelines[0]?.presentationLeadSamples,
    lipSync.stagedTimelines[0]?.firstCenterSample,
  );
  assert.equal(
    Object.hasOwn(lipSync.activationAnchors[0] ?? {}, "visemeCueTrack"),
    false,
  );
  audioEnvironment.playbackEnded[0]!.resolve();
  await playback.finished;
});

test("finite speech refuses a silently degraded non-timeline transport", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(),
    new FakeLipSync(),
    Promise.resolve(false),
    () => false,
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  await assert.rejects(
    harness.preparedSpeech.play(speech),
    (error: unknown) =>
      error instanceof Error &&
      error.message ===
        "Prepared speech requires the direct Queens presentation transport",
  );
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
  assert.equal(harness.lipSync.stagedTimelines.length, 0);
});

test("finite speech stages, activates and cancels through the direct route", async () => {
  const lipSync = new FakeLipSync();
  const harness = runtime(
    new FakeAudioEnvironment(),
    lipSync,
    Promise.resolve(true),
    () => true,
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const playback = await harness.preparedSpeech.play(speech);
  assert.equal(lipSync.stagedTimelines.length, 1);
  assert.equal(lipSync.activationAnchors.length, 1);
  assert.equal(harness.audioEnvironment.playbackStartCalls, 1);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  await playback.finished;
  assert.deepEqual(lipSync.cancelReasons, ["completed"]);
});

test("audio keeps the shared future anchor armed until renderer ACK", async () => {
  const lipSync = new FakeLipSync();
  lipSync.pendingActivation = deferred<void>();
  const harness = runtime(new FakeAudioEnvironment(), lipSync);
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const pendingPlayback = harness.preparedSpeech.play(speech);
  for (
    let turn = 0;
    turn < 20 && lipSync.activationAnchors.length === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  assert.equal(lipSync.activationAnchors.length, 1);
  assert.equal(harness.audioEnvironment.playbackStartCalls, 0);
  assert.equal(harness.audioEnvironment.startPlans.length, 1);
  assert.equal(
    harness.audioEnvironment.startDelayMilliseconds[0],
    QUEENS_PREPARED_SPEECH_START_LEAD_MS,
  );
  assert.equal(
    lipSync.activationOptions[0]?.timeoutMs,
    QUEENS_PREPARED_SPEECH_ACTIVATION_TIMEOUT_MS,
  );
  assert.equal(
    lipSync.activationOptions[0]?.signal instanceof AbortSignal,
    true,
  );
  lipSync.pendingActivation.resolve();

  const playback = await pendingPlayback;
  assert.equal(harness.audioEnvironment.playbackStartCalls, 1);
  assert.equal(playback.startedAtContextTime, 12.5);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await playback.finished).completed, true);
});

test("finite speech can target an absolute cross-frame media edge", async () => {
  const audioEnvironment = new FakeAudioEnvironment();
  audioEnvironment.currentContextTimeSeconds = 12.5;
  const lipSync = new FakeLipSync();
  const harness = runtime(audioEnvironment, lipSync);
  const speech = await harness.preparedSpeech.prepare(
    audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const playback = await harness.preparedSpeech.play(speech, {
    startAtMediaTimeSeconds: 43,
  });

  assert.equal(playback.startedAtContextTime, 13.25);
  assert.equal(playback.startedAtMediaTimeSeconds, 43);
  assert.equal(audioEnvironment.mediaRemapCalls, 1);
  assert.equal(audioEnvironment.startDelayMilliseconds.length, 0);
  assert.equal(audioEnvironment.startedPlans[0]!.mediaTimeSeconds, 43);
  assert.equal(lipSync.activationAnchors[0]!.mediaTimeSeconds, 43);
  audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await playback.finished).completed, true);
});

test("absolute media edge rejects invalid values before staging", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  await assert.rejects(
    harness.preparedSpeech.play(speech, {
      startAtMediaTimeSeconds: Number.NaN,
    }),
    (error: unknown) =>
      error instanceof RangeError &&
      error.message ===
        "Speech media start time must be finite and non-negative",
  );
  assert.equal(harness.lipSync.stagedTimelines.length, 0);
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
});

test("encoded input is copied, decoded and conditioned exactly once", async () => {
  const harness = runtime();
  const encoded = Uint8Array.from([1, 2, 3, 4]);
  const speech = await harness.preparedSpeech.prepare(encoded, {
    transcript: "Bonsoir Naruto",
    label: "tts",
  });

  assert.deepEqual(Array.from(encoded), [1, 2, 3, 4]);
  assert.deepEqual(
    Array.from(harness.audioEnvironment.decodedBytes!),
    [255, 2, 3, 4],
  );
  assert.equal(harness.audioEnvironment.decodeCalls, 1);
  assert.equal(harness.audioEnvironment.conditionCalls, 1);
  assert.equal(speech.sampleRateHz, 16_000);
  assert.equal(speech.sampleCount, 1_601);
  assert.equal(speech.relevantSpeechEndSample, 0);
  assert.equal(speech.visualNeutralSample, 0);
  assert.equal(speech.mouthGatePauseCount, 0);
  assert.equal(speech.lipTimelineMetadata.reason, "empty-audio");
  assert.equal(speech.transcript, "Bonsoir Naruto");
  assert.equal(speech.label, "tts");
  assert.equal(Object.isFrozen(speech), true);
});

test("preparation rejects missing, empty and non-pronounceable text", async () => {
  const harness = runtime();
  await assert.rejects(
    harness.preparedSpeech.prepare(
      harness.audioEnvironment.decoded,
      undefined as never,
    ),
    (error: unknown) =>
      error instanceof TypeError &&
      error.message === "Speech transcript must be a non-empty string",
  );
  await assert.rejects(
    harness.preparedSpeech.prepare(harness.audioEnvironment.decoded, {
      transcript: "   ",
    }),
    (error: unknown) =>
      error instanceof TypeError &&
      error.message === "Speech transcript must be a non-empty string",
  );
  await assert.rejects(
    harness.preparedSpeech.prepare(harness.audioEnvironment.decoded, {
      transcript: "... 👑 !!!",
    }),
    (error: unknown) =>
      error instanceof TypeError &&
      error.message ===
        "Speech transcript must contain a pronounceable token for fr",
  );
  assert.equal(harness.audioEnvironment.snapshotCalls, 0);
  assert.equal(harness.audioEnvironment.conditionCalls, 0);
});

test("progressive segments reject missing and non-pronounceable text", async () => {
  for (const [transcript, expectedMessage] of [
    [undefined, "A progressive TTS transcript must be a non-empty string"],
    ["... 👑 !!!", "A progressive TTS transcript must contain a pronounceable token for fr"],
  ] as const) {
    const harness = runtime(new FakeAudioEnvironment(1));
    await assert.rejects(
      harness.preparedSpeech.playProgressive(() =>
        (async function* () {
          yield {
            audio: decodedAudio(1, new Float32Array(1)),
            ...(transcript === undefined ? {} : { transcript }),
          } as never;
        })()
      ),
      (error: unknown) =>
        error instanceof TypeError && error.message === expectedMessage,
    );
    assert.equal(harness.audioEnvironment.snapshotCalls, 0);
    assert.equal(harness.audioEnvironment.conditionCalls, 0);
  }
});

test("prepared articulation closures are reused intact across replays", async () => {
  const channel = new Float32Array(48_000);
  writeSine(channel, 48_000, 205, 0.14);
  const audio = decodedChannels(48_000, [channel]);
  const harness = runtime(new FakeAudioEnvironment(audio));
  const speech = await harness.preparedSpeech.prepare(audio, {
    transcript: "Papa",
    wordAlignment: [{ text: "Papa", startSample: speechSampleTime(800), endSample: speechSampleTime(12_800) }],
  });
  const first = await harness.preparedSpeech.play(speech);
  const firstTrack = harness.lipSync.stagedTimelines[0]!.articulationClosureTrack!;
  assert.equal(firstTrack instanceof Uint32Array, true);
  assert.equal(firstTrack.length > 0, true);
  const expected = firstTrack.slice();
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  await first.finished;
  const second = await harness.preparedSpeech.play(speech);
  const secondTrack = harness.lipSync.stagedTimelines[1]!.articulationClosureTrack!;
  assert.strictEqual(secondTrack, firstTrack);
  assert.deepEqual(secondTrack, expected);
  harness.audioEnvironment.playbackEnded[1]!.resolve();
  await second.finished;
});

test("cross-realm Blob-like audio follows the encoded preparation path", async () => {
  const harness = runtime();
  const foreignBlob = {
    size: 3,
    type: "audio/wav",
    arrayBuffer: () => Promise.resolve(Uint8Array.from([4, 5, 6]).buffer),
  } as unknown as Blob;
  const speech = await harness.preparedSpeech.prepare(foreignBlob, {
    transcript: "Bonjour.",
  });

  assert.equal(speech.sampleCount, 1_601);
  assert.equal(harness.audioEnvironment.decodeCalls, 1);
  assert.deepEqual(
    Array.from(harness.audioEnvironment.decodedBytes!),
    [255, 5, 6],
  );
});

test("preparation turns the last vocal sample into a bounded visual deadline", async () => {
  const harness = runtime(new FakeAudioEnvironment(0.5));
  const playbackVoiceEnd = 7_200;
  const playbackChannel = harness.audioEnvironment.decoded.getChannelData(0);
  for (let sample = 0; sample < playbackVoiceEnd; sample += 1) {
    playbackChannel[sample] =
      Math.sin((sample * Math.PI * 2 * 190) / 48_000) * 0.18;
  }
  const canonicalVoiceEnd = Math.ceil(playbackVoiceEnd / 3);

  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  assert.equal(speech.relevantSpeechEndSample >= canonicalVoiceEnd - 24, true);
  assert.equal(speech.relevantSpeechEndSample <= canonicalVoiceEnd, true);
  assert.equal(
    speech.visualNeutralSample,
    speech.relevantSpeechEndSample + 1_600,
  );

  const playback = await harness.preparedSpeech.play(speech);
  assert.equal(
    harness.lipSync.activationAnchors[0]?.neutralAtSample,
    speech.visualNeutralSample,
  );
  assert.equal(
    harness.lipSync.activationAnchors[0]?.releaseStartSample,
    speech.relevantSpeechEndSample,
  );
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  await playback.finished;
});

test("preparation transports sparse internal-pause gates from playback PCM", async () => {
  const sampleRateHz = 48_000;
  const channel = new Float32Array(2 * sampleRateHz);
  for (const [startSeconds, endSeconds, frequencyHz] of [
    [0.1, 0.8, 190],
    [1.1, 1.8, 210],
  ] as const) {
    const start = Math.round(startSeconds * sampleRateHz);
    const end = Math.round(endSeconds * sampleRateHz);
    for (let sample = start; sample < end; sample += 1) {
      channel[sample] =
        Math.sin(
          ((sample - start) * Math.PI * 2 * frequencyHz) / sampleRateHz,
        ) * 0.16;
    }
  }
  const harness = runtime(
    new FakeAudioEnvironment(decodedChannels(sampleRateHz, [channel])),
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  assert.equal(speech.mouthGatePauseCount, 1);

  const playback = await harness.preparedSpeech.play(speech);
  const transitions =
    harness.lipSync.activationAnchors[0]?.mouthGateTransitions;
  assert.equal(transitions instanceof Uint32Array, true);
  assert.equal(transitions?.length, 4);
  assert.equal(transitions?.[0]! >= 0.81 * 16_000, true);
  assert.equal(transitions?.[0]! <= 0.84 * 16_000, true);
  assert.equal(transitions?.[1]! - transitions?.[0]!, 1280);
  assert.equal(transitions?.[3]! >= 1.05 * 16_000, true);
  assert.equal(transitions?.[3]! <= 1.08 * 16_000, true);
  assert.equal(transitions?.[3]! - transitions?.[2]!, 1280);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  await playback.finished;
});

test("visual release never extends beyond an audio file without tail silence", async () => {
  const harness = runtime();
  const playbackChannel = harness.audioEnvironment.decoded.getChannelData(0);
  for (let sample = 0; sample < playbackChannel.length; sample += 1) {
    playbackChannel[sample] =
      Math.sin((sample * Math.PI * 2 * 205) / 48_000) * 0.16;
  }

  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  assert.equal(speech.relevantSpeechEndSample > 0, true);
  assert.equal(speech.visualNeutralSample, speech.sampleCount);
});

test("native stereo 44.1 kHz maps its latest channel endpoint with ceil", async () => {
  const sampleRateHz = 44_100;
  const left = new Float32Array(17_640);
  const right = new Float32Array(left.length);
  const playbackVoiceEnd = 9_877;
  for (let sample = 1_000; sample < playbackVoiceEnd; sample += 1) {
    right[sample] =
      Math.sin((sample * Math.PI * 2 * 181) / sampleRateHz) * 0.17;
  }
  const audio = decodedChannels(sampleRateHz, [left, right]);
  const harness = runtime(new FakeAudioEnvironment(audio));
  const speech = await harness.preparedSpeech.prepare(audio, {
    transcript: "Bonjour.",
  });
  const expectedCanonicalEnd = Math.ceil(
    (playbackVoiceEnd * 16_000) / sampleRateHz,
  );

  assert.equal(
    speech.relevantSpeechEndSample >= expectedCanonicalEnd - 24,
    true,
  );
  assert.equal(speech.relevantSpeechEndSample <= expectedCanonicalEnd, true);
  assert.equal(
    speech.visualNeutralSample,
    speech.relevantSpeechEndSample + 1_600,
  );
});

test("AudioBuffer input skips decoding and replays one preparation", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  assert.equal(harness.audioEnvironment.decodeCalls, 0);
  assert.equal(harness.audioEnvironment.snapshotCalls, 1);
  assert.equal(harness.audioEnvironment.conditionCalls, 1);

  let finiteCapturePublishedBeforeStart = false;
  const first = await harness.preparedSpeech.play(speech, {
    captureAudio: true,
    onCaptureStream: (stream) => {
      finiteCapturePublishedBeforeStart = true;
      assert.equal(stream === null, false);
      assert.equal(harness.audioEnvironment.playbackStartCalls, 0);
    },
  });
  assert.equal(finiteCapturePublishedBeforeStart, true);
  assert.equal(first.captureStream === null, false);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await first.finished).completed, true);

  const second = await harness.preparedSpeech.play(speech);
  assert.equal(second.captureStream, null);
  harness.audioEnvironment.playbackEnded[1]!.resolve();
  assert.equal((await second.finished).completed, true);

  assert.equal(harness.audioEnvironment.conditionCalls, 1);
  assert.equal(harness.audioEnvironment.playbackCalls, 2);
  assert.deepEqual(harness.audioEnvironment.audiblePlaybacks, [true, true]);
  assert.equal(harness.lipSync.stagedTimelines.length, 2);
  assert.equal(
    harness.lipSync.stagedTimelines[0]?.values ===
      harness.lipSync.stagedTimelines[1]?.values,
    false,
  );
});

test("owned PCM resumes on its original audio and lip clocks", async () => {
  const harness = runtime();
  const { decoded } = harness.audioEnvironment;
  const speech = await harness.preparedSpeech.prepare(decoded, {
    transcript: "Bonjour.", takeAudioBufferOwnership: true,
  });
  await assert.rejects(harness.preparedSpeech.play(speech, { startSample: -1 }), RangeError);
  await assert.rejects(harness.preparedSpeech.play(speech, { startSample: speech.sampleCount }), RangeError);
  const playback = await harness.preparedSpeech.play(speech, { startSample: 640 });
  assert.equal(harness.audioEnvironment.snapshotCalls, 0);
  assert.equal(harness.audioEnvironment.playedBuffers[0], decoded);
  assert.deepEqual(harness.audioEnvironment.playbackOffsets, [0.04]);
  assert.equal(harness.lipSync.activationAnchors[0]?.startSample, 0);
  assert.equal(harness.lipSync.activationAnchors[0]?.offsetSamples, 640);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await playback.finished).completed, true);
});

test("muted playback keeps the prepared speech session and timeline active", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const playback = await harness.preparedSpeech.play(speech, {
    audible: false,
  });

  assert.deepEqual(harness.audioEnvironment.audiblePlaybacks, [false]);
  assert.equal(harness.audioEnvironment.playbackStartCalls, 1);

  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await playback.finished).completed, true);
});

test("caller-owned AudioBuffer mutation cannot change a preparation", async () => {
  const harness = runtime();
  harness.audioEnvironment.decoded.getChannelData(0)[0] = 0.25;
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  harness.audioEnvironment.decoded.getChannelData(0)[0] = 0.95;

  const playback = await harness.preparedSpeech.play(speech);
  assert.equal(
    harness.audioEnvironment.playedBuffers[0]!.getChannelData(0)[0],
    0.25,
  );
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  await playback.finished;
});

test("finite playback reuses its complete compact timeline and preserves EOS", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Naruto" },
  );
  const playback = await harness.preparedSpeech.play(speech);

  assert.deepEqual(harness.lipSync.activationAnchors[0], {
    mediaTimeSeconds: 42.25,
    startSample: 0,
    releaseStartSample: 0,
    neutralAtSample: 0,
  });
  assert.equal(harness.lipSync.stagedTimelines[0]?.sourceSampleCount, 1_601);

  harness.audioEnvironment.playbackEnded[0]!.resolve();
  const result = await playback.finished;
  assert.equal(result.completed, true);
  assert.equal(result.lipSync?.paddedSamples, 199);
  assert.deepEqual(harness.lipSync.cancelReasons, ["completed"]);
  assert.equal(harness.silenceCount(), 1);
});

test("stop cancels the active compact presentation and settles playback", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const playback = await harness.preparedSpeech.play(speech);

  const stopping = harness.preparedSpeech.stop();
  assert.equal(
    harness.audioEnvironment.playbackStopCalls,
    1,
    "a scheduled source is stopped synchronously before any queued JS",
  );
  await stopping;
  assert.deepEqual(await playback.finished, {
    completed: false,
    lipSync: null,
  });
  assert.deepEqual(harness.lipSync.cancelReasons, ["stop"]);
  assert.equal(harness.silenceCount(), 1);
});

test("an aborted preparation cannot publish stale PCM", async () => {
  const harness = runtime();
  const pending = deferred<Float32Array>();
  harness.audioEnvironment.pendingCondition = pending;
  const request = new AbortController();
  const preparation = harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour.", signal: request.signal },
  );

  request.abort();
  await assert.rejects(
    preparation,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  pending.resolve(harness.audioEnvironment.pcm);
  await Promise.resolve();
  assert.equal(harness.audioEnvironment.conditionCalls, 1);
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
});


test("stop invalidates an in-flight preparation without caller cooperation", async () => {
  const harness = runtime();
  const pending = deferred<Float32Array>();
  harness.audioEnvironment.pendingCondition = pending;
  const preparation = harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  for (
    let turn = 0;
    turn < 10 && harness.audioEnvironment.conditionCalls === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }

  await harness.preparedSpeech.stop();
  pending.resolve(harness.audioEnvironment.pcm);
  await assert.rejects(
    preparation,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
});

test("a second preparation supersedes the first deterministic snapshot", async () => {
  const harness = runtime();
  const firstCondition = deferred<Float32Array>();
  let conditionCalls = 0;
  harness.audioEnvironment.conditionForLipSync = () => {
    conditionCalls += 1;
    return conditionCalls === 1
      ? firstCondition.promise
      : Promise.resolve(harness.audioEnvironment.pcm);
  };
  const first = harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Première phrase." },
  );
  for (let turn = 0; turn < 10 && conditionCalls === 0; turn += 1) {
    await Promise.resolve();
  }

  const second = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Deuxième phrase." },
  );
  firstCondition.resolve(harness.audioEnvironment.pcm);
  await assert.rejects(
    first,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(second.sampleCount, harness.audioEnvironment.pcm.length);
});

test("the latest of two same-turn play requests is the only one started", async () => {
  const transportReady = deferred<void>();
  const harness = runtime(
    new FakeAudioEnvironment(),
    new FakeLipSync(),
    transportReady.promise,
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const first = harness.preparedSpeech.play(speech);
  const second = harness.preparedSpeech.play(speech);
  transportReady.resolve();

  await assert.rejects(
    first,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  const playback = await second;
  assert.equal(harness.audioEnvironment.playbackCalls, 1);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await playback.finished).completed, true);
});

test("same-turn stop cancels startup before readiness or staging", async () => {
  const transportReady = deferred<void>();
  const harness = runtime(
    new FakeAudioEnvironment(),
    new FakeLipSync(),
    transportReady.promise,
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const play = harness.preparedSpeech.play(speech);
  const stopping = harness.preparedSpeech.stop();
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  await stopping;
  assert.equal(harness.lipSync.stagedTimelines.length, 0);
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
});

test("stop aborts a sent stage and does not block the next replay", async () => {
  const lipSync = new FakeLipSync();
  const pendingStage = deferred<void>();
  lipSync.pendingStage = pendingStage;
  const harness = runtime(new FakeAudioEnvironment(), lipSync);
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const play = harness.preparedSpeech.play(speech);
  for (
    let turn = 0;
    turn < 20 && lipSync.stagedTimelines.length === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  assert.equal(
    lipSync.stageOptions[0]?.timeoutMs,
    QUEENS_PREPARED_SPEECH_STAGE_TIMEOUT_MS,
  );
  assert.equal(lipSync.stageOptions[0]?.signal instanceof AbortSignal, true);
  const stopping = harness.preparedSpeech.stop();
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  await stopping;
  assert.deepEqual(lipSync.cancelReasons, []);

  lipSync.pendingStage = null;
  const replay = await harness.preparedSpeech.play(speech);
  assert.equal(harness.audioEnvironment.playbackStartCalls, 1);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await replay.finished).completed, true);
  assert.deepEqual(lipSync.cancelReasons, ["completed"]);
  assert.equal(
    lipSync.cancelOptions[0]?.timeoutMs,
    QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
  );

  pendingStage.resolve();
  await Promise.resolve();
  assert.deepEqual(lipSync.cancelReasons, ["completed"]);
});

test("stop preserves its reason while renderer activation is pending", async () => {
  const lipSync = new FakeLipSync();
  lipSync.pendingActivation = deferred<void>();
  const harness = runtime(new FakeAudioEnvironment(), lipSync);
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const play = harness.preparedSpeech.play(speech);
  for (
    let turn = 0;
    turn < 20 && lipSync.activationAnchors.length === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  const stopping = harness.preparedSpeech.stop();
  assert.equal(
    harness.audioEnvironment.playbackStopCalls,
    1,
    "the armed source is stopped before the activation ACK settles",
  );
  await stopping;
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  assert.deepEqual(lipSync.cancelReasons, ["stop"]);
  assert.equal(harness.audioEnvironment.playbackStopCalls, 1);
  assert.equal(harness.audioEnvironment.playbackDisposeCalls, 1);
});

test("stop observes finite startup timeline cleanup failure", async () => {
  const lipSync = new FakeLipSync();
  lipSync.pendingActivation = deferred<void>();
  const harness = runtime(new FakeAudioEnvironment(), lipSync);
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const play = harness.preparedSpeech.play(speech);
  void play.catch(() => undefined);
  await waitUntil(
    () => lipSync.activationAnchors.length === 1,
    "finite activation did not become pending",
  );
  const cancelError = new Error("finite startup cancellation failed");
  lipSync.cancelError = cancelError;
  const stopping = harness.preparedSpeech.stop();
  void stopping.catch(() => undefined);

  await assert.rejects(play, (error: unknown) => {
    assert.equal(error instanceof AggregateError, true);
    assert.equal((error as AggregateError).errors[1], cancelError);
    return true;
  });
  const containsCancelError = (error: unknown): boolean =>
    error === cancelError ||
    (error instanceof AggregateError &&
      error.errors.some((nested: unknown) => containsCancelError(nested)));
  await assert.rejects(stopping, (error: unknown) => {
    assert.equal(error instanceof AggregateError, true);
    assert.equal(containsCancelError(error), true);
    return true;
  });
});

test("activation abandonment immediately renews the direct renderer route", async () => {
  const lipSync = new FakeLipSync();
  lipSync.pendingActivation = deferred<void>();
  let transportReady = true;
  let ensureCalls = 0;
  const ensureFiniteTimelineTransport = async (): Promise<true> => {
    ensureCalls += 1;
    transportReady = true;
    return true;
  };
  const harness = runtime(
    new FakeAudioEnvironment(),
    lipSync,
    Promise.resolve(true),
    () => transportReady,
    ensureFiniteTimelineTransport,
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const play = harness.preparedSpeech.play(speech);
  for (
    let turn = 0;
    turn < 20 && lipSync.activationOptions.length === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  lipSync.activationOptions[0]?.signal?.addEventListener(
    "abort",
    () => {
      transportReady = false;
    },
    { once: true },
  );
  await harness.preparedSpeech.stop();
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  for (let turn = 0; turn < 20 && ensureCalls < 2; turn += 1) {
    await Promise.resolve();
  }
  assert.equal(ensureCalls, 2, "initial readiness plus immediate recovery");
  assert.equal(transportReady, true);
});

test("same-turn destroy cancels startup and closes without waiting readiness", async () => {
  const transportReady = deferred<void>();
  const harness = runtime(
    new FakeAudioEnvironment(),
    new FakeLipSync(),
    transportReady.promise,
  );
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const play = harness.preparedSpeech.play(speech);
  const destroying = harness.preparedSpeech.destroy();
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  await destroying;
  assert.equal(harness.audioEnvironment.closeCalls, 1);
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
});

test("destroy preserves its reason while renderer activation is pending", async () => {
  const lipSync = new FakeLipSync();
  lipSync.pendingActivation = deferred<void>();
  const harness = runtime(new FakeAudioEnvironment(), lipSync);
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  const play = harness.preparedSpeech.play(speech);
  for (
    let turn = 0;
    turn < 20 && lipSync.activationAnchors.length === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  const destroying = harness.preparedSpeech.destroy();
  assert.equal(harness.audioEnvironment.playbackStopCalls, 1);
  await destroying;
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  assert.deepEqual(lipSync.cancelReasons, ["destroy"]);
  assert.equal(harness.audioEnvironment.closeCalls, 1);
});

test("an already-aborted play request leaves the current session untouched", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const current = await harness.preparedSpeech.play(speech);
  const request = new AbortController();
  request.abort(new DOMException("do not replace", "AbortError"));

  await assert.rejects(
    harness.preparedSpeech.play(speech, { signal: request.signal }),
    (error: unknown) =>
      error instanceof DOMException && error.message === "do not replace",
  );
  assert.equal(harness.audioEnvironment.playbackStopCalls, 0);
  assert.deepEqual(harness.lipSync.cancelReasons, []);

  harness.audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await current.finished).completed, true);
});

test("aborting a started play request stops and disposes its session", async () => {
  const harness = runtime();
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const request = new AbortController();
  const playback = await harness.preparedSpeech.play(speech, {
    signal: request.signal,
  });

  request.abort();
  assert.deepEqual(await playback.finished, {
    completed: false,
    lipSync: null,
  });
  assert.equal(harness.audioEnvironment.playbackStopCalls, 1);
  assert.equal(harness.audioEnvironment.playbackDisposeCalls, 1);
  assert.deepEqual(harness.lipSync.cancelReasons, ["abort"]);
});

test("abort while audio startup is pending disposes the late source", async () => {
  const harness = runtime();
  const startup = deferred<void>();
  harness.audioEnvironment.playbackStartGate = startup;
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const request = new AbortController();
  const play = harness.preparedSpeech.play(speech, {
    signal: request.signal,
  });

  for (
    let turn = 0;
    turn < 10 && harness.audioEnvironment.playbackCalls === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  assert.equal(harness.audioEnvironment.playbackCalls, 1);
  request.abort();
  startup.resolve();
  await assert.rejects(
    play,
    (error: unknown) =>
      error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(harness.audioEnvironment.playbackStopCalls, 1);
  assert.equal(harness.audioEnvironment.playbackDisposeCalls, 1);
});

test("audio scheduling failure cancels the staged timeline", async () => {
  const harness = runtime();
  harness.audioEnvironment.startPlaybackError = new Error("audio start failed");
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  await assert.rejects(
    harness.preparedSpeech.play(speech),
    (error: unknown) =>
      error instanceof Error && error.message === "audio start failed",
  );
  assert.deepEqual(harness.lipSync.cancelReasons, ["abort"]);
  assert.equal(harness.silenceCount(), 1);
});

test("stage failure publishes no armed audio or active session", async () => {
  const harness = runtime();
  harness.lipSync.stageError = new Error("stage failed");
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );

  await assert.rejects(
    harness.preparedSpeech.play(speech),
    (error: unknown) =>
      error instanceof Error && error.message === "stage failed",
  );
  assert.equal(harness.audioEnvironment.playbackCalls, 0);
  assert.deepEqual(harness.lipSync.cancelReasons, []);
});

test("terminal renderer cancellation failure still releases playback once", async () => {
  const harness = runtime();
  harness.lipSync.cancelError = new Error("renderer cancel failed");
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const playback = await harness.preparedSpeech.play(speech);
  harness.audioEnvironment.playbackEnded[0]!.resolve();

  await assert.rejects(
    playback.finished,
    (error: unknown) =>
      error instanceof Error && error.message === "renderer cancel failed",
  );
  assert.equal(harness.audioEnvironment.playbackDisposeCalls, 1);
  assert.equal(harness.silenceCount(), 1);
});

test("ended capture resources are released before a slow terminal ACK", async () => {
  const lipSync = new FakeLipSync();
  lipSync.pendingCancellation = deferred<void>();
  const harness = runtime(new FakeAudioEnvironment(), lipSync);
  const speech = await harness.preparedSpeech.prepare(
    harness.audioEnvironment.decoded,
    { transcript: "Bonjour." },
  );
  const playback = await harness.preparedSpeech.play(speech, {
    captureAudio: true,
  });

  harness.audioEnvironment.playbackEnded[0]!.resolve();
  for (
    let turn = 0;
    turn < 20 && lipSync.cancelReasons.length === 0;
    turn += 1
  ) {
    await Promise.resolve();
  }
  assert.deepEqual(lipSync.cancelReasons, ["completed"]);
  assert.equal(harness.audioEnvironment.playbackDisposeCalls, 1);
  lipSync.pendingCancellation.resolve();
  assert.equal((await playback.finished).completed, true);
  assert.equal(harness.audioEnvironment.playbackDisposeCalls, 1);
});

test("destroy is idempotent and refuses new preparation", async () => {
  const harness = runtime();
  await harness.preparedSpeech.destroy();
  await harness.preparedSpeech.destroy();
  assert.equal(harness.audioEnvironment.closeCalls, 1);
  await assert.rejects(
    harness.preparedSpeech.prepare(new ArrayBuffer(4), {
      transcript: "Bonjour.",
    }),
    (error: unknown) =>
      error instanceof DOMException &&
      error.name === "AbortError" &&
      error.message.includes("disposed"),
  );
});

for (const [language, text, vowel] of [["en", "my", "aɪ"], ["pt-BR", "mãe", "ɐ̃ɪ̃"], ["es-419", "mi", "i"], ["it", "ma", "a"], ["de", "mein", "aɪ"]] as const) {
test(language + " and timed IPA survive finite preparation and both progressive slots", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  writeSine(audioEnvironment.decoded.getChannelData(0), 48_000, 190, 0.12);
  writeSine(audioEnvironment.pcm, 16_000, 190, 0.12);
  const harness = runtime(audioEnvironment, new FakeLipSync(), Promise.resolve(true), () => true, () => Promise.resolve(true));
  audioEnvironment.decoded.getChannelData(0).fill(0, 38400);
  audioEnvironment.pcm.fill(0, 12800);
  const options = {
    transcript: text, language,
    wordAlignment: [{
      text, startSample: speechSampleTime(1600), endSample: speechSampleTime(12000),
      phones: [
        { symbol: "m", startSample: speechSampleTime(1600), endSample: speechSampleTime(3200) },
        { symbol: vowel, startSample: speechSampleTime(3200), endSample: speechSampleTime(12000) },
      ],
    }],
  };
  const finite = await harness.preparedSpeech.prepare(audioEnvironment.decoded, options);
  assert.equal(finite.language, language);
  assert.equal(finite.lipTimelineMetadata.source, "aligned-ipa");
  const observed: string[] = [];
  const playback = await harness.preparedSpeech.playProgressive(
    () => (async function* () {
      yield { audio: audioEnvironment.decoded, ...options };
      yield { audio: audioEnvironment.decoded, ...options };
    })(),
    { onSegmentPrepared(prepared) {
      assert.equal(prepared.lipTimelineMetadata.timing, "phone-aligned");
      observed.push(prepared.language);
    } },
  );
  await waitUntil(() => audioEnvironment.playbackStartCalls === 2, language + " look-ahead slot missing");
  assert.deepEqual(observed, [language, language]);
  audioEnvironment.playbackEnded[0]!.resolve();
  audioEnvironment.playbackEnded[1]!.resolve();
  assert.equal((await playback.finished).completed, true);
  await harness.preparedSpeech.destroy();
});
}

test("progressive speech schedules sixteen virtual minutes with two bounded slots", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  audioEnvironment.mediaRemapOffsets.push(0.01, -0.02, 0.03);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const fourMinutes = decodedAudio(240, new Float32Array(1));
  let pulls = 0;
  async function* source() {
    for (let index = 0; index < 4; index += 1) {
      pulls += 1;
      yield {
        audio: fourMinutes,
        transcript: `phrase ${String(index + 1)}`,
      };
    }
  }

  let progressiveCapturePublishedBeforeStart = false;
  const playback = await harness.preparedSpeech.playProgressive(
    () => source(),
    {
      captureAudio: true,
      onCaptureStream: (stream) => {
        progressiveCapturePublishedBeforeStart = true;
        assert.equal(
          (stream as unknown as { id: string }).id,
          "progressive-capture-1",
        );
        assert.equal(audioEnvironment.playbackStartCalls, 0);
      },
    },
  );
  assert.equal(progressiveCapturePublishedBeforeStart, true);
  assert.equal(
    (playback.captureStream as unknown as { id: string }).id,
    "progressive-capture-1",
  );
  assert.equal(audioEnvironment.captureBusCreateCalls, 1);
  await waitUntil(
    () => audioEnvironment.playbackStartCalls === 2,
    "B was not scheduled while A was playing",
  );
  assert.equal(pulls, 2);
  assert.equal(lipSync.maximumResidentStages, 2);
  assert.equal(audioEnvironment.captureBusConnectCalls, 2);

  audioEnvironment.playbackEnded[0]!.resolve();
  await waitUntil(() => audioEnvironment.playbackStartCalls === 3, "C missing");
  assert.equal(pulls, 3);
  audioEnvironment.playbackEnded[1]!.resolve();
  await waitUntil(() => audioEnvironment.playbackStartCalls === 4, "D missing");
  assert.equal(pulls, 4);
  audioEnvironment.playbackEnded[2]!.resolve();
  await waitUntil(
    () => lipSync.cancelReasons.length >= 3,
    "C was not retired",
  );
  audioEnvironment.playbackEnded[3]!.resolve();

  const result = await playback.finished;
  assert.deepEqual(result, {
    completed: true,
    segmentsCompleted: 4,
    durationSeconds: 960,
  });
  assert.equal(lipSync.maximumResidentStages, 2);
  assert.equal(lipSync.residentStages.size, 0);
  assert.equal(audioEnvironment.captureBusConnectCalls, 4);
  assert.equal(audioEnvironment.captureBusDisposeCalls, 1);
  assert.equal(audioEnvironment.startPlans.length, 1);
  assert.deepEqual(
    audioEnvironment.startedPlans.map((plan) => plan.contextTimeSeconds),
    [12.5, 252.5, 492.5, 732.5],
  );
  assert.deepEqual(
    audioEnvironment.startedPlans.map((plan) => plan.mediaTimeSeconds),
    [42.25, 282.26, 522.23, 762.28],
  );
  assert.deepEqual(
    lipSync.activationAnchors.map((anchor) => anchor.mediaTimeSeconds),
    [42.25, 282.26, 522.23, 762.28],
  );
});

test("the first progressive segment atomically falls back from an overlong sidecar", async () => {
  const sampleRateHz = 48_000;
  const channel = new Float32Array(sampleRateHz);
  writeSine(channel, sampleRateHz, 190, 0.12);
  const audioEnvironment = new FakeAudioEnvironment(
    decodedChannels(sampleRateHz, [channel]),
  );
  writeSine(audioEnvironment.pcm, 16_000, 190, 0.12);
  const harness = runtime(
    audioEnvironment,
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );

  const observed: Array<{
    index: number;
    metadata: PreparedSpeech["lipTimelineMetadata"];
  }> = [];
  const playback = await harness.preparedSpeech.playProgressive(
    () =>
      (async function* () {
        yield {
          audio: audioEnvironment.decoded,
          transcript: "Bonsoir",
          wordAlignment: [
            {
              text: "Bonsoir",
              startSample: speechSampleTime(0),
              endSample: speechSampleTime(audioEnvironment.pcm.length + 1),
            },
          ],
        };
      })(),
    {
      onSegmentPrepared(prepared, index) {
        observed.push({ index, metadata: prepared.lipTimelineMetadata });
      },
    },
  );
  assert.deepEqual(observed, [{
    index: 0,
    metadata: {
      strategy: "phonetic",
      timing: "proportional",
      source: "text-rules",
      alignmentConfidence: null,
      reason: "alignment-out-of-bounds",
    },
  }]);
  assert.equal(harness.lipSync.stagedTimelines.length, 1);
  audioEnvironment.playbackEnded[0]!.resolve();
  assert.equal((await playback.finished).completed, true);
});

test("progressive five-minute cap rejects decoded and encoded input before conditioning", async () => {
  const oversized = decodedAudio(300.001, new Float32Array(1));

  const decodedEnvironment = new FakeAudioEnvironment(1);
  const decodedLipSync = new FakeLipSync();
  const decodedHarness = runtime(decodedEnvironment, decodedLipSync);
  await assert.rejects(
    decodedHarness.preparedSpeech.playProgressive(() =>
      (async function* () {
        yield { audio: oversized, transcript: "Trop long." };
      })()
    ),
    (error: unknown) =>
      error instanceof RangeError && error.message.includes("five minutes"),
  );
  assert.equal(decodedEnvironment.snapshotCalls, 0);
  assert.equal(decodedEnvironment.conditionCalls, 0);

  const encodedEnvironment = new FakeAudioEnvironment(1);
  Object.assign(encodedEnvironment, { decoded: oversized });
  const encodedLipSync = new FakeLipSync();
  const encodedHarness = runtime(encodedEnvironment, encodedLipSync);
  await assert.rejects(
    encodedHarness.preparedSpeech.playProgressive(() =>
      (async function* () {
        yield { audio: new Uint8Array([1, 2, 3]), transcript: "Trop long." };
      })()
    ),
    (error: unknown) =>
      error instanceof RangeError && error.message.includes("five minutes"),
  );
  assert.equal(encodedEnvironment.decodeCalls, 1);
  assert.equal(encodedEnvironment.conditionCalls, 0);
});

test("progressive EOF may become known shortly after the final audio edge", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const eof = deferred<IteratorResult<never, void>>();
  let nextCalls = 0;
  const source: AsyncIterable<{
    audio: AudioBuffer;
    transcript: string;
  }> = {
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          return nextCalls === 1
            ? Promise.resolve({
                done: false as const,
                value: {
                  audio: decodedAudio(1, new Float32Array(1)),
                  transcript: "Dernière phrase.",
                },
              })
            : eof.promise;
        },
      };
    },
  };
  const playback = await harness.preparedSpeech.playProgressive(() => source);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  globalThis.setTimeout(() => eof.resolve({ done: true, value: undefined }), 50);
  assert.deepEqual(await playback.finished, {
    completed: true,
    segmentsCompleted: 1,
    durationSeconds: 1,
  });
});

test("a segment arriving after its audio edge resumes from a safe future anchor", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const late = deferred<IteratorResult<{
    audio: AudioBuffer;
    transcript: string;
  }, void>>();
  let nextCalls = 0;
  const source = {
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          if (nextCalls === 1) {
            return Promise.resolve({
              done: false as const,
              value: {
                audio: decodedAudio(1, new Float32Array(1)),
                transcript: "A.",
              },
            });
          }
          return nextCalls === 2
            ? late.promise
            : Promise.resolve({ done: true as const, value: undefined });
        },
        return: () => Promise.resolve({ done: true as const, value: undefined }),
      };
    },
  };
  const playback = await harness.preparedSpeech.playProgressive(() => source);
  harness.audioEnvironment.currentContextTimeSeconds = 13.5;
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  late.resolve({
    done: false,
    value: {
      audio: decodedAudio(1, new Float32Array(1)),
      transcript: "B trop tard.",
    },
  });
  await waitUntil(
    () => harness.audioEnvironment.playbackStartCalls === 2,
    "late B was not rescheduled",
  );
  assert.equal(
    harness.audioEnvironment.startedPlans[1]!.contextTimeSeconds > 13.5,
    true,
  );
  assert.equal(
    harness.lipSync.activationAnchors[1]!.mediaTimeSeconds,
    harness.audioEnvironment.startedPlans[1]!.mediaTimeSeconds,
  );
  harness.audioEnvironment.playbackEnded[1]!.resolve();
  assert.deepEqual(await playback.finished, {
    completed: true,
    segmentsCompleted: 2,
    durationSeconds: 2,
  });
  assert.equal(harness.lipSync.residentStages.size, 0);
});

test("a blocked next pull waits silently and stop still releases the source", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let sourceSignal: AbortSignal | null = null;
  let nextCalls = 0;
  let returnCalls = 0;
  const blocked = deferred<IteratorResult<never, void>>();
  const playback = await harness.preparedSpeech.playProgressive((signal) => {
    sourceSignal = signal;
    return {
      [Symbol.asyncIterator]() {
        return {
          next: () => {
            nextCalls += 1;
            return nextCalls === 1
              ? Promise.resolve({
                  done: false as const,
                  value: {
                    audio: decodedAudio(1, new Float32Array(1)),
                    transcript: "A.",
                  },
                })
              : blocked.promise;
          },
          return: () => {
            returnCalls += 1;
            return Promise.resolve({ done: true as const, value: undefined });
          },
        };
      },
    };
  });
  await waitUntil(() => nextCalls === 2, "B pull did not start");
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  let playbackSettled = false;
  void playback.finished.finally(() => {
    playbackSettled = true;
  });
  await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
  assert.equal(playbackSettled, false);
  await harness.preparedSpeech.stop();
  assert.deepEqual(await playback.finished, {
    completed: false,
    segmentsCompleted: 1,
    durationSeconds: 1,
  });
  assert.equal((sourceSignal as AbortSignal | null)?.aborted, true);
  assert.equal(returnCalls, 1);
});

test("B that misses pose pre-roll is moved later without acceleration", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const second = deferred<IteratorResult<{
    audio: AudioBuffer;
    transcript: string;
  }, void>>();
  let nextCalls = 0;
  const playback = await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          if (nextCalls === 1) {
            return Promise.resolve({
              done: false as const,
              value: {
                audio: decodedAudio(1, new Float32Array(1)),
                transcript: "A.",
              },
            });
          }
          return nextCalls === 2
            ? second.promise
            : Promise.resolve({ done: true as const, value: undefined });
        },
        return: () => Promise.resolve({ done: true as const, value: undefined }),
      };
    },
  }));
  await waitUntil(() => nextCalls === 2, "B pull did not start");
  audioEnvironment.currentContextTimeSeconds = 13.499;
  second.resolve({
    done: false,
    value: {
      audio: decodedAudio(1, new Float32Array(1)),
      transcript: "B.",
    },
  });
  await waitUntil(
    () => audioEnvironment.playbackStartCalls === 2,
    "B was not rescheduled",
  );
  assert.equal(lipSync.activationAnchors.length, 2);
  assert.equal(
    audioEnvironment.startedPlans[1]!.contextTimeSeconds > 13.5,
    true,
  );
  audioEnvironment.playbackEnded[0]!.resolve();
  audioEnvironment.playbackEnded[1]!.resolve();
  assert.deepEqual(await playback.finished, {
    completed: true,
    segmentsCompleted: 2,
    durationSeconds: 2,
  });
});

test("a spontaneous source AbortError remains an application-visible failure", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let nextCalls = 0;
  const playback = await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          return nextCalls === 1
            ? Promise.resolve({
                done: false as const,
                value: {
                  audio: decodedAudio(1, new Float32Array(1)),
                  transcript: "A.",
                },
              })
            : Promise.reject(
                new DOMException("TTS connection failed", "AbortError"),
              );
        },
        return: () => Promise.resolve({ done: true as const, value: undefined }),
      };
    },
  }));
  await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
  assert.equal(harness.audioEnvironment.playbackStopCalls, 0);
  harness.audioEnvironment.playbackEnded[0]!.resolve();
  await assert.rejects(
    playback.finished,
    (error: unknown) =>
      error instanceof DOMException &&
      error.name === "AbortError" &&
      error.message === "TTS connection failed",
  );
});

test("a rejected look-ahead never truncates the phrase already audible in A", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const voicedToEdge = new Float32Array(48_000);
  writeSine(voicedToEdge, 48_000, 440, 0.2);
  const audio = decodedAudio(1, voicedToEdge);
  let pulls = 0;
  let sourceSignal: AbortSignal | null = null;
  const playback = await harness.preparedSpeech.playProgressive((signal) => {
    sourceSignal = signal;
    return (async function* () {
      pulls += 1;
      yield { audio, transcript: "A parle jusqu'au bord." };
      pulls += 1;
      yield { audio, transcript: "B." };
    })();
  });
  await waitUntil(() => pulls === 2, "B was not inspected");
  await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
  assert.equal((sourceSignal as AbortSignal | null)?.aborted, true);
  assert.equal(audioEnvironment.playbackStopCalls, 0);
  assert.equal(audioEnvironment.playbackCalls, 1);
  assert.equal(lipSync.residentStages.size, 1);

  audioEnvironment.playbackEnded[0]!.resolve();
  await assert.rejects(
    playback.finished,
    (error: unknown) => error instanceof ProgressiveSpeechBoundaryError,
  );
  assert.equal(lipSync.residentStages.size, 0);
});

test("progressive cleanup errors preserve the primary look-ahead failure", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const voicedToEdge = new Float32Array(48_000);
  writeSine(voicedToEdge, 48_000, 440, 0.2);
  const audio = decodedAudio(1, voicedToEdge);
  let pulls = 0;
  const sourceCloseError = new Error("source close failed");
  const rendererCancelError = new Error("renderer cancel failed");
  const playback = await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          pulls += 1;
          return Promise.resolve({
            done: false as const,
            value: {
              audio,
              transcript: pulls === 1 ? "A parle." : "B arrive.",
            },
          });
        },
        return: () => Promise.reject(sourceCloseError),
      };
    },
  }));
  await waitUntil(() => pulls === 2, "B was not inspected");
  await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
  lipSync.cancelError = rendererCancelError;
  audioEnvironment.playbackEnded[0]!.resolve();

  await assert.rejects(playback.finished, (error: unknown) => {
    assert.equal(error instanceof AggregateError, true);
    assert.equal((error as AggregateError).errors.length, 3);
    assert.equal(
      (error as AggregateError).errors[0] instanceof ProgressiveSpeechBoundaryError,
      true,
    );
    assert.equal((error as AggregateError).errors[1], rendererCancelError);
    assert.equal((error as AggregateError).errors[2], sourceCloseError);
    return true;
  });
});

test("stop after EOF is known cannot report the final segment completed", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let nextCalls = 0;
  const playback = await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          return Promise.resolve(
            nextCalls === 1
              ? {
                  done: false as const,
                  value: {
                    audio: decodedAudio(1, new Float32Array(1)),
                    transcript: "Dernière phrase.",
                  },
                }
              : { done: true as const, value: undefined },
          );
        },
      };
    },
  }));
  await waitUntil(() => nextCalls === 2, "EOF was not pulled");
  await harness.preparedSpeech.stop();
  assert.deepEqual(await playback.finished, {
    completed: false,
    segmentsCompleted: 0,
    durationSeconds: 0,
  });
});

test("progressive stop aborts network pull and awaits iterator release", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let factorySignal: AbortSignal | null = null;
  let returnCalls = 0;
  let nextCalls = 0;
  const blocked = deferred<IteratorResult<never, void>>();
  const playback = await harness.preparedSpeech.playProgressive((signal) => {
    factorySignal = signal;
    return {
      [Symbol.asyncIterator]() {
        return {
          next: () => {
            nextCalls += 1;
            return nextCalls === 1
              ? Promise.resolve({
                  done: false as const,
                  value: {
                    audio: decodedAudio(1, new Float32Array(1)),
                    transcript: "A.",
                  },
                })
              : blocked.promise;
          },
          return: () => {
            returnCalls += 1;
            return Promise.resolve({ done: true as const, value: undefined });
          },
        };
      },
    };
  });
  await waitUntil(() => nextCalls === 2, "network look-ahead did not start");
  await harness.preparedSpeech.stop();
  assert.equal((factorySignal as AbortSignal | null)?.aborted, true);
  assert.equal(returnCalls, 1);
  assert.equal((await playback.finished).completed, false);
  assert.equal(harness.lipSync.residentStages.size, 0);
});

test("a non-cooperative iterator return cannot hang stop", async () => {
  const harness = runtime(
    new FakeAudioEnvironment(1),
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let nextCalls = 0;
  const blocked = deferred<IteratorResult<never, void>>();
  await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          return nextCalls === 1
            ? Promise.resolve({
                done: false as const,
                value: {
                  audio: decodedAudio(1, new Float32Array(1)),
                  transcript: "A.",
                },
              })
            : blocked.promise;
        },
        return: () => new Promise<IteratorResult<never, void>>(() => undefined),
      };
    },
  }));
  const started = Date.now();
  await assert.rejects(
    harness.preparedSpeech.stop(),
    (error: unknown) => error instanceof AggregateError,
  );
  assert.equal(Date.now() - started < 1_000, true);
});

test("destroy blocks new work immediately and is bounded by source-close timeout", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const harness = runtime(
    audioEnvironment,
    new FakeLipSync(),
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let nextCalls = 0;
  const blocked = deferred<IteratorResult<never, void>>();
  await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          return nextCalls === 1
            ? Promise.resolve({
                done: false as const,
                value: {
                  audio: decodedAudio(1, new Float32Array(1)),
                  transcript: "A.",
                },
              })
            : blocked.promise;
        },
        return: () => new Promise<IteratorResult<never, void>>(() => undefined),
      };
    },
  }));
  const destroying = harness.preparedSpeech.destroy();
  assert.equal(harness.preparedSpeech.destroy(), destroying);
  await assert.rejects(
    harness.preparedSpeech.prepare(decodedAudio(1, new Float32Array(1)), {
      transcript: "Bonjour.",
    }),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  await assert.rejects(destroying, (error: unknown) => error instanceof AggregateError);
  assert.equal(audioEnvironment.closeCalls, 1);
});

test("progressive stop reports renderer cancellation cleanup failure", async () => {
  const lipSync = new FakeLipSync();
  const harness = runtime(
    new FakeAudioEnvironment(1),
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  let nextCalls = 0;
  const blocked = deferred<IteratorResult<never, void>>();
  await harness.preparedSpeech.playProgressive(() => ({
    [Symbol.asyncIterator]() {
      return {
        next: () => {
          nextCalls += 1;
          return nextCalls === 1
            ? Promise.resolve({
                done: false as const,
                value: {
                  audio: decodedAudio(1, new Float32Array(1)),
                  transcript: "A.",
                },
              })
            : blocked.promise;
        },
        return: () => Promise.resolve({ done: true as const, value: undefined }),
      };
    },
  }));
  lipSync.cancelError = new Error("renderer cancel failed");
  await assert.rejects(
    harness.preparedSpeech.stop(),
    (error: unknown) => error instanceof AggregateError,
  );
});

test("progressive startup and concurrent stop preserve release and source-close failures", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(audioEnvironment, lipSync);
  const cancelError = new Error("initial slot release failed");
  const closeError = new Error("initial source close failed");
  let stopping: Promise<void> | null = null;
  audioEnvironment.onPlaybackStart = () => {
    globalThis.queueMicrotask(() => {
      lipSync.cancelError = cancelError;
      stopping = harness.preparedSpeech.stop();
      void stopping.catch(() => undefined);
    });
  };
  let sourceSignal: AbortSignal | null = null;
  let returnCalls = 0;

  await assert.rejects(
    harness.preparedSpeech.playProgressive((signal) => {
      sourceSignal = signal;
      let delivered = false;
      return {
        [Symbol.asyncIterator]() {
          return {
            next: () => {
              if (delivered) {
                return Promise.resolve({
                  done: true as const,
                  value: undefined,
                });
              }
              delivered = true;
              return Promise.resolve({
                done: false as const,
                value: {
                  audio: decodedAudio(1, new Float32Array(1)),
                  transcript: "A.",
                },
              });
            },
            return: () => {
              returnCalls += 1;
              return Promise.reject(closeError);
            },
          };
        },
      };
    }),
    (error: unknown) => {
      assert.equal(error instanceof AggregateError, true);
      const failures = (error as AggregateError).errors;
      assert.equal(failures.length, 3);
      assert.equal(
        failures[0] instanceof DOMException && failures[0].name === "AbortError",
        true,
      );
      assert.equal(failures[1], cancelError);
      assert.equal(failures[2], closeError);
      return true;
    },
  );
  assert.equal(stopping === null, false);
  const containsFailure = (error: unknown, expected: unknown): boolean =>
    error === expected ||
    (error instanceof AggregateError &&
      error.errors.some((nested: unknown) =>
        containsFailure(nested, expected),
      ));
  await assert.rejects(stopping!, (error: unknown) => {
    assert.equal(error instanceof AggregateError, true);
    assert.equal(containsFailure(error, cancelError), true);
    assert.equal(containsFailure(error, closeError), true);
    return true;
  });
  assert.equal((sourceSignal as AbortSignal | null)?.aborted, true);
  assert.equal(returnCalls, 1);
});

test("B activation preserves its primary failure when stage cancellation also fails", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const activationError = new Error("B activation failed");
  const cancelError = new Error("B stage cancel failed");
  audioEnvironment.onPlaybackStart = () => {
    if (audioEnvironment.playbackStartCalls === 1) {
      lipSync.activationError = activationError;
      lipSync.cancelError = cancelError;
    }
  };
  const playback = await harness.preparedSpeech.playProgressive(() =>
    (async function* () {
      yield {
        audio: decodedAudio(1, new Float32Array(1)),
        transcript: "A.",
      };
      yield {
        audio: decodedAudio(1, new Float32Array(1)),
        transcript: "B.",
      };
    })()
  );
  let aEnded = false;
  void audioEnvironment.playbackEnded[0]!.promise.then(() => {
    aEnded = true;
  });
  await waitUntil(
    () => lipSync.cancelReasons.length === 1,
    "B stage cancellation was not attempted",
  );
  assert.equal(aEnded, false, "the B failure must not truncate A");
  assert.equal(audioEnvironment.playbackStartCalls, 1);

  lipSync.activationError = null;
  lipSync.cancelError = null;
  audioEnvironment.playbackEnded[0]!.resolve();
  await assert.rejects(playback.finished, (error: unknown) => {
    assert.equal(error instanceof AggregateError, true);
    assert.deepEqual(
      (error as AggregateError).errors,
      [activationError, cancelError],
    );
    return true;
  });
});

test("stop reports B stage cleanup failure while activation is pending", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const pendingBActivation = deferred<void>();
  audioEnvironment.onPlaybackStart = () => {
    if (audioEnvironment.playbackStartCalls === 1) {
      lipSync.pendingActivation = pendingBActivation;
    }
  };
  const playback = await harness.preparedSpeech.playProgressive(() =>
    (async function* () {
      yield {
        audio: decodedAudio(1, new Float32Array(1)),
        transcript: "A.",
      };
      yield {
        audio: decodedAudio(1, new Float32Array(1)),
        transcript: "B.",
      };
    })()
  );
  await waitUntil(
    () => lipSync.activationAnchors.length === 2,
    "B activation did not become pending",
  );
  const cancelError = new Error("B cancellation cleanup failed");
  lipSync.cancelError = cancelError;
  const containsCancelError = (error: unknown): boolean =>
    error === cancelError ||
    (error instanceof AggregateError &&
      error.errors.some((nested: unknown) => containsCancelError(nested)));

  await assert.rejects(
    harness.preparedSpeech.stop(),
    (error: unknown) => containsCancelError(error),
  );
  await assert.rejects(
    playback.finished,
    (error: unknown) => containsCancelError(error),
  );
});

test("abort during first startAt cannot orphan audio before listener install", async () => {
  const request = new AbortController();
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  audioEnvironment.onPlaybackStart = () => request.abort();
  await assert.rejects(
    harness.preparedSpeech.playProgressive(
      () => async function* () {
        yield {
          audio: decodedAudio(1, new Float32Array(1)),
          transcript: "A.",
        };
      }(),
      { signal: request.signal },
    ),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(audioEnvironment.playbackStopCalls, 1);
  assert.equal(audioEnvironment.playbackDisposeCalls, 1);
  assert.equal(lipSync.residentStages.size, 0);
});

test("finite play also closes an abort fired synchronously inside startAt", async () => {
  const request = new AbortController();
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(audioEnvironment, lipSync);
  const speech = await harness.preparedSpeech.prepare(audioEnvironment.decoded, {
    transcript: "Bonjour.",
  });
  audioEnvironment.onPlaybackStart = () => request.abort();
  await assert.rejects(
    harness.preparedSpeech.play(speech, { signal: request.signal }),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError",
  );
  assert.equal(audioEnvironment.playbackStopCalls, 1);
  assert.equal(audioEnvironment.playbackDisposeCalls, 1);
  assert.equal(lipSync.residentStages.size, 0);
});

test("finite playback releases its renderer stage when the audio clock fails", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(audioEnvironment, lipSync);
  const speech = await harness.preparedSpeech.prepare(audioEnvironment.decoded, {
    transcript: "Bonjour.",
  });
  const playback = await harness.preparedSpeech.play(speech);
  const clockError = new Error("audio clock interrupted");
  audioEnvironment.playbackEnded[0]!.reject(clockError);
  await assert.rejects(playback.finished, (error: unknown) => error === clockError);
  assert.deepEqual(lipSync.cancelReasons, ["abort"]);
  assert.equal(lipSync.residentStages.size, 0);
});

test("audio-clock failure aborts pending B without orphaning its playback or stage", async () => {
  const audioEnvironment = new FakeAudioEnvironment(1);
  const lipSync = new FakeLipSync();
  const harness = runtime(
    audioEnvironment,
    lipSync,
    Promise.resolve(true),
    () => true,
    () => Promise.resolve(true),
  );
  const pendingBCondition = deferred<Float32Array>();
  audioEnvironment.onPlaybackStart = () => {
    if (audioEnvironment.playbackStartCalls === 1) {
      audioEnvironment.pendingCondition = pendingBCondition;
    }
  };
  let sourceSignal: AbortSignal | null = null;
  const playback = await harness.preparedSpeech.playProgressive((signal) => {
    sourceSignal = signal;
    return (async function* () {
      yield {
        audio: decodedAudio(1, new Float32Array(1)),
        transcript: "A.",
      };
      yield {
        audio: decodedAudio(1, new Float32Array(1)),
        transcript: "B.",
      };
    })();
  });
  await waitUntil(
    () => audioEnvironment.conditionCalls === 2,
    "B conditioning did not start",
  );

  const clockError = new Error("audio clock interrupted");
  audioEnvironment.playbackEnded[0]!.reject(clockError);
  await assert.rejects(playback.finished, (error: unknown) => error === clockError);
  assert.equal((sourceSignal as AbortSignal | null)?.aborted, true);
  assert.equal(audioEnvironment.playbackCalls, 1);
  assert.equal(lipSync.stagedTimelines.length, 1);
  assert.equal(lipSync.residentStages.size, 0);
});
