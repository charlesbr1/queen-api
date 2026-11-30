import { speechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import {
  assertQueensBilabialClosureTrack,
  type QueensVisemeCueTrack,
} from "./viseme-cue-track.js";

export const QUEENS_FINITE_LIP_TIMELINE_CHANNELS = 4 as const;
/** Optional frame-major sidecar: labiodental contact, then tongue-tip elevation. */
export const QUEENS_FINITE_LIP_ARTICULATOR_CHANNELS = 2 as const;
export const QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE = 100 as const;
export const QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP = 200 as const;
export const QUEENS_FINITE_LIP_TIMELINE_SAMPLE_RATE_HZ = 16_000 as const;
export const QUEENS_LIP_TIMELINE_RELEASE_SAMPLES = 1_600 as const;
/** Five minutes of mono PCM on the canonical 16 kHz speech clock. */
export const QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES = 4_800_000 as const;
export type FiniteLipTimelineProcessingSize = 2 | 4;
export const QUEENS_END_MINIMUM_ZERO_WINDOWS = 8 as const;
export const QUEENS_END_MAXIMUM_ZERO_WINDOWS = 12 as const;
export const QUEENS_END_REQUIRED_SILENT_WINDOWS = 3 as const;
export type QueensSpeechEndReason = "silence" | "cap";

/**
 * Compact pose timeline produced before finite speech playback.
 *
 * `values` is frame-major: width, cornerY, opening and stretchY in Float32.
 * `activity` stores one discrete byte per frame: 0 speaking, 1 idle. Frame
 * timestamps are deliberately implicit and exact:
 * `firstCenterSample + frameIndex * sampleStep` on the 16 kHz speech clock.
 * Terminal silent frames are included; the audio-clock release envelope is
 * presentation policy and is therefore not stored here.
 */
export interface FiniteLipTimeline {
  readonly preparationId: string;
  readonly values: Float32Array;
  /**
   * Optional [labiodental, tongueTip] values in [0,1], on exactly the same
   * frame grid as values. Absence means zero. This owns its complete buffer;
   * clone/transfer it with values and activity when crossing an owner boundary.
   * Neither channel aliases cornerY or stretchY. Closure remains independent.
   */
  readonly articulatorValues?: Float32Array;
  /** Optional independent mandibular accompaniment, [0,1], one value per
   * frame. Includes rounding compensation, not labial closure. Owns its buffer;
   * include it when transferring a timeline. Absence couples the jaw to lip opening. */
  readonly jawValues?: Float32Array;
  /** French emission poses retain bounded rounding or positive width during a
   * seal. This adds no sample, lead or aperture; omission disables preparation. */
  readonly preserveLabialRounding?: true;
  readonly activity: Uint8Array;
  readonly frameCount: number;
  readonly channelCount: typeof QUEENS_FINITE_LIP_TIMELINE_CHANNELS;
  readonly firstCenterSample: typeof QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE;
  readonly sampleStep: typeof QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP;
  readonly sampleRateHz: typeof QUEENS_FINITE_LIP_TIMELINE_SAMPLE_RATE_HZ;
  readonly processingSize: FiniteLipTimelineProcessingSize;
  /**
   * Optional explicit presentation lead on the 16 kHz speech clock.
   *
   * Defaults to zero. Phonetic timelines lead by half a grid step so their
   * first pose is available at the audio anchor.
   */
  readonly presentationLeadSamples?: number;
  /**
   * Optional exact audio-clock closures authored from aligned /p,b,m/ phones.
   */
  readonly articulationClosureTrack?: QueensVisemeCueTrack;
  readonly sourceSampleCount: number;
  readonly paddedSamples: number;
  /**
   * Zero windows are present only on the terminal segment of a speech
   * sequence. Continuation segments carry no synthetic tail.
   */
  readonly zeroWindows: number;
  readonly endReason: QueensSpeechEndReason | "continuation";
}

export function assertFiniteLipTimelinePreparationId(
  value: unknown,
): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Lip timeline preparationId must be a non-empty string");
  }
}

/**
 * Validate the complete compact timeline at an ownership boundary.
 *
 * The function is pure: it neither normalizes nor copies the timeline. In
 * particular, `values` and `activity` must each own their complete transferable
 * ArrayBuffer so a zero-copy hand-off cannot include adjacent bytes.
 */
export function assertFiniteLipTimeline(
  value: unknown,
): asserts value is FiniteLipTimeline {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("Finite lip timeline must be an object");
  }
  const timeline = value as Partial<FiniteLipTimeline>;
  assertFiniteLipTimelinePreparationId(timeline.preparationId);

  const frameCount = requireNonNegativeSafeInteger(
    timeline.frameCount,
    "frame count",
  );
  if (frameCount === 0) {
    throw new TypeError("Finite lip timeline must contain a pose");
  }

  const sourceSampleCount = requireNonNegativeSafeInteger(
    timeline.sourceSampleCount,
    "source sample count",
  );
  if (sourceSampleCount === 0) {
    throw new TypeError("Finite lip timeline source PCM must not be empty");
  }
  if (sourceSampleCount > QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES) {
    throw new RangeError(
      "Finite lip timeline source PCM exceeds the five-minute limit",
    );
  }

  const paddedSamples = requireNonNegativeSafeInteger(
    timeline.paddedSamples,
    "padding",
  );
  const zeroWindows = requireNonNegativeSafeInteger(
    timeline.zeroWindows,
    "EOS drain",
  );
  const processingSize = timeline.processingSize;
  if (processingSize !== 2 && processingSize !== 4) {
    throw new TypeError("Finite lip timeline processing size is invalid");
  }
  if (
    timeline.presentationLeadSamples !== undefined &&
    (!Number.isSafeInteger(timeline.presentationLeadSamples) ||
      timeline.presentationLeadSamples < 0 ||
      timeline.presentationLeadSamples > QUEENS_FINITE_LIP_TIMELINE_SAMPLE_RATE_HZ)
  ) {
    throw new TypeError(
      "Finite lip timeline presentation lead must be an integer sample count within one second",
    );
  }

  const expectedFirstCenter = QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE;
  const expectedSampleStep = QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP;
  if (
    timeline.channelCount !== QUEENS_FINITE_LIP_TIMELINE_CHANNELS ||
    timeline.firstCenterSample !== expectedFirstCenter ||
    timeline.sampleStep !== expectedSampleStep ||
    timeline.sampleRateHz !== QUEENS_FINITE_LIP_TIMELINE_SAMPLE_RATE_HZ
  ) {
    throw new TypeError("Finite lip timeline grid is invalid");
  }

  const remainder =
    sourceSampleCount % expectedSampleStep;
  const expectedPadding = remainder === 0
    ? 0
    : expectedSampleStep - remainder;
  if (paddedSamples !== expectedPadding) {
    throw new TypeError("Finite lip timeline padding is invalid");
  }

  const endReason = timeline.endReason;
  if (
    endReason !== "continuation" &&
    endReason !== "silence" &&
    endReason !== "cap"
  ) {
    throw new TypeError("Finite lip timeline EOS reason is invalid");
  }
  if (endReason === "continuation") {
    if (zeroWindows !== 0 || paddedSamples !== 0) {
      throw new TypeError(
        "Continuation lip timelines cannot contain padding or an EOS drain",
      );
    }
  } else if (
    zeroWindows < QUEENS_END_MINIMUM_ZERO_WINDOWS ||
    zeroWindows > QUEENS_END_MAXIMUM_ZERO_WINDOWS
  ) {
    throw new TypeError("Finite lip timeline EOS drain is invalid");
  }
  if (
    endReason === "cap" &&
    zeroWindows !== QUEENS_END_MAXIMUM_ZERO_WINDOWS
  ) {
    throw new TypeError("Finite lip timeline capped EOS length is invalid");
  }

  const sourceWindowCount = Math.ceil(
    sourceSampleCount / expectedSampleStep,
  );
  const expectedFrameCount = endReason === "continuation"
    ? sourceWindowCount
    : sourceWindowCount + zeroWindows - (processingSize - 1);
  if (frameCount !== expectedFrameCount) {
    throw new TypeError("Finite lip timeline frame count is invalid");
  }

  const values = timeline.values;
  if (
    !(values instanceof Float32Array) ||
    !(values.buffer instanceof ArrayBuffer) ||
    values.byteOffset !== 0 ||
    values.byteLength !== values.buffer.byteLength ||
    values.length !== frameCount * QUEENS_FINITE_LIP_TIMELINE_CHANNELS
  ) {
    throw new TypeError("Finite lip timeline coefficient buffer is invalid");
  }
  for (let index = 0; index < values.length; index += 1) {
    if (!Number.isFinite(values[index])) {
      throw new TypeError(
        "Finite lip timeline coefficients must all be finite",
      );
    }
  }

  const activity = timeline.activity;
  if (!(activity instanceof Uint8Array) || !(activity.buffer instanceof ArrayBuffer)
    || activity.byteOffset !== 0 || activity.byteLength !== activity.buffer.byteLength
    || activity.length !== frameCount || activity.some(value => value !== 0 && value !== 1)) {
    throw new TypeError("Finite lip timeline activity buffer is invalid");
  }

  const articulators = timeline.articulatorValues;
  if (articulators !== undefined && (
    !(articulators instanceof Float32Array) ||
    !(articulators.buffer instanceof ArrayBuffer) ||
    articulators.byteOffset !== 0 ||
    articulators.byteLength !== articulators.buffer.byteLength ||
    articulators.length !== frameCount * QUEENS_FINITE_LIP_ARTICULATOR_CHANNELS ||
    articulators.some(value => !Number.isFinite(value) || value < 0 || value > 1)
  )) {
    throw new TypeError("Finite lip timeline articulator buffer is invalid");
  }

  const jaw = timeline.jawValues;
  if (timeline.preserveLabialRounding !== undefined && timeline.preserveLabialRounding !== true) {
    throw new TypeError("Finite lip timeline labial rounding policy is invalid");
  }
  if (jaw !== undefined && (
    !(jaw instanceof Float32Array) || !(jaw.buffer instanceof ArrayBuffer) ||
    jaw.byteOffset !== 0 || jaw.byteLength !== jaw.buffer.byteLength ||
    jaw.length !== frameCount ||
    jaw.some(value => !Number.isFinite(value) || value < 0 || value > 1)
  )) throw new TypeError("Finite lip timeline jaw buffer is invalid");

  if (timeline.articulationClosureTrack !== undefined) {
    assertQueensBilabialClosureTrack(
      timeline.articulationClosureTrack,
      speechSampleTime(0),
      speechSampleTime(sourceSampleCount),
    );
  }

  if (endReason === "continuation") return;

  const firstTerminalFrame =
    frameCount - QUEENS_END_REQUIRED_SILENT_WINDOWS;
  if (firstTerminalFrame < 0) {
    throw new TypeError(
      "Finite lip timeline cannot prove its terminal EOS state",
    );
  }
  let terminalSilent = true;
  for (let frame = firstTerminalFrame; frame < frameCount; frame += 1) {
    terminalSilent &&= activity[frame] === 1;
  }
  if (
    (endReason === "silence" && !terminalSilent) ||
    (endReason === "cap" && terminalSilent)
  ) {
    throw new TypeError(
      "Finite lip timeline terminal EOS state is inconsistent",
    );
  }
}

function requireNonNegativeSafeInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) {
    throw new TypeError(
      `Finite lip timeline ${label} must be a non-negative safe integer`,
    );
  }
  return Number(value);
}
