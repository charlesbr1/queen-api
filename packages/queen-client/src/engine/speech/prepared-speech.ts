import {
  QUEENS_SPEECH_SAMPLE_RATE_HZ,
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import { estimateLastRelevantSpeechSample } from "../../buddy/speech/speech-endpoint-detector.js";
import {
  detectInternalMouthGateTransitions,
  QUEENS_MOUTH_GATE_TRANSITION_STRIDE,
  type QueensMouthGateTransitions,
} from "../../buddy/speech/pcm-mouth-gate.js";
import type { QueensWordAlignment } from "@cercle/queen-commons/internal/buddy/speech/word-alignment";
import {
  type FiniteLipTimeline,
  QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE,
  QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES,
  QUEENS_LIP_TIMELINE_RELEASE_SAMPLES,
} from "../../buddy/speech/finite-lip-timeline.js";
import {
  queensTimelinePoseLeadSamples,
} from
  "../../buddy/speech/queens-lip-presentation.js";
import { assertQueensAudioPan, QueensAudioOutput } from '../../audio/audio-pan.js';
import type { CompactLipTimelineAnchor as LipTimelinePresentationAnchor } from "../../buddy/speech/queens-lip-presentation.js";
import {
  compilePhoneticLipTimeline,
  type PhoneticLipTimelineReason,
  type PhoneticLipTimelineSource,
  type PhoneticLipTimelineTiming,
} from "./phonetic-lip-timeline.js";
import {
  hasPronounceableSpeechText,
} from "@cercle/queen-commons/internal/engine/speech/pronounceable-speech";
import { resolveQueensSpeechLanguage, type QueensSpeechLanguage } from "@cercle/queen-commons/internal/engine/speech/speech-language";

export const QUEENS_PREPARED_SPEECH_START_LEAD_MS = 50 as const;
export const QUEENS_PREPARED_SPEECH_ACTIVATION_TIMEOUT_MS = 30 as const;
export const QUEENS_PREPARED_SPEECH_STAGE_TIMEOUT_MS = 1_000 as const;
export const QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS = 250 as const;
export const QUEENS_PREPARED_SPEECH_START_MARGIN_MS = 5 as const;
export const QUEENS_PREPARED_SPEECH_RELEASE_SAMPLES =
  QUEENS_LIP_TIMELINE_RELEASE_SAMPLES;
export const QUEENS_PROGRESSIVE_SPEECH_LOOKAHEAD_MARGIN_MS = 34 as const;

const PREPARED_SPEECH_TOKEN = Symbol("QueensPreparedSpeech");

export type PreparedSpeechAudioInput =
  Blob | ArrayBuffer | ArrayBufferView | AudioBuffer;

export interface PrepareSpeechOptions {
  /** Required linguistic contract used to derive every mouth articulation. */
  readonly transcript: string;
  readonly language?: QueensSpeechLanguage;
  /** Optional server-produced word timestamps on the canonical 16 kHz clock. */
  readonly wordAlignment?: QueensWordAlignment;
  /** Specify emission for CTC event timestamps; interval preserves measured spans. */
  readonly phoneTiming?: "interval" | "emission";
  readonly label?: string;
  /** Take exclusive ownership of a freshly decoded AudioBuffer. Its PCM must no longer be modified by the caller. */
  readonly takeAudioBufferOwnership?: boolean;
  /** Cancels this finite preparation without exposing a live-stream path. */
  readonly signal?: AbortSignal;
}

export interface PreparedSpeechPlaybackResult {
  readonly completed: boolean;
  readonly lipSync: PreparedSpeechLipSyncResult | null;
}

/** Finite timeline completion metadata; no streaming session is involved. */
export interface PreparedSpeechLipSyncResult {
  readonly type: "timeline-completed";
  readonly stageId: string;
  readonly paddedSamples: number;
  readonly zeroWindows: number;
  readonly reason: "silence" | "cap";
  readonly rendererAcknowledged: true;
}

export interface PreparedSpeechPlayback {
  /** Audio-only stream intended for the demo's optional video recorder. */
  readonly captureStream: MediaStream | null;
  readonly startedAtContextTime: number;
  /** Presentation edge on the cross-frame monotonic media clock. */
  readonly startedAtMediaTimeSeconds: number;
  readonly finished: Promise<PreparedSpeechPlaybackResult>;
}

export interface PlayPreparedSpeechOptions {
  /** Allocate an audio capture track only while recording a video. */
  readonly captureAudio?: boolean;
  /** Receives that track before audio playback can start. */
  readonly onCaptureStream?: (stream: MediaStream) => void;
  /** Keep the playback clock and lip timeline active without audible output. */
  readonly audible?: boolean;
  /**
   * Optional absolute presentation edge on the monotonic media clock.
   * Comparison harnesses use this to arm independent frames against one
   * deadline instead of adding a fresh relative lead in each frame.
   */
  readonly startAtMediaTimeSeconds?: number;
  /** Resume a finite preparation at this sample on its original 16 kHz lip clock. */
  readonly startSample?: number;
  /** Cancels startup; once started, aborting stops this playback session. */
  readonly signal?: AbortSignal;
}

/**
 * One complete TTS fragment received from the application/network.
 *
 * Each item is an autonomous, finite speech segment and should end at a
 * natural phrase boundary with enough source silence for pose lead + visual
 * release. The iterable may remain open while A is playing; the runtime pulls
 * only B and never buffers an unbounded server response.
 */
export interface ProgressiveSpeechSegment {
  readonly audio: PreparedSpeechAudioInput;
  readonly transcript: string;
  readonly language?: QueensSpeechLanguage;
  readonly wordAlignment?: QueensWordAlignment;
  /** Specify emission for CTC event timestamps; interval preserves measured spans. */
  readonly phoneTiming?: "interval" | "emission";
  readonly label?: string;
}

export interface PreparedSpeechLipTimelineMetadata {
  readonly strategy: "phonetic";
  readonly timing: PhoneticLipTimelineTiming;
  readonly source: PhoneticLipTimelineSource;
  readonly alignmentConfidence: number | null;
  readonly approximatedPhones?: readonly string[];
  readonly reason: PhoneticLipTimelineReason;
}

export type ProgressiveSpeechSource = (
  signal: AbortSignal,
) => AsyncIterable<ProgressiveSpeechSegment>;

export interface PlayProgressiveSpeechOptions {
  /** Allocate one shared audio capture track for the whole A/B session. */
  readonly captureAudio?: boolean;
  /** Receives the stable track before the first segment can start. */
  readonly onCaptureStream?: (stream: MediaStream) => void;
  /** Observe the immutable metadata of each decoded segment in source order. */
  readonly onSegmentPrepared?: (
    prepared: PreparedSpeech,
    segmentIndex: number,
  ) => void;
  readonly audible?: boolean;
  readonly signal?: AbortSignal;
}

export interface ProgressiveSpeechPlaybackResult {
  readonly completed: boolean;
  readonly segmentsCompleted: number;
  readonly durationSeconds: number;
}

export interface ProgressiveSpeechPlayback {
  /** One stable audio track spanning every segment, when requested. */
  readonly captureStream: MediaStream | null;
  readonly startedAtContextTime: number;
  readonly finished: Promise<ProgressiveSpeechPlaybackResult>;
}

export class ProgressiveSpeechUnderrunError extends Error {
  constructor() {
    super(
      "The next TTS segment was not ready before its required pose-lookahead deadline",
    );
    this.name = "ProgressiveSpeechUnderrunError";
  }
}

export class ProgressiveSpeechBoundaryError extends Error {
  constructor(requiredSilenceMilliseconds: number) {
    super(
      "Adjacent TTS segments require a natural terminal pause of at least " +
        `${String(requiredSilenceMilliseconds)} ms; merge this boundary upstream`,
    );
    this.name = "ProgressiveSpeechBoundaryError";
  }
}

export class ProgressiveSpeechSourceCloseTimeoutError extends Error {
  readonly timeoutMilliseconds: number;

  constructor(
    timeoutMilliseconds = QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
  ) {
    super(
      "The progressive TTS source did not close within " +
        `${String(timeoutMilliseconds)} ms`,
    );
    this.name = "ProgressiveSpeechSourceCloseTimeoutError";
    this.timeoutMilliseconds = timeoutMilliseconds;
  }
}

export class PreparedSpeechAudioClockInterruptedError extends Error {
  readonly state: AudioContextState;

  constructor(state: AudioContextState) {
    super(`The prepared-speech audio clock entered the ${state} state`);
    this.name = "PreparedSpeechAudioClockInterruptedError";
    this.state = state;
  }
}

interface PreparedSpeechPayload {
  readonly playbackBuffer: AudioBuffer;
  readonly timeline: FiniteLipTimeline;
  readonly relevantSpeechEndSample: SpeechSampleTime;
  readonly visualNeutralSample: SpeechSampleTime;
  readonly mouthGateTransitions: QueensMouthGateTransitions;
  readonly lipTimelineMetadata: Readonly<PreparedSpeechLipTimelineMetadata>;
}

const preparedSpeechPayloads = new WeakMap<
  PreparedSpeech,
  PreparedSpeechPayload
>();

/**
 * Immutable speech asset prepared once for deterministic playback.
 *
 * Raw PCM and a defensive decoded-audio snapshot deliberately stay private.
 * The public metadata is sufficient for orchestration while preventing
 * callers from mutating a cached preparation between replays.
 */
export class PreparedSpeech {
  readonly sampleRateHz = QUEENS_SPEECH_SAMPLE_RATE_HZ;
  readonly sampleCount: number;
  readonly durationSeconds: number;
  readonly relevantSpeechEndSample: SpeechSampleTime;
  readonly visualNeutralSample: SpeechSampleTime;
  readonly mouthGatePauseCount: number;
  readonly lipTimelineMetadata: Readonly<PreparedSpeechLipTimelineMetadata>;
  readonly transcript: string;
  readonly language: QueensSpeechLanguage;
  readonly label: string;

  constructor(
    token: symbol,
    payload: PreparedSpeechPayload,
    options: PrepareSpeechOptions,
  ) {
    if (token !== PREPARED_SPEECH_TOKEN) {
      throw new TypeError("PreparedSpeech instances are created by Queens");
    }
    this.sampleCount = payload.timeline.sourceSampleCount;
    this.durationSeconds = payload.playbackBuffer.duration;
    this.relevantSpeechEndSample = payload.relevantSpeechEndSample;
    this.visualNeutralSample = payload.visualNeutralSample;
    this.mouthGatePauseCount =
      payload.mouthGateTransitions.length / QUEENS_MOUTH_GATE_TRANSITION_STRIDE;
    this.lipTimelineMetadata = payload.lipTimelineMetadata;
    this.transcript = options.transcript;
    this.language = resolveQueensSpeechLanguage(options.language);
    this.label = options.label ?? "speech";
    preparedSpeechPayloads.set(this, payload);
    Object.freeze(this);
  }
}

export interface PreparedSpeechAudioStartPlan {
  readonly contextTimeSeconds: number;
  readonly mediaTimeSeconds: number;
}

interface PreparedSpeechAudioPlayback {
  readonly captureStream: MediaStream | null;
  readonly ended: Promise<void>;
  currentContextTimeSeconds(): number;
  planStart(delayMilliseconds: number): PreparedSpeechAudioStartPlan;
  planStartAtContextTime(
    contextTimeSeconds: number,
  ): PreparedSpeechAudioStartPlan;
  startAt(plan: PreparedSpeechAudioStartPlan, offsetSeconds?: number): void;
  stop(): void;
  dispose(): void;
}

export interface PreparedSpeechAudioCaptureBus {
  readonly stream: MediaStream;
  connect(source: AudioNode): void;
  dispose(): void;
}

export interface PreparedSpeechAudioEnvironment {
  /** Optional in injected test environments; the browser implementation supports it. */
  setAudioPan?(pan: number): void;
  isAudioBuffer(value: unknown): value is AudioBuffer;
  snapshotDecodedAudio(decoded: AudioBuffer): AudioBuffer;
  decodeEncodedAudio(bytes: ArrayBuffer): Promise<AudioBuffer>;
  conditionForLipSync(decoded: AudioBuffer): Promise<Float32Array>;
  createCaptureBus(): PreparedSpeechAudioCaptureBus;
  armPlayback(
    decoded: AudioBuffer,
    captureAudio: boolean,
    audible: boolean,
    captureBus?: PreparedSpeechAudioCaptureBus,
  ): Promise<PreparedSpeechAudioPlayback>;
  close(): Promise<void>;
}

export interface PreparedSpeechLipStageIdentity {
  readonly stageId: string;
  readonly speechGeneration: number;
}

export type PreparedSpeechTimelineCancellationReason =
  "completed" | "stop" | "abort" | "reset" | "destroy";

export interface PreparedSpeechLipSyncRuntime {
  readonly readyPromise: Promise<unknown>;
  stageTimeline(
    timeline: FiniteLipTimeline,
    options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
  ): Promise<PreparedSpeechLipStageIdentity>;
  activateTimeline(
    stage: PreparedSpeechLipStageIdentity,
    anchor: LipTimelinePresentationAnchor,
    options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
  ): Promise<unknown>;
  cancelTimeline(
    stage: PreparedSpeechLipStageIdentity,
    reason: PreparedSpeechTimelineCancellationReason,
    options?: { readonly signal?: AbortSignal; readonly timeoutMs?: number },
  ): Promise<unknown>;
}

export interface PreparedSpeechRuntimeOptions {
  readonly lipSync: PreparedSpeechLipSyncRuntime;
  readonly finiteTimelineTransportReady: () => boolean;
  readonly ensureFiniteTimelineTransport: () => Promise<unknown>;
  readonly setSilence: () => void;
  readonly audioEnvironment?: PreparedSpeechAudioEnvironment;
  readonly startLeadMilliseconds?: number;
  readonly activationTimeoutMilliseconds?: number;
}

type SpeechInterruptionReason = "stop" | "abort" | "destroy";

interface ActiveSpeechStartup {
  readonly controller: AbortController;
  readonly cleanupFinished: Promise<void>;
  readonly completeCleanup: () => void;
  readonly failCleanup: (error: unknown) => void;
  cancellationReason: SpeechInterruptionReason;
  playback: PreparedSpeechAudioPlayback | null;
}

function activeSpeechStartup(controller: AbortController): ActiveSpeechStartup {
  let settled = false;
  let resolveCleanup!: () => void;
  let rejectCleanup!: (error: unknown) => void;
  const cleanupFinished = new Promise<void>((resolve, reject) => {
    resolveCleanup = resolve;
    rejectCleanup = reject;
  });
  // A startup may be superseded by another play request rather than observed by
  // stop/destroy. Keep its cleanup status handled without changing the promise
  // retained by a concurrent lifecycle transition.
  void cleanupFinished.catch(() => undefined);
  return {
    controller,
    cleanupFinished,
    completeCleanup: () => {
      if (settled) return;
      settled = true;
      resolveCleanup();
    },
    failCleanup: (error: unknown) => {
      if (settled) return;
      settled = true;
      rejectCleanup(error);
    },
    cancellationReason: "abort",
    playback: null,
  };
}

interface ActiveSpeechSession {
  readonly playback: PreparedSpeechAudioPlayback;
  readonly stage: PreparedSpeechLipStageIdentity;
  readonly timeline: FiniteLipTimeline;
  detachAbortSignal(): void;
  cancelled: boolean;
  finalizing: boolean;
  finished: Promise<PreparedSpeechPlaybackResult>;
}

interface ProgressiveSpeechSlot {
  readonly playback: PreparedSpeechAudioPlayback;
  readonly stage: PreparedSpeechLipStageIdentity;
  readonly payload: PreparedSpeechPayload;
  readonly startPlan: PreparedSpeechAudioStartPlan;
  accounted: boolean;
  released: boolean;
}

interface ActiveProgressiveSpeechSession {
  readonly controller: AbortController;
  readonly sourceController: AbortController;
  readonly iterator: AsyncIterator<ProgressiveSpeechSegment>;
  readonly slots: Set<ProgressiveSpeechSlot>;
  readonly captureBus: PreparedSpeechAudioCaptureBus | null;
  readonly detachAbortSignal: () => void;
  readonly audible: boolean;
  readonly onSegmentPrepared: PlayProgressiveSpeechOptions["onSegmentPrepared"];
  cancellationReason: SpeechInterruptionReason;
  cancelled: boolean;
  sourceClosed: boolean;
  segmentsCompleted: number;
  segmentsPrepared: number;
  durationSeconds: number;
  finished: Promise<ProgressiveSpeechPlaybackResult>;
}

interface AudioWindow extends Window {
  readonly AudioContext?: typeof AudioContext;
  readonly webkitAudioContext?: typeof AudioContext;
}

function browserAudioContext(): typeof AudioContext {
  const audioWindow = window as AudioWindow;
  const Constructor =
    audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
  if (Constructor === undefined) {
    throw new Error("Web Audio is unavailable");
  }
  return Constructor;
}

function validateDecodedAudio(decoded: AudioBuffer): void {
  if (
    !Number.isFinite(decoded.sampleRate) ||
    decoded.sampleRate <= 0 ||
    !Number.isSafeInteger(decoded.length) ||
    decoded.length <= 0 ||
    !Number.isSafeInteger(decoded.numberOfChannels) ||
    decoded.numberOfChannels <= 0
  ) {
    throw new TypeError("Decoded speech audio is empty or malformed");
  }
}

function assertDecodedAudioSourceSampleLimit(
  decoded: AudioBuffer,
  maximumSourceSamples: number | null,
): void {
  if (maximumSourceSamples === null) return;
  const exceedsDuration =
    decoded.duration >
    maximumSourceSamples / QUEENS_SPEECH_SAMPLE_RATE_HZ;
  const exceedsLength =
    decoded.length * QUEENS_SPEECH_SAMPLE_RATE_HZ >
    maximumSourceSamples * decoded.sampleRate;
  if (exceedsDuration || exceedsLength) {
    throw new RangeError(
      "Each progressive TTS segment is limited to five minutes",
    );
  }
}

/**
 * Detect the audible boundary on the exact PCM that Web Audio will play.
 *
 * Downmixing and resampling must not define the presentation deadline. The
 * endpoint is measured independently on every original playback channel, then
 * mapped once onto the canonical 16 kHz speech clock used by the renderer.
 */
function playbackRelevantEndSample(
  decoded: AudioBuffer,
  canonicalSampleCount: number,
): SpeechSampleTime {
  let playbackEndSample = 0;
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    playbackEndSample = Math.max(
      playbackEndSample,
      estimateLastRelevantSpeechSample(
        decoded.getChannelData(channel),
        decoded.sampleRate,
      ),
    );
  }
  return speechSampleTime(
    Math.min(
      canonicalSampleCount,
      Math.ceil(
        (playbackEndSample * QUEENS_SPEECH_SAMPLE_RATE_HZ) / decoded.sampleRate,
      ),
    ),
  );
}

function performanceTimeOriginMilliseconds(): number {
  const origin = globalThis.performance?.timeOrigin;
  if (Number.isFinite(origin) && Number(origin) >= 0) return Number(origin);
  const elapsed = globalThis.performance?.now?.();
  return Number.isFinite(elapsed) ? Date.now() - Number(elapsed) : 0;
}

function monotonicTimeSeconds(): number {
  const elapsed = globalThis.performance?.now?.();
  const milliseconds = Number.isFinite(elapsed)
    ? performanceTimeOriginMilliseconds() + Number(elapsed)
    : Date.now();
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new RangeError("The monotonic media clock is unavailable");
  }
  return milliseconds / 1_000;
}

interface PreparedSpeechAudioClock {
  readonly baseLatency?: number;
  readonly outputLatency?: number;
  getOutputTimestamp?(): AudioTimestamp;
}

function boundedAudioLatency(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(value, 1)
    : 0;
}

/** Map an AudioContext start edge onto the renderer's monotonic media clock. */
export function playbackMediaTimeSeconds(
  context: PreparedSpeechAudioClock,
  observedContextTime: number,
  observedMediaTimeSeconds: number,
  startedAtContextTime: number,
): number {
  const fallback =
    observedMediaTimeSeconds +
    (startedAtContextTime - observedContextTime) +
    boundedAudioLatency(context.baseLatency) +
    boundedAudioLatency(context.outputLatency);
  try {
    const timestamp = context.getOutputTimestamp?.();
    const contextTime = timestamp?.contextTime;
    const performanceTime = timestamp?.performanceTime;
    if (
      timestamp &&
      typeof contextTime === "number" &&
      typeof performanceTime === "number" &&
      Number.isFinite(contextTime) &&
      Number.isFinite(performanceTime)
    ) {
      const mapped =
        (performanceTimeOriginMilliseconds() + performanceTime) / 1_000 +
        (startedAtContextTime - contextTime);
      const mappedObservedEdge =
        (performanceTimeOriginMilliseconds() + performanceTime) / 1_000 +
        (observedContextTime - contextTime);
      const fallbackObservedEdge =
        observedMediaTimeSeconds +
        boundedAudioLatency(context.baseLatency) +
        boundedAudioLatency(context.outputLatency);
      // A newly resumed Chromium context can temporarily expose the previous
      // zero/stale output timestamp even when it looks numerically finite.
      // Trust the hardware timestamp only when its observation-edge mapping is
      // close to the independently sampled monotonic clock.
      if (
        Math.abs(mappedObservedEdge - fallbackObservedEdge) <= 0.25 &&
        mapped >= observedMediaTimeSeconds - 1 &&
        mapped <= observedMediaTimeSeconds + 60
      ) {
        return mapped;
      }
    }
  } catch {}
  return fallback;
}

class BrowserPreparedSpeechAudioEnvironment implements PreparedSpeechAudioEnvironment {
  private context: AudioContext | null = null;
  private output: QueensAudioOutput | null = null;
  private audioPan = 0;

  setAudioPan(pan: number): void {
    assertQueensAudioPan(pan); this.audioPan = pan;
    this.output?.setAudioPan(pan);
  }

  private getOutput(): QueensAudioOutput {
    if (this.output === null) {
      this.output = new QueensAudioOutput(this.getContext());
      this.output.setAudioPan(this.audioPan);
    }
    return this.output;
  }

  isAudioBuffer(value: unknown): value is AudioBuffer {
    if (typeof AudioBuffer !== "undefined" && value instanceof AudioBuffer) {
      return true;
    }
    return (
      typeof value === "object" &&
      value !== null &&
      "sampleRate" in value &&
      "length" in value &&
      "numberOfChannels" in value &&
      "getChannelData" in value &&
      typeof (value as { readonly getChannelData?: unknown }).getChannelData ===
        "function"
    );
  }

  private getContext(): AudioContext {
    if (this.context === null) {
      const AudioContextConstructor = browserAudioContext();
      this.context = new AudioContextConstructor();
    }
    return this.context;
  }

  snapshotDecodedAudio(decoded: AudioBuffer): AudioBuffer {
    validateDecodedAudio(decoded);
    const snapshot = this.getContext().createBuffer(
      decoded.numberOfChannels,
      decoded.length,
      decoded.sampleRate,
    );
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      snapshot.copyToChannel(decoded.getChannelData(channel), channel);
    }
    return snapshot;
  }

  async decodeEncodedAudio(bytes: ArrayBuffer): Promise<AudioBuffer> {
    if (bytes.byteLength === 0) {
      throw new TypeError("Encoded speech audio is empty");
    }
    const decoded = await this.getContext().decodeAudioData(bytes);
    validateDecodedAudio(decoded);
    return decoded;
  }

  async conditionForLipSync(decoded: AudioBuffer): Promise<Float32Array> {
    validateDecodedAudio(decoded);
    if (decoded.sampleRate === QUEENS_SPEECH_SAMPLE_RATE_HZ && decoded.numberOfChannels === 1) {
      return decoded.getChannelData(0);
    }
    const outputLength = Math.max(
      1,
      Math.ceil(
        (decoded.length * QUEENS_SPEECH_SAMPLE_RATE_HZ) / decoded.sampleRate,
      ),
    );
    const context = new OfflineAudioContext({
      numberOfChannels: 1,
      length: outputLength,
      sampleRate: QUEENS_SPEECH_SAMPLE_RATE_HZ,
    });
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    source.start();
    const conditioned = await context.startRendering();
    // The returned channel owns the OfflineAudioContext render allocation. It
    // remains private and can be borrowed repeatedly without another decode.
    return conditioned.getChannelData(0);
  }

  createCaptureBus(): PreparedSpeechAudioCaptureBus {
    const destination = this.getContext().createMediaStreamDestination();
    let disposed = false;
    return {
      stream: destination.stream,
      connect(source: AudioNode): void {
        if (disposed) {
          throw new Error("Prepared speech capture bus is disposed");
        }
        source.connect(destination);
      },
      dispose(): void {
        if (disposed) return;
        disposed = true;
        try {
          destination.disconnect();
        } catch {}
        for (const track of destination.stream.getTracks()) {
          try {
            track.stop();
          } catch {}
        }
      },
    };
  }

  async armPlayback(
    decoded: AudioBuffer,
    captureAudio: boolean,
    audible: boolean,
    captureBus?: PreparedSpeechAudioCaptureBus,
  ): Promise<PreparedSpeechAudioPlayback> {
    const context = this.getContext();
    if (context.state === "suspended") await context.resume();
    if (context.state === "closed") {
      throw new Error("Prepared speech audio context is closed");
    }

    const source = context.createBufferSource();
    const ownedCaptureBus = captureAudio && captureBus === undefined
      ? this.createCaptureBus()
      : null;
    const activeCaptureBus = captureAudio
      ? captureBus ?? ownedCaptureBus
      : null;
    const silentOutput = audible ? null : context.createGain();
    if (silentOutput !== null) silentOutput.gain.value = 0;
    source.buffer = decoded;

    let settled = false;
    let started = false;
    let disposed = false;
    let disconnectOutput = (): void => undefined;
    let audibleEndMediaTimeSeconds: number | null = null;
    let audibleEndTimer: number | null = null;
    let resolveEnded: (() => void) | undefined;
    let rejectEnded: ((error: unknown) => void) | undefined;
    const ended = new Promise<void>((resolve, reject) => {
      resolveEnded = resolve;
      rejectEnded = reject;
    });
    // A future A/B slot can own this promise before the scheduler starts
    // awaiting it. Keep clock failures observed without changing the promise
    // returned to the session.
    void ended.catch(() => undefined);
    const stateChanged = (): void => {
      if (settled || context.state === "running") return;
      const error = new PreparedSpeechAudioClockInterruptedError(context.state);
      settle(error);
      if (started) {
        try {
          source.stop();
        } catch {}
      }
    };
    const settle = (error?: unknown): void => {
      if (settled) return;
      settled = true;
      if (audibleEndTimer !== null) {
        window.clearTimeout(audibleEndTimer);
        audibleEndTimer = null;
      }
      source.onended = null;
      context.removeEventListener("statechange", stateChanged);
      if (error === undefined) resolveEnded?.();
      else rejectEnded?.(error);
    };
    source.onended = () => {
      const mediaEnd = audibleEndMediaTimeSeconds;
      if (mediaEnd === null) {
        settle();
        return;
      }
      const remainingMilliseconds = Math.max(
        0,
        (mediaEnd - monotonicTimeSeconds()) * 1_000,
      );
      if (remainingMilliseconds <= 1) {
        settle();
        return;
      }
      audibleEndTimer = window.setTimeout(settle, remainingMilliseconds);
    };

    try {
      if (silentOutput === null) {
        disconnectOutput = this.getOutput().connect(source);
      } else {
        source.connect(silentOutput).connect(context.destination);
      }
      activeCaptureBus?.connect(source);
    } catch (error: unknown) {
      source.onended = null;
      disconnectOutput();
      try {
        source.disconnect();
      } catch {}
      ownedCaptureBus?.dispose();
      try {
        silentOutput?.disconnect();
      } catch {}
      settle();
      throw error;
    }
    context.addEventListener("statechange", stateChanged);
    stateChanged();

    return {
      captureStream: activeCaptureBus?.stream ?? null,
      ended,
      currentContextTimeSeconds: () => context.currentTime,
      planStart(delayMilliseconds: number): PreparedSpeechAudioStartPlan {
        if (!Number.isFinite(delayMilliseconds) || delayMilliseconds < 0) {
          throw new RangeError("Speech start lead must be non-negative");
        }
        if (started || disposed || settled) {
          throw new Error("Prepared speech playback is no longer armed");
        }
        const observedContextTime = context.currentTime;
        const observedMediaTimeSeconds = monotonicTimeSeconds();
        const contextTimeSeconds =
          observedContextTime + delayMilliseconds / 1_000;
        return {
          contextTimeSeconds,
          mediaTimeSeconds: playbackMediaTimeSeconds(
            context,
            observedContextTime,
            observedMediaTimeSeconds,
            contextTimeSeconds,
          ),
        };
      },
      planStartAtContextTime(
        contextTimeSeconds: number,
      ): PreparedSpeechAudioStartPlan {
        if (started || disposed || settled) {
          throw new Error("Prepared speech playback is no longer armed");
        }
        if (!Number.isFinite(contextTimeSeconds)) {
          throw new RangeError("Speech context start must be finite");
        }
        const observedContextTime = context.currentTime;
        const observedMediaTimeSeconds = monotonicTimeSeconds();
        return {
          contextTimeSeconds,
          mediaTimeSeconds: playbackMediaTimeSeconds(
            context,
            observedContextTime,
            observedMediaTimeSeconds,
            contextTimeSeconds,
          ),
        };
      },
      startAt(plan: PreparedSpeechAudioStartPlan, offsetSeconds = 0): void {
        if (started || disposed || settled) {
          throw new Error("Prepared speech playback is no longer armed");
        }
        if (context.state !== "running") {
          throw new PreparedSpeechAudioClockInterruptedError(context.state);
        }
        if (
          !Number.isFinite(plan.contextTimeSeconds) ||
          !Number.isFinite(plan.mediaTimeSeconds) ||
          plan.contextTimeSeconds - context.currentTime <
            QUEENS_PREPARED_SPEECH_START_MARGIN_MS / 1_000 ||
          plan.mediaTimeSeconds - monotonicTimeSeconds() <
            QUEENS_PREPARED_SPEECH_START_MARGIN_MS / 1_000
        ) {
          throw new RangeError("Prepared speech start plan has expired");
        }
        source.start(plan.contextTimeSeconds, offsetSeconds);
        audibleEndMediaTimeSeconds = plan.mediaTimeSeconds + decoded.duration - offsetSeconds;
        started = true;
      },
      stop(): void {
        if (!settled && started) {
          try {
            source.stop();
          } catch {}
        }
        settle();
      },
      dispose(): void {
        if (disposed) return;
        disposed = true;
        settle();
        disconnectOutput();
        try {
          source.disconnect();
        } catch {}
        try {
          silentOutput?.disconnect();
        } catch {}
        ownedCaptureBus?.dispose();
      },
    };
  }

  async close(): Promise<void> {
    const context = this.context;
    this.context = null;
    this.output?.dispose(); this.output = null;
    if (context !== null && context.state !== "closed") {
      await context.close();
    }
  }
}

function isBlobLike(value: unknown): value is Blob {
  return (
    typeof value === "object" &&
    value !== null &&
    "arrayBuffer" in value &&
    typeof (value as { readonly arrayBuffer?: unknown }).arrayBuffer ===
      "function" &&
    "size" in value &&
    typeof (value as { readonly size?: unknown }).size === "number"
  );
}

function encodedAudioBytes(
  input: Exclude<PreparedSpeechAudioInput, AudioBuffer>,
): Promise<ArrayBuffer> {
  if (isBlobLike(input)) return input.arrayBuffer();
  if (input instanceof ArrayBuffer) return Promise.resolve(input.slice(0));
  if (ArrayBuffer.isView(input)) {
    const bytes = new Uint8Array(input.byteLength);
    bytes.set(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    return Promise.resolve(bytes.buffer);
  }
  return Promise.reject(
    new TypeError("Speech audio must be a Blob, buffer, view or AudioBuffer"),
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function aggregateCleanupFailure(
  primary: unknown,
  cleanupErrors: readonly unknown[],
  message: string,
): AggregateError {
  return new AggregateError(
    primary instanceof AggregateError
      ? [...primary.errors, ...cleanupErrors]
      : [primary, ...cleanupErrors],
    message,
  );
}

function abortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ??
    new DOMException("Speech request was cancelled", "AbortError")
  );
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

function waitWithSignal<TResult>(
  promise: Promise<TResult>,
  signal: AbortSignal | undefined,
): Promise<TResult> {
  if (signal === undefined) return promise;
  if (signal.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(abortReason(signal));
  }
  return new Promise<TResult>((resolve, reject) => {
    const aborted = (): void => {
      signal.removeEventListener("abort", aborted);
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(
      (result) => {
        signal.removeEventListener("abort", aborted);
        resolve(result);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error);
      },
    );
  });
}

function relayAbortSignal(
  source: AbortSignal | undefined,
  target: AbortController,
): () => void {
  if (source === undefined) return () => undefined;
  const relay = (): void => target.abort(abortReason(source));
  if (source.aborted) relay();
  else source.addEventListener("abort", relay, { once: true });
  return () => source.removeEventListener("abort", relay);
}

function progressiveIterable(
  source: ProgressiveSpeechSource,
  signal: AbortSignal,
): AsyncIterable<ProgressiveSpeechSegment> {
  const value = source(signal);
  if (
    typeof value !== "object" ||
    value === null ||
    typeof value[Symbol.asyncIterator] !== "function"
  ) {
    throw new TypeError(
      "The progressive speech source factory must return an AsyncIterable of TTS segments",
    );
  }
  return value;
}

function assertProgressiveSegment(
  segment: unknown,
): asserts segment is ProgressiveSpeechSegment {
  if (typeof segment !== "object" || segment === null || !("audio" in segment)) {
    throw new TypeError("A progressive TTS segment requires audio");
  }
  const value = segment as Partial<ProgressiveSpeechSegment>;
  assertRequiredSpeechTranscript(
    value.transcript,
    "A progressive TTS transcript",
    value.language,
  );
  if (value.label !== undefined && typeof value.label !== "string") {
    throw new TypeError("A progressive TTS label must be a string");
  }
  if (value.wordAlignment !== undefined && !Array.isArray(value.wordAlignment)) {
    throw new TypeError("A progressive TTS word alignment must be an array");
  }
}

function assertRequiredSpeechTranscript(
  value: unknown,
  label: string,
  language: unknown = "fr",
): asserts value is string {
  const selectedLanguage = resolveQueensSpeechLanguage(language);
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  if (!hasPronounceableSpeechText(value, selectedLanguage)) {
    throw new TypeError(
      `${label} must contain a pronounceable token for ${selectedLanguage}`,
    );
  }
}

/**
 * Deterministic finite-speech owner. Progressive input is limited to complete
 * TTS fragments; microphone and open-ended incremental PCM are not supported.
 */
export class PreparedSpeechRuntime {
  private readonly lipSync: PreparedSpeechLipSyncRuntime;
  private readonly finiteTimelineTransportReady: () => boolean;
  private readonly ensureFiniteTimelineTransport: () => Promise<unknown>;
  private readonly setSilence: () => void;
  private readonly audioEnvironment: PreparedSpeechAudioEnvironment;
  private readonly startLeadMilliseconds: number;
  private readonly activationTimeoutMilliseconds: number;
  private phoneticPreparationSequence = 0;

  private activeSession: ActiveSpeechSession | null = null;
  private activeProgressiveSession: ActiveProgressiveSpeechSession | null =
    null;
  private activePreparation: symbol | null = null;
  private activePreparationController: AbortController | null = null;
  private activeStartup: ActiveSpeechStartup | null = null;
  private transition: Promise<void> = Promise.resolve();
  private destroyPromise: Promise<void> | null = null;
  private destroyRequested = false;
  private destroyed = false;

  constructor(options: PreparedSpeechRuntimeOptions) {
    this.lipSync = options.lipSync;
    this.finiteTimelineTransportReady = options.finiteTimelineTransportReady;
    this.ensureFiniteTimelineTransport = options.ensureFiniteTimelineTransport;
    this.setSilence = options.setSilence;
    this.audioEnvironment =
      options.audioEnvironment ?? new BrowserPreparedSpeechAudioEnvironment();
    this.startLeadMilliseconds =
      options.startLeadMilliseconds ?? QUEENS_PREPARED_SPEECH_START_LEAD_MS;
    this.activationTimeoutMilliseconds =
      options.activationTimeoutMilliseconds ??
      QUEENS_PREPARED_SPEECH_ACTIVATION_TIMEOUT_MS;
    if (
      !Number.isFinite(this.startLeadMilliseconds) ||
      this.startLeadMilliseconds < 0
    ) {
      throw new RangeError("Speech start lead must be non-negative");
    }
    if (
      !Number.isSafeInteger(this.activationTimeoutMilliseconds) ||
      this.activationTimeoutMilliseconds <= 0 ||
      this.activationTimeoutMilliseconds >= this.startLeadMilliseconds
    ) {
      throw new RangeError(
        "Speech activation timeout must be a positive integer below its start lead",
      );
    }
  }

  setAudioPan(pan: number): void {
    this.assertAlive(); assertQueensAudioPan(pan);
    if (this.audioEnvironment.setAudioPan === undefined && pan !== 0) {
      throw new Error('The injected speech audio environment does not support output balance');
    }
    this.audioEnvironment.setAudioPan?.(pan);
  }

  async prepare(
    input: PreparedSpeechAudioInput,
    options: PrepareSpeechOptions,
  ): Promise<PreparedSpeech> {
    assertRequiredSpeechTranscript(
      options?.transcript,
      "Speech transcript",
      options?.language,
    );
    return this.prepareWithSourceSampleLimit(input, options, null);
  }

  private async prepareWithSourceSampleLimit(
    input: PreparedSpeechAudioInput,
    options: PrepareSpeechOptions,
    maximumSourceSamples: number | null,
  ): Promise<PreparedSpeech> {
    this.assertAlive();
    throwIfAborted(options.signal);
    assertRequiredSpeechTranscript(options.transcript, "Speech transcript", options.language);
    if (options.label !== undefined && typeof options.label !== "string") {
      throw new TypeError("Speech label must be a string");
    }
    this.cancelActivePreparation("Speech preparation was superseded");
    const preparation = Symbol("speech-preparation");
    const preparationController = new AbortController();
    const detachCallerSignal = relayAbortSignal(
      options.signal,
      preparationController,
    );
    const preparationSignal = preparationController.signal;
    this.activePreparation = preparation;
    this.activePreparationController = preparationController;

    try {
      throwIfAborted(preparationSignal);
      let decoded: AudioBuffer;
      if (this.audioEnvironment.isAudioBuffer(input)) {
        // Reject an oversized decoded input before taking its defensive copy.
        assertDecodedAudioSourceSampleLimit(input, maximumSourceSamples);
        decoded = options.takeAudioBufferOwnership === true ? input : this.audioEnvironment.snapshotDecodedAudio(input);
      } else {
        const encoded = await waitWithSignal(
          encodedAudioBytes(input),
          preparationSignal,
        );
        this.assertCurrentPreparation(preparation, preparationSignal);
        decoded = await waitWithSignal(
          this.audioEnvironment.decodeEncodedAudio(encoded),
          preparationSignal,
        );
      }
      this.assertCurrentPreparation(preparation, preparationSignal);
      // Encoded inputs can only be bounded after decode. Rechecking decoded
      // AudioBuffers also protects custom audio environments with bad snapshots.
      assertDecodedAudioSourceSampleLimit(decoded, maximumSourceSamples);
      const lipSamples = await waitWithSignal(
        this.audioEnvironment.conditionForLipSync(decoded),
        preparationSignal,
      );
      this.assertCurrentPreparation(preparation, preparationSignal);
      if (!(lipSamples instanceof Float32Array) || lipSamples.length === 0) {
        throw new TypeError(
          "Prepared speech PCM must be a non-empty Float32Array",
        );
      }
      const relevantSpeechEndSample = playbackRelevantEndSample(
        decoded,
        lipSamples.length,
      );
      const visualNeutralSample = speechSampleTime(
        relevantSpeechEndSample === 0
          ? 0
          : Math.min(
              lipSamples.length,
              relevantSpeechEndSample + QUEENS_PREPARED_SPEECH_RELEASE_SAMPLES,
            ),
      );
      const mouthGateTransitions = detectInternalMouthGateTransitions(
        Array.from({ length: decoded.numberOfChannels }, (_, channel) =>
          decoded.getChannelData(channel),
        ),
        decoded.sampleRate,
        relevantSpeechEndSample,
      );
      const compilation = compilePhoneticLipTimeline({
        preparationId: `queens-phonetic-${++this.phoneticPreparationSequence}`,
        transcript: options.transcript,
        language: resolveQueensSpeechLanguage(options.language),
        pcm16k: lipSamples,
        ...(options.phoneTiming === undefined ? {} : {phoneTiming:options.phoneTiming}),
        relevantSpeechEndSample,
        ...(options.wordAlignment === undefined
          ? {}
          : { wordAlignment: options.wordAlignment }),
        signal: preparationSignal,
      });
      const timeline = compilation.timeline;
      const lipTimelineMetadata: Readonly<PreparedSpeechLipTimelineMetadata> = Object.freeze({
        strategy: "phonetic",
        ...compilation.metadata,
      });
      this.assertCurrentPreparation(preparation, preparationSignal);
      if (timeline.sourceSampleCount !== lipSamples.length) {
        throw new Error("Prepared lip timeline does not match its source PCM");
      }

      return new PreparedSpeech(
        PREPARED_SPEECH_TOKEN,
        {
          playbackBuffer: decoded,
          timeline,
          relevantSpeechEndSample,
          visualNeutralSample,
          mouthGateTransitions,
          lipTimelineMetadata,
        },
        options,
      );
    } finally {
      detachCallerSignal();
      if (this.activePreparation === preparation) {
        this.activePreparation = null;
        this.activePreparationController = null;
      }
    }
  }

  play(
    prepared: PreparedSpeech,
    options: PlayPreparedSpeechOptions = {},
  ): Promise<PreparedSpeechPlayback> {
    const payload = preparedSpeechPayloads.get(prepared);
    if (payload === undefined) {
      return Promise.reject(
        new TypeError("A Queens PreparedSpeech instance is required"),
      );
    }
    if (options.signal?.aborted) {
      return Promise.reject(abortReason(options.signal));
    }
    if (
      options.startAtMediaTimeSeconds !== undefined &&
      (!Number.isFinite(options.startAtMediaTimeSeconds) ||
        options.startAtMediaTimeSeconds < 0)
    ) {
      return Promise.reject(
        new RangeError("Speech media start time must be finite and non-negative"),
      );
    }
    const startSample = options.startSample ?? 0;
    const offsetSeconds = startSample / QUEENS_SPEECH_SAMPLE_RATE_HZ;
    if (!Number.isSafeInteger(startSample) || startSample < 0 ||
      (startSample > 0 && (startSample >= prepared.sampleCount || offsetSeconds >= prepared.durationSeconds))) {
      return Promise.reject(new RangeError("Speech start sample is outside the prepared recording"));
    }
    this.cancelActivePreparation("Speech playback superseded preparation");
    this.cancelActiveStartup("Speech playback was superseded", "abort");
    this.interruptProgressiveSession(
      this.activeProgressiveSession,
      "abort",
      "Speech playback was superseded",
    );
    const startupController = new AbortController();
    const detachCallerSignal = relayAbortSignal(
      options.signal,
      startupController,
    );
    const startupSignal = startupController.signal;
    const startup = activeSpeechStartup(startupController);
    this.activeStartup = startup;
    return this.enqueueTransition(async () => {
      let stage: PreparedSpeechLipStageIdentity | null = null;
      let playback: PreparedSpeechAudioPlayback | null = null;
      let timelineControlStarted = false;
      let startupCompleted = false;
      try {
        this.assertAlive();
        await this.stopActiveProgressiveSession("abort");
        await this.stopActiveSession();
        throwIfAborted(startupSignal);
        await waitWithSignal(
          Promise.all([
            this.lipSync.readyPromise,
            this.ensureFiniteTimelineTransport(),
          ]),
          startupSignal,
        );
        this.assertAlive();
        throwIfAborted(startupSignal);
        if (!this.finiteTimelineTransportReady()) {
          throw new Error(
            "Prepared speech requires the direct Queens presentation transport",
          );
        }

        timelineControlStarted = true;
        stage = await this.lipSync.stageTimeline(payload.timeline, {
          signal: startupSignal,
          timeoutMs: QUEENS_PREPARED_SPEECH_STAGE_TIMEOUT_MS,
        });
        throwIfAborted(startupSignal);

        const armPromise = this.audioEnvironment.armPlayback(
          payload.playbackBuffer,
          options.captureAudio === true,
          options.audible !== false,
        );
        try {
          playback = await waitWithSignal(armPromise, startupSignal);
        } catch (error: unknown) {
          void armPromise.then(
            (latePlayback) => {
              latePlayback.stop();
              latePlayback.dispose();
            },
            () => undefined,
          );
          throw error;
        }
        startup.playback = playback;
        throwIfAborted(startupSignal);
        if (playback.captureStream !== null) {
          options.onCaptureStream?.(playback.captureStream);
        }

        const requestedMediaStart = options.startAtMediaTimeSeconds;
        let startPlan: PreparedSpeechAudioStartPlan;
        if (requestedMediaStart === undefined) {
          startPlan = playback.planStart(this.startLeadMilliseconds);
        } else {
          // Map the AudioContext's current edge once, then invert that snapshot
          // onto the caller's exact cross-frame deadline. Keeping the requested
          // media edge verbatim prevents a second output-timestamp sample from
          // introducing drift while still compensating device output latency.
          const observedContextTime = playback.currentContextTimeSeconds();
          const observedMediaPlan = playback.planStartAtContextTime(
            observedContextTime,
          );
          startPlan = {
            contextTimeSeconds:
              observedContextTime +
              (requestedMediaStart - observedMediaPlan.mediaTimeSeconds),
            mediaTimeSeconds: requestedMediaStart,
          };
        }
        const activation = this.lipSync.activateTimeline(
          stage,
          {
            mediaTimeSeconds: startPlan.mediaTimeSeconds,
            startSample: speechSampleTime(0),
            ...(startSample === 0 ? {} : { offsetSamples: speechSampleTime(startSample) }),
            releaseStartSample: payload.relevantSpeechEndSample,
            ...(payload.mouthGateTransitions.length === 0
              ? {}
              : { mouthGateTransitions: payload.mouthGateTransitions }),
            neutralAtSample: payload.visualNeutralSample,
          },
          {
            signal: startupSignal,
            timeoutMs: this.activationTimeoutMilliseconds,
          },
        );
        // The renderer must acknowledge the same future edge before Web Audio
        // is allowed to own it. If the main thread resumes after that edge,
        // startAt rejects instead of playing audio without a lip timeline.
        await activation;
        throwIfAborted(startupSignal);
        playback.startAt(startPlan, offsetSeconds);
        throwIfAborted(startupSignal);

        let session!: ActiveSpeechSession;
        const abortPlayback = (): void => {
          if (this.activeSession === session && !session.finalizing) {
            void this.requestStop(
              "abort",
              "Speech playback was cancelled",
            ).catch(() => undefined);
          }
        };
        startupSignal.addEventListener("abort", abortPlayback, { once: true });
        session = {
          playback,
          stage,
          timeline: payload.timeline,
          detachAbortSignal: () => {
            startupSignal.removeEventListener("abort", abortPlayback);
            detachCallerSignal();
          },
          cancelled: false,
          finalizing: false,
          finished: Promise.resolve({ completed: false, lipSync: null }),
        };
        this.activeSession = session;
        startup.playback = null;
        if (this.activeStartup === startup) {
          this.activeStartup = null;
        }
        session.finished = this.finishSession(session);
        startupCompleted = true;
        return {
          captureStream: playback.captureStream,
          startedAtContextTime: startPlan.contextTimeSeconds,
          startedAtMediaTimeSeconds: startPlan.mediaTimeSeconds,
          finished: session.finished,
        };
      } catch (error: unknown) {
        startup.playback = null;
        playback?.stop();
        playback?.dispose();
        const cleanupErrors: unknown[] = [];
        if (stage !== null && this.finiteTimelineTransportReady()) {
          try {
            await this.lipSync.cancelTimeline(
              stage,
              startup.cancellationReason,
              {
                timeoutMs: QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
              },
            );
          } catch (cleanupError: unknown) {
            cleanupErrors.push(cleanupError);
          }
        }
        if (
          timelineControlStarted &&
          startup.cancellationReason !== "destroy" &&
          !this.finiteTimelineTransportReady()
        ) {
          this.recoverFiniteTimelineTransport();
        }
        this.setSilence();
        if (cleanupErrors.length > 0) {
          const failure = aggregateCleanupFailure(
            error,
            cleanupErrors,
            "Prepared speech startup cleanup was incomplete",
          );
          startup.failCleanup(failure);
          throw failure;
        }
        throw error;
      } finally {
        startup.completeCleanup();
        if (!startupCompleted) detachCallerSignal();
        if (this.activeStartup === startup) {
          this.activeStartup = null;
        }
      }
    });
  }

  /**
   * Play an unknown-length server/TTS response with exactly two bounded slots.
   *
   * A starts as soon as its complete natural phrase is prepared. While A is
   * audible, the iterator is pulled once for B; B is prepared, transferred,
   * activated and scheduled on A's exact Web Audio end edge whenever it is
   * ready in time. If generation is slower than playback, B waits at a silent
   * boundary and receives a fresh future anchor instead of failing or being
   * accelerated. C is not pulled until A has been retired, which bounds
   * decoded audio and lip timelines to two residents regardless of the total
   * conversation length.
   */
  playProgressive(
    source: ProgressiveSpeechSource,
    options: PlayProgressiveSpeechOptions = {},
  ): Promise<ProgressiveSpeechPlayback> {
    if (options.signal?.aborted) {
      return Promise.reject(abortReason(options.signal));
    }
    if (typeof source !== "function") {
      return Promise.reject(
        new TypeError(
          "Progressive speech requires an AbortSignal-aware source factory",
        ),
      );
    }
    this.cancelActivePreparation(
      "Progressive speech superseded preparation",
    );
    this.cancelActiveStartup("Progressive speech was superseded", "abort");
    const finiteSession = this.activeSession;
    if (finiteSession !== null && !finiteSession.finalizing) {
      this.interruptSession(finiteSession);
    }
    this.interruptProgressiveSession(
      this.activeProgressiveSession,
      "abort",
      "Progressive speech was superseded",
    );

    const startupController = new AbortController();
    const detachCallerSignal = relayAbortSignal(
      options.signal,
      startupController,
    );
    const startupSignal = startupController.signal;
    const sourceController = new AbortController();
    const detachSourceSignal = relayAbortSignal(
      startupSignal,
      sourceController,
    );
    const sourceSignal = sourceController.signal;
    const startup = activeSpeechStartup(startupController);
    this.activeStartup = startup;

    return this.enqueueTransition(async () => {
      let iterator: AsyncIterator<ProgressiveSpeechSegment> | null = null;
      let firstSlot: ProgressiveSpeechSlot | null = null;
      let captureBus: PreparedSpeechAudioCaptureBus | null = null;
      let startupCompleted = false;
      try {
        this.assertAlive();
        await this.stopActiveSession();
        await this.stopActiveProgressiveSession("abort");
        throwIfAborted(startupSignal);

        iterator = progressiveIterable(source, sourceSignal)[Symbol.asyncIterator]();
        const first = await waitWithSignal(
          Promise.resolve().then(() => iterator!.next()),
          startupSignal,
        );
        if (first.done === true) {
          throw new TypeError("Progressive speech source is empty");
        }
        assertProgressiveSegment(first.value);
        const prepared = await this.prepareWithSourceSampleLimit(
          first.value.audio,
          {
            transcript: first.value.transcript,
            ...(first.value.phoneTiming === undefined ? {} : {phoneTiming:first.value.phoneTiming}),
            language: resolveQueensSpeechLanguage(first.value.language),
            ...(first.value.label === undefined
              ? {}
              : { label: first.value.label }),
            ...(first.value.wordAlignment === undefined
              ? {}
              : { wordAlignment: first.value.wordAlignment }),
            signal: startupSignal,
          },
          QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES,
        );
        const payload = this.progressivePayload(prepared);
        options.onSegmentPrepared?.(prepared, 0);

        await waitWithSignal(
          Promise.all([
            this.lipSync.readyPromise,
            this.ensureFiniteTimelineTransport(),
          ]),
          startupSignal,
        );
        if (!this.finiteTimelineTransportReady()) {
          throw new Error(
            "Progressive speech requires the direct Queens presentation transport",
          );
        }
        captureBus = options.captureAudio === true
          ? this.audioEnvironment.createCaptureBus()
          : null;
        if (captureBus !== null) {
          options.onCaptureStream?.(captureBus.stream);
        }
        firstSlot = await this.stageAndStartProgressiveSlot(
          payload,
          null,
          options.audible !== false,
          captureBus,
          startupSignal,
          () => startup.cancellationReason,
        );

        throwIfAborted(startupSignal);
        let session!: ActiveProgressiveSpeechSession;
        const abortPlayback = (): void => {
          if (this.activeProgressiveSession === session) {
            this.interruptProgressiveSession(
              session,
              "abort",
              "Progressive speech was cancelled",
            );
          }
        };
        startupSignal.addEventListener("abort", abortPlayback, { once: true });
        session = {
          controller: startupController,
          sourceController,
          iterator,
          slots: new Set([firstSlot]),
          captureBus,
          detachAbortSignal: () => {
            startupSignal.removeEventListener("abort", abortPlayback);
            detachSourceSignal();
            detachCallerSignal();
          },
          audible: options.audible !== false,
          onSegmentPrepared: options.onSegmentPrepared,
          cancellationReason: "abort",
          cancelled: false,
          sourceClosed: false,
          segmentsCompleted: 0,
          segmentsPrepared: 1,
          durationSeconds: 0,
          finished: Promise.resolve({
            completed: false,
            segmentsCompleted: 0,
            durationSeconds: 0,
          }),
        };
        this.activeProgressiveSession = session;
        startup.playback = null;
        if (this.activeStartup === startup) this.activeStartup = null;
        session.finished = this.finishProgressiveSession(session, firstSlot);
        // Stop/abort may settle the background task before the caller has had
        // a chance to attach to `finished`; keep that race observed while
        // preserving the original promise and rejection for the caller.
        void session.finished.catch(() => undefined);
        startupCompleted = true;
        return {
          captureStream: captureBus?.stream ?? null,
          startedAtContextTime: firstSlot.startPlan.contextTimeSeconds,
          finished: session.finished,
        };
      } catch (error: unknown) {
        if (!sourceSignal.aborted) sourceController.abort(error);
        if (!startupSignal.aborted) startupController.abort(error);
        const cleanupErrors: unknown[] = [];
        if (firstSlot !== null) {
          firstSlot.playback.stop();
          try {
            await this.releaseProgressiveSlot(
              firstSlot,
              startup.cancellationReason,
            );
          } catch (cleanupError: unknown) {
            cleanupErrors.push(cleanupError);
          }
        }
        if (iterator !== null) {
          try {
            await this.closeProgressiveSource(iterator);
          } catch (cleanupError: unknown) {
            cleanupErrors.push(cleanupError);
          }
        }
        try {
          captureBus?.dispose();
        } catch (cleanupError: unknown) {
          cleanupErrors.push(cleanupError);
        }
        this.setSilence();
        if (cleanupErrors.length > 0) {
          const failure = aggregateCleanupFailure(
            error,
            cleanupErrors,
            "Progressive speech startup cleanup was incomplete",
          );
          startup.failCleanup(failure);
          throw failure;
        }
        throw error;
      } finally {
        startup.completeCleanup();
        if (!startupCompleted) {
          detachSourceSignal();
          detachCallerSignal();
        }
        if (this.activeStartup === startup) this.activeStartup = null;
      }
    });
  }

  stop(): Promise<void> {
    return this.requestStop("stop", "Speech was stopped");
  }

  destroy(): Promise<void> {
    if (this.destroyPromise !== null) return this.destroyPromise;
    this.destroyRequested = true;
    this.cancelActivePreparation("Speech runtime was disposed");
    const startupCleanup = this.activeStartup?.cleanupFinished ?? null;
    this.cancelActiveStartup("Speech runtime was disposed", "destroy");
    const session = this.activeSession;
    if (session !== null && !session.finalizing) this.interruptSession(session);
    this.interruptProgressiveSession(
      this.activeProgressiveSession,
      "destroy",
      "Speech runtime was disposed",
    );
    this.destroyPromise = this.enqueueTransition(async () => {
      if (this.destroyed) return;
      const errors: unknown[] = [];
      if (startupCleanup !== null) {
        try {
          await startupCleanup;
        } catch (error: unknown) {
          errors.push(error);
        }
      }
      try {
        await this.stopActiveSession("destroy");
      } catch (error: unknown) {
        errors.push(error);
      }
      try {
        await this.stopActiveProgressiveSession("destroy");
      } catch (error: unknown) {
        errors.push(error);
      }
      this.destroyed = true;
      try {
        await this.audioEnvironment.close();
      } catch (error: unknown) {
        errors.push(error);
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, "Prepared speech disposal failed");
      }
    });
    return this.destroyPromise;
  }

  private async finishSession(
    session: ActiveSpeechSession,
  ): Promise<PreparedSpeechPlaybackResult> {
    try {
      await session.playback.ended;
    } catch (error: unknown) {
      if (session.cancelled || this.activeSession !== session) {
        return { completed: false, lipSync: null };
      }
      session.finalizing = true;
      session.detachAbortSignal();
      session.playback.stop();
      session.playback.dispose();
      this.setSilence();
      let cleanupError: unknown = null;
      try {
        await this.lipSync.cancelTimeline(session.stage, "abort", {
          timeoutMs: QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
        });
      } catch (cancelError: unknown) {
        cleanupError = cancelError;
        if (!this.finiteTimelineTransportReady()) {
          this.recoverFiniteTimelineTransport();
        }
      } finally {
        if (this.activeSession === session) this.activeSession = null;
      }
      if (cleanupError !== null) {
        throw new AggregateError(
          [error, cleanupError],
          "Prepared speech clock-failure cleanup was incomplete",
        );
      }
      throw error;
    }
    if (this.activeSession !== session || session.cancelled) {
      return { completed: false, lipSync: null };
    }
    session.finalizing = true;
    session.detachAbortSignal();
    // The renderer ACK remains authoritative for `finished`, but an ended
    // source must not retain its MediaStream track or graph for that wait.
    session.playback.dispose();
    this.setSilence();
    try {
      await this.lipSync.cancelTimeline(session.stage, "completed", {
        timeoutMs: QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
      });
    } catch (error: unknown) {
      if (!this.finiteTimelineTransportReady()) {
        this.recoverFiniteTimelineTransport();
      }
      throw error;
    } finally {
      if (this.activeSession === session) this.activeSession = null;
    }
    return {
      completed: true,
      lipSync: this.completedLipSyncResult(session),
    };
  }

  private progressivePayload(prepared: PreparedSpeech): PreparedSpeechPayload {
    const payload = preparedSpeechPayloads.get(prepared);
    if (payload === undefined) {
      throw new TypeError("A Queens PreparedSpeech instance is required");
    }
    if (
      payload.timeline.sourceSampleCount >
        QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES ||
      payload.playbackBuffer.duration >
        QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES /
          QUEENS_SPEECH_SAMPLE_RATE_HZ
    ) {
      throw new RangeError(
        "Each progressive TTS segment is limited to five minutes",
      );
    }
    if (payload.timeline.endReason === "continuation") {
      throw new Error(
        "Network TTS segments must be autonomous finite timelines",
      );
    }
    return payload;
  }

  private async stageAndStartProgressiveSlot(
    payload: PreparedSpeechPayload,
    exactContextTimeSeconds: number | null,
    audible: boolean,
    captureBus: PreparedSpeechAudioCaptureBus | null,
    signal: AbortSignal,
    cancellationReason: () => PreparedSpeechTimelineCancellationReason,
  ): Promise<ProgressiveSpeechSlot> {
    let stage: PreparedSpeechLipStageIdentity | null = null;
    let playback: PreparedSpeechAudioPlayback | null = null;
    try {
      throwIfAborted(signal);
      stage = await this.lipSync.stageTimeline(payload.timeline, {
        signal,
        timeoutMs: QUEENS_PREPARED_SPEECH_STAGE_TIMEOUT_MS,
      });
      throwIfAborted(signal);

      const armPromise = this.audioEnvironment.armPlayback(
        payload.playbackBuffer,
        captureBus !== null,
        audible,
        captureBus ?? undefined,
      );
      try {
        playback = await waitWithSignal(armPromise, signal);
      } catch (error: unknown) {
        void armPromise.then(
          (latePlayback) => {
            latePlayback.stop();
            latePlayback.dispose();
          },
          () => undefined,
        );
        throw error;
      }
      throwIfAborted(signal);
      const startPlan = exactContextTimeSeconds === null
        ? playback.planStart(this.startLeadMilliseconds)
        : playback.planStartAtContextTime(
            Math.max(
              exactContextTimeSeconds,
              this.earliestSafeProgressiveStartContextTime(
                playback,
                payload.timeline,
              ),
            ),
          );
      if (exactContextTimeSeconds !== null) {
        this.assertProgressiveLookaheadBudget(
          playback,
          payload.timeline,
          startPlan,
          this.activationTimeoutMilliseconds,
        );
      }
      await this.lipSync.activateTimeline(
        stage,
        {
          mediaTimeSeconds: startPlan.mediaTimeSeconds,
          startSample: speechSampleTime(0),
          releaseStartSample: payload.relevantSpeechEndSample,
          ...(payload.mouthGateTransitions.length === 0
            ? {}
            : { mouthGateTransitions: payload.mouthGateTransitions }),
          neutralAtSample: payload.visualNeutralSample,
        },
        { signal, timeoutMs: this.activationTimeoutMilliseconds },
      );
      throwIfAborted(signal);
      if (exactContextTimeSeconds !== null) {
        this.assertProgressiveLookaheadBudget(
          playback,
          payload.timeline,
          startPlan,
          0,
        );
      }
      playback.startAt(startPlan);
      throwIfAborted(signal);
      return {
        playback,
        stage,
        payload,
        startPlan,
        accounted: false,
        released: false,
      };
    } catch (error: unknown) {
      playback?.stop();
      playback?.dispose();
      let cleanupError: unknown = null;
      if (stage !== null && this.finiteTimelineTransportReady()) {
        try {
          await this.lipSync.cancelTimeline(stage, cancellationReason(), {
            timeoutMs: QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
          });
        } catch (cancelError: unknown) {
          cleanupError = cancelError;
        }
      }
      if (cleanupError !== null) {
        throw aggregateCleanupFailure(
          error,
          [cleanupError],
          "Progressive speech stage cleanup was incomplete",
        );
      }
      throw error;
    }
  }

  private async finishProgressiveSession(
    session: ActiveProgressiveSpeechSession,
    firstSlot: ProgressiveSpeechSlot,
  ): Promise<ProgressiveSpeechPlaybackResult> {
    let current = firstSlot;
    let failure: unknown = null;
    let completed = false;
    try {
      while (true) {
        throwIfAborted(session.controller.signal);
        let acceptCurrentCompletion = true;
        const currentEnded = current.playback.ended.then(() => {
          if (
            acceptCurrentCompletion &&
            !session.cancelled &&
            !session.controller.signal.aborted
          ) {
            this.accountProgressiveSlot(session, current);
          }
        });
        const nextController = new AbortController();
        const detachSessionSignal = relayAbortSignal(
          session.controller.signal,
          nextController,
        );
        const nextSlotPromise = this.prepareNextProgressiveSlot(
          session,
          current,
          nextController.signal,
        );
        const nextSlotResult = nextSlotPromise.then(
          (slot) => ({ kind: "ready" as const, slot }),
          (error: unknown) => ({ kind: "failed" as const, error }),
        );
        try {
          const outcome = await Promise.race([
            nextSlotResult,
            currentEnded.then(() => ({ kind: "ended" as const })),
          ]);

          if (outcome.kind === "failed") {
            // A server/decode/model error discovered while looking ahead must
            // never truncate the phrase already audible in A.
            this.abortProgressiveSource(session, outcome.error);
            await currentEnded;
            if (isAbortError(outcome.error)) {
              throwIfAborted(session.controller.signal);
            }
            throw outcome.error;
          }

          // A slow server is allowed to leave a natural silent gap. The
          // look-ahead remains abortable, and stageAndStartProgressiveSlot
          // moves the next anchor into the future far enough for pose pre-roll.
          const nextOutcome = outcome.kind === "ended"
            ? await nextSlotResult
            : outcome;
          if (nextOutcome.kind === "failed") {
            if (isAbortError(nextOutcome.error)) {
              throwIfAborted(session.controller.signal);
            }
            throw nextOutcome.error;
          }
          const next = nextOutcome.slot;
          if (next === null) {
            await currentEnded;
            throwIfAborted(session.controller.signal);
            await this.releaseProgressiveSlot(current, "completed");
            session.slots.delete(current);
            completed = true;
            break;
          }

          session.slots.add(next);
          if (session.slots.size > 2) {
            throw new Error("Progressive speech exceeded its two-slot bound");
          }
          await currentEnded;
          throwIfAborted(session.controller.signal);
          await this.releaseProgressiveSlot(current, "completed");
          session.slots.delete(current);
          current = next;
        } catch (error: unknown) {
          acceptCurrentCompletion = false;
          if (!nextController.signal.aborted) nextController.abort(error);
          const abandoned = await nextSlotResult;
          let propagatedError = error;
          if (
            abandoned.kind === "failed" &&
            abandoned.error !== error &&
            !isAbortError(abandoned.error)
          ) {
            propagatedError = isAbortError(error)
              ? abandoned.error
              : aggregateCleanupFailure(
                  error,
                  [abandoned.error],
                  "Progressive speech look-ahead failed during cleanup",
                );
          }
          if (
            abandoned.kind === "ready" &&
            abandoned.slot !== null &&
            !session.slots.has(abandoned.slot)
          ) {
            abandoned.slot.playback.stop();
            try {
              await this.releaseProgressiveSlot(
                abandoned.slot,
                session.cancellationReason,
              );
            } catch (cleanupError: unknown) {
              throw new AggregateError(
                [propagatedError, cleanupError],
                "Progressive speech look-ahead cleanup failed",
              );
            }
          }
          throw propagatedError;
        } finally {
          detachSessionSignal();
        }
      }
    } catch (error: unknown) {
      failure = error;
      this.abortProgressiveSource(session, error);
    }

    const cleanupErrors: unknown[] = [];
    for (const slot of session.slots) {
      try {
        slot.playback.stop();
        await this.releaseProgressiveSlot(slot, session.cancellationReason);
      } catch (error: unknown) {
        cleanupErrors.push(error);
      }
    }
    session.slots.clear();
    if (!session.sourceClosed) {
      session.sourceClosed = true;
      try {
        await this.closeProgressiveSource(session.iterator);
      } catch (error: unknown) {
        cleanupErrors.push(error);
      }
    }
    try {
      session.captureBus?.dispose();
    } catch (error: unknown) {
      cleanupErrors.push(error);
    }
    session.detachAbortSignal();
    this.setSilence();
    if (this.activeProgressiveSession === session) {
      this.activeProgressiveSession = null;
    }
    const reportFailure =
      failure !== null && (!session.cancelled || !isAbortError(failure));
    if (cleanupErrors.length > 0) {
      const errors = reportFailure
        ? [failure, ...cleanupErrors]
        : cleanupErrors;
      throw new AggregateError(
        errors,
        "Progressive speech cleanup was incomplete",
      );
    }
    if (reportFailure) {
      throw failure;
    }
    return {
      completed,
      segmentsCompleted: session.segmentsCompleted,
      durationSeconds: session.durationSeconds,
    };
  }

  private async prepareNextProgressiveSlot(
    session: ActiveProgressiveSpeechSession,
    current: ProgressiveSpeechSlot,
    signal: AbortSignal,
  ): Promise<ProgressiveSpeechSlot | null> {
    const item = await waitWithSignal(
      Promise.resolve().then(() => session.iterator.next()),
      signal,
    );
    if (item.done === true) {
      session.sourceClosed = true;
      return null;
    }
    assertProgressiveSegment(item.value);
    this.assertNaturalProgressiveBoundary(current.payload);
    const prepared = await this.prepareWithSourceSampleLimit(
      item.value.audio,
      {
        transcript: item.value.transcript,
        ...(item.value.phoneTiming === undefined ? {} : {phoneTiming:item.value.phoneTiming}),
        language: resolveQueensSpeechLanguage(item.value.language),
        ...(item.value.label === undefined ? {} : { label: item.value.label }),
        ...(item.value.wordAlignment === undefined
          ? {}
          : { wordAlignment: item.value.wordAlignment }),
        signal,
      },
      QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES,
    );
    const payload = this.progressivePayload(prepared);
    session.onSegmentPrepared?.(prepared, session.segmentsPrepared);
    session.segmentsPrepared += 1;
    const contextTimeSeconds =
      current.startPlan.contextTimeSeconds +
      current.payload.playbackBuffer.duration;
    return this.stageAndStartProgressiveSlot(
      payload,
      contextTimeSeconds,
      session.audible,
      session.captureBus,
      signal,
      () => session.cancellationReason,
    );
  }

  private assertNaturalProgressiveBoundary(
    current: PreparedSpeechPayload,
  ): void {
    const requiredSilenceSamples = Math.max(
      0,
      queensTimelinePoseLeadSamples(current.timeline) -
        QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE,
    ) + QUEENS_PREPARED_SPEECH_RELEASE_SAMPLES;
    const durationSamples = Math.round(
      current.playbackBuffer.duration * QUEENS_SPEECH_SAMPLE_RATE_HZ,
    );
    if (
      durationSamples - current.relevantSpeechEndSample <
      requiredSilenceSamples
    ) {
      throw new ProgressiveSpeechBoundaryError(
        Math.ceil(
          requiredSilenceSamples * 1_000 / QUEENS_SPEECH_SAMPLE_RATE_HZ,
        ),
      );
    }
  }

  private assertProgressiveLookaheadBudget(
    playback: PreparedSpeechAudioPlayback,
    timeline: FiniteLipTimeline,
    startPlan: PreparedSpeechAudioStartPlan,
    pendingWorkMilliseconds: number,
  ): void {
    const poseLookaheadMilliseconds = Math.max(
      0,
      queensTimelinePoseLeadSamples(timeline) -
        timeline.firstCenterSample,
    ) * 1_000 / QUEENS_SPEECH_SAMPLE_RATE_HZ;
    const availableMilliseconds =
      (startPlan.contextTimeSeconds - playback.currentContextTimeSeconds()) *
      1_000;
    if (
      availableMilliseconds <
      poseLookaheadMilliseconds +
        QUEENS_PROGRESSIVE_SPEECH_LOOKAHEAD_MARGIN_MS +
        pendingWorkMilliseconds
    ) {
      throw new ProgressiveSpeechUnderrunError();
    }
  }

  private earliestSafeProgressiveStartContextTime(
    playback: PreparedSpeechAudioPlayback,
    timeline: FiniteLipTimeline,
  ): number {
    const poseLookaheadMilliseconds = Math.max(
      0,
      queensTimelinePoseLeadSamples(timeline) -
        timeline.firstCenterSample,
    ) * 1_000 / QUEENS_SPEECH_SAMPLE_RATE_HZ;
    const schedulingLeadMilliseconds = Math.max(
      this.startLeadMilliseconds,
      poseLookaheadMilliseconds +
        QUEENS_PROGRESSIVE_SPEECH_LOOKAHEAD_MARGIN_MS +
        this.activationTimeoutMilliseconds +
        QUEENS_PREPARED_SPEECH_START_MARGIN_MS,
    );
    return playback.currentContextTimeSeconds() +
      schedulingLeadMilliseconds / 1_000;
  }

  private async releaseProgressiveSlot(
    slot: ProgressiveSpeechSlot,
    reason: PreparedSpeechTimelineCancellationReason,
  ): Promise<void> {
    if (slot.released) return;
    slot.released = true;
    slot.playback.dispose();
    try {
      await this.lipSync.cancelTimeline(slot.stage, reason, {
        timeoutMs: QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
      });
    } catch (error: unknown) {
      if (reason !== "destroy" && !this.finiteTimelineTransportReady()) {
        this.recoverFiniteTimelineTransport();
      }
      throw error;
    }
  }

  private accountProgressiveSlot(
    session: ActiveProgressiveSpeechSession,
    slot: ProgressiveSpeechSlot,
  ): void {
    if (slot.accounted) return;
    slot.accounted = true;
    session.segmentsCompleted += 1;
    session.durationSeconds += slot.payload.playbackBuffer.duration;
  }

  private interruptProgressiveSession(
    session: ActiveProgressiveSpeechSession | null,
    reason: SpeechInterruptionReason,
    message: string,
  ): void {
    if (session === null || session.cancelled) return;
    session.cancelled = true;
    session.cancellationReason = reason;
    session.controller.abort(new DOMException(message, "AbortError"));
    for (const slot of session.slots) slot.playback.stop();
    this.setSilence();
  }

  private abortProgressiveSource(
    session: ActiveProgressiveSpeechSession,
    reason: unknown,
  ): void {
    if (!session.sourceController.signal.aborted) {
      session.sourceController.abort(reason);
    }
  }

  private async stopActiveProgressiveSession(
    reason: SpeechInterruptionReason,
  ): Promise<void> {
    const session = this.activeProgressiveSession;
    if (session === null) return;
    this.interruptProgressiveSession(
      session,
      reason,
      "Progressive speech was stopped",
    );
    await session.finished.catch((error: unknown) => {
      if (!isAbortError(error)) throw error;
    });
  }

  private closeProgressiveSource(
    iterator: AsyncIterator<ProgressiveSpeechSegment>,
  ): Promise<void> {
    if (typeof iterator.return !== "function") return Promise.resolve();
    const close = Promise.resolve().then(() => iterator.return!());
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        if (error === undefined) resolve();
        else reject(error);
      };
      const timer = globalThis.setTimeout(
        () => finish(new ProgressiveSpeechSourceCloseTimeoutError()),
        QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
      );
      void close.then(
        () => finish(),
        (error: unknown) => finish(error),
      );
    });
  }

  private async stopActiveSession(
    reason: "stop" | "abort" | "destroy" = "stop",
  ): Promise<void> {
    const session = this.activeSession;
    if (session === null) return;
    if (session.finalizing) {
      await session.finished.catch(() => undefined);
      return;
    }
    this.activeSession = null;
    this.interruptSession(session);
    session.detachAbortSignal();
    session.playback.dispose();
    let cancelError: unknown = null;
    try {
      await this.lipSync.cancelTimeline(session.stage, reason, {
        timeoutMs: QUEENS_PREPARED_SPEECH_CANCEL_TIMEOUT_MS,
      });
    } catch (error: unknown) {
      cancelError = error;
    }
    if (
      cancelError !== null &&
      reason !== "destroy" &&
      !this.finiteTimelineTransportReady()
    ) {
      this.recoverFiniteTimelineTransport();
    }
    if (cancelError !== null) {
      void session.finished.catch(() => undefined);
      throw cancelError;
    }
    await session.finished.catch(() => undefined);
  }

  private interruptSession(session: ActiveSpeechSession): void {
    if (session.cancelled) return;
    session.cancelled = true;
    session.playback.stop();
    this.setSilence();
  }

  private requestStop(
    reason: "stop" | "abort",
    message: string,
  ): Promise<void> {
    this.cancelActivePreparation(message);
    const startupCleanup = this.activeStartup?.cleanupFinished ?? null;
    this.cancelActiveStartup(message, reason);
    const session = this.activeSession;
    if (session !== null && !session.finalizing) this.interruptSession(session);
    this.interruptProgressiveSession(
      this.activeProgressiveSession,
      reason,
      message,
    );
    return this.enqueueTransition(async () => {
      const results = await Promise.allSettled([
        ...(startupCleanup === null ? [] : [startupCleanup]),
        this.stopActiveSession(reason),
        this.stopActiveProgressiveSession(reason),
      ]);
      const errors = results
        .filter(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        )
        .map((result) => result.reason)
        .filter((error) => !isAbortError(error));
      if (errors.length > 0) {
        throw new AggregateError(errors, "Speech stop was incomplete");
      }
    });
  }

  private completedLipSyncResult(
    session: ActiveSpeechSession,
  ): PreparedSpeechLipSyncResult {
    if (session.timeline.endReason === "continuation") {
      throw new Error("A standalone prepared speech cannot end in continuation");
    }
    return {
      type: "timeline-completed",
      stageId: session.stage.stageId,
      paddedSamples: session.timeline.paddedSamples,
      zeroWindows: session.timeline.zeroWindows,
      reason: session.timeline.endReason,
      rendererAcknowledged: true,
    };
  }

  private cancelActivePreparation(message: string): void {
    const controller = this.activePreparationController;
    this.activePreparation = null;
    this.activePreparationController = null;
    controller?.abort(new DOMException(message, "AbortError"));
  }

  private cancelActiveStartup(
    message: string,
    reason: SpeechInterruptionReason,
  ): void {
    const startup = this.activeStartup;
    this.activeStartup = null;
    if (startup === null) return;
    startup.cancellationReason = reason;
    startup.playback?.stop();
    startup.controller.abort(new DOMException(message, "AbortError"));
  }

  private recoverFiniteTimelineTransport(): void {
    void this.ensureFiniteTimelineTransport().catch(() => undefined);
  }

  private enqueueTransition<TResult>(
    operation: () => Promise<TResult>,
  ): Promise<TResult> {
    const result = this.transition.then(operation, operation);
    this.transition = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private assertAlive(): void {
    if (this.destroyRequested || this.destroyed) {
      throw new DOMException(
        "Prepared speech runtime was disposed",
        "AbortError",
      );
    }
  }

  private assertCurrentPreparation(
    preparation: symbol,
    signal: AbortSignal | undefined,
  ): void {
    this.assertAlive();
    throwIfAborted(signal);
    if (this.activePreparation !== preparation) {
      throw new DOMException("Speech preparation was superseded", "AbortError");
    }
  }
}
