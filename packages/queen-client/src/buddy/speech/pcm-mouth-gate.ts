import {
  QUEENS_SPEECH_SAMPLE_RATE_HZ,
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";

export const QUEENS_MOUTH_GATE_TRANSITION_STRIDE = 4 as const;

const ANALYSIS_WINDOW_SECONDS = 0.01;
const ANALYSIS_HOP_SECONDS = 0.005;
const TEMPORAL_CONTRAST_LAG_SECONDS = 0.001;
const MINIMUM_INTERNAL_PAUSE_SECONDS = 0.16;
const PHONETIC_EDGE_GUARD_SECONDS = 0.02;
const GATE_RAMP_SECONDS = 0.04;
const MAXIMUM_GATE_RAMP_SECONDS = 0.08;
const MINIMUM_CLOSED_PLATEAU_SECONDS = 0.04;
const RESUME_FRAME_COUNT = 2;
const AUDIBLE_ONSET_FRAME_COUNT = 4;

const SILENCE_PEAK_FLOOR = 0.001;
const FRAME_RMS_FLOOR = 0.0007;
const FRAME_CONTRAST_RMS_FLOOR = 0.0008;
const FRAME_PEAK_FLOOR = 0.002;
const SAMPLE_ACTIVITY_FLOOR = 0.0006;
const HOLD_GATE_RATIO = 0.7;

interface FrameMetrics {
  rms: number;
  contrastRms: number;
  peak: number;
  samplesAboveGate: number;
}

interface ActivityGates {
  rms: number;
  contrastRms: number;
  peak: number;
  sample: number;
}

const STRONGLY_ACTIVE_MASK = 1;
const WEAKLY_ACTIVE_MASK = 2;

/**
 * Compact pause sidecar, four absolute 16 kHz samples per internal silence:
 * [closeStart, closedAt, openStart, openedAt].
 */
export type QueensMouthGateTransitions = Uint32Array;

interface SpeechBoundaryObserver {
  onStart?(sample: SpeechSampleTime): void;
  onPause?(start: SpeechSampleTime, resume: SpeechSampleTime): void;
}

/**
 * Detect conservative internal pauses from the PCM that is actually played.
 *
 * Analysis happens once during speech preparation. The renderer later reads
 * only the compact transition vector; no audio work or allocation happens per
 * frame. A pause is emitted only after speech exists on both sides, so the
 * terminal mouth release remains owned by the dedicated audible-end envelope.
 */
export function detectInternalMouthGateTransitions(
  channels: readonly Float32Array[],
  sampleRateHz: number,
  relevantSpeechEndSample: SpeechSampleTime,
  boundaries?: SpeechBoundaryObserver,
): QueensMouthGateTransitions {
  validateChannels(channels, sampleRateHz);
  const canonicalEnd = speechSampleTime(relevantSpeechEndSample);
  if (channels.length === 0 || channels[0]!.length === 0 || canonicalEnd === 0) {
    return new Uint32Array(0);
  }

  const sourceSampleCount = channels[0]!.length;
  const relevantSourceEnd = Math.min(
    sourceSampleCount,
    Math.ceil(
      (canonicalEnd * sampleRateHz) / QUEENS_SPEECH_SAMPLE_RATE_HZ,
    ),
  );
  if (relevantSourceEnd <= 0) return new Uint32Array(0);

  const windowSamples = Math.max(
    1,
    Math.round(sampleRateHz * ANALYSIS_WINDOW_SECONDS),
  );
  const hopSamples = Math.max(
    1,
    Math.round(sampleRateHz * ANALYSIS_HOP_SECONDS),
  );
  const contrastLagSamples = Math.max(
    1,
    Math.round(sampleRateHz * TEMPORAL_CONTRAST_LAG_SECONDS),
  );
  const minimumActiveSamples = Math.max(1, Math.round(sampleRateHz * 0.00025));
  const minimumPauseSamples = Math.max(
    1,
    Math.round(sampleRateHz * MINIMUM_INTERNAL_PAUSE_SECONDS),
  );

  const gates = deriveActivityGates(
    channels,
    relevantSourceEnd,
    windowSamples,
    contrastLagSamples,
  );
  if (gates === null) return new Uint32Array(0);

  const transitions: number[] = [];
  const metrics: FrameMetrics = {
    rms: 0,
    contrastRms: 0,
    peak: 0,
    samplesAboveGate: 0,
  };
  let speechSeen = false;
  let audibleOnsetFrames = 0;
  let audibleOnsetStart = 0;
  let audibleOnsetReported = false;
  let quietStart = -1;
  let resumeStart = -1;
  let resumeFrames = 0;

  for (
    let frameStart = 0;
    frameStart < relevantSourceEnd;
    frameStart += hopSamples
  ) {
    const frameEnd = Math.min(relevantSourceEnd, frameStart + windowSamples);
    const activityMask = activityMaskForFrame(
      channels,
      frameStart,
      frameEnd,
      contrastLagSamples,
      gates,
      minimumActiveSamples,
      metrics,
    );
    const stronglyActive =
      (activityMask & STRONGLY_ACTIVE_MASK) !== 0;
    const weaklyActive = (activityMask & WEAKLY_ACTIVE_MASK) !== 0;

    // Some synthesizers produce a click before the first phoneme of a segment.
    if (boundaries?.onStart && !audibleOnsetReported) {
      if (!stronglyActive) audibleOnsetFrames = 0;
      else {
        if (audibleOnsetFrames++ === 0) audibleOnsetStart = frameStart;
        if (audibleOnsetFrames === AUDIBLE_ONSET_FRAME_COUNT) {
          audibleOnsetReported = true;
          boundaries.onStart(speechSampleTime(sourceToCanonicalCeil(audibleOnsetStart, sampleRateHz)));
        }
      }
    }

    if (!speechSeen) {
      if (stronglyActive) speechSeen = true;
      continue;
    }

    if (quietStart < 0) {
      if (!weaklyActive) quietStart = frameStart;
      continue;
    }

    if (stronglyActive) {
      if (resumeFrames === 0) resumeStart = frameStart;
      resumeFrames += 1;
      if (resumeFrames >= RESUME_FRAME_COUNT) {
        if (resumeStart - quietStart >= minimumPauseSamples) {
          boundaries?.onPause?.(
            speechSampleTime(sourceToCanonicalCeil(quietStart, sampleRateHz)),
            speechSampleTime(sourceToCanonicalCeil(resumeStart, sampleRateHz)),
          );
          appendTransition(
            transitions,
            quietStart,
            resumeStart,
            sampleRateHz,
            canonicalEnd,
          );
        }
        quietStart = -1;
        resumeStart = -1;
        resumeFrames = 0;
      }
      continue;
    }

    resumeStart = -1;
    resumeFrames = 0;
    // A weak phoneme is deliberately enough to cancel a pause candidate.
    if (weaklyActive) quietStart = -1;
  }

  return Uint32Array.from(transitions);
}

/** Validate the compact protocol vector without allocating a normalized copy. */
export function assertQueensMouthGateTransitions(
  value: unknown,
  startSample: SpeechSampleTime,
  endSample: SpeechSampleTime | undefined,
): asserts value is QueensMouthGateTransitions {
  const start = speechSampleTime(startSample);
  const end = endSample === undefined ? undefined : speechSampleTime(endSample);
  if (
    !(value instanceof Uint32Array) ||
    !(value.buffer instanceof ArrayBuffer) ||
    value.byteOffset !== 0 ||
    value.byteLength !== value.buffer.byteLength ||
    value.length % QUEENS_MOUTH_GATE_TRANSITION_STRIDE !== 0
  ) {
    throw new TypeError(
      "mouth-gate transitions must be an exact Uint32Array of quadruplets",
    );
  }

  let previousOpenedAt = start;
  for (
    let index = 0;
    index < value.length;
    index += QUEENS_MOUTH_GATE_TRANSITION_STRIDE
  ) {
    const closeStart = value[index]!;
    const closedAt = value[index + 1]!;
    const openStart = value[index + 2]!;
    const openedAt = value[index + 3]!;
    if (
      closeStart < previousOpenedAt ||
      closeStart >= closedAt ||
      closedAt > openStart ||
      openStart >= openedAt ||
      (end !== undefined && openedAt > end)
    ) {
      throw new RangeError(
        "mouth-gate transitions must be ordered, disjoint and bounded",
      );
    }
    previousOpenedAt = speechSampleTime(openedAt);
  }
}

/** Allocation-free gain lookup for one absolute speech-clock sample. */
export function queensMouthGateGainAt(
  transitions: QueensMouthGateTransitions,
  atSample: SpeechSampleTime,
): number {
  speechSampleTime(atSample);
  let low = 0;
  let high = transitions.length / QUEENS_MOUTH_GATE_TRANSITION_STRIDE - 1;
  let match = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const closeStart =
      transitions[middle * QUEENS_MOUTH_GATE_TRANSITION_STRIDE]!;
    if (closeStart <= atSample) {
      match = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (match < 0) return 1;

  const offset = match * QUEENS_MOUTH_GATE_TRANSITION_STRIDE;
  const closeStart = transitions[offset]!;
  const closedAt = transitions[offset + 1]!;
  const openStart = transitions[offset + 2]!;
  const openedAt = transitions[offset + 3]!;
  if (atSample >= openedAt) return 1;
  if (atSample < closedAt) {
    return 1 - smoothstep((atSample - closeStart) / (closedAt - closeStart));
  }
  if (atSample <= openStart) return 0;
  return smoothstep((atSample - openStart) / (openedAt - openStart));
}

function appendTransition(
  output: number[],
  quietStart: number,
  resumeStart: number,
  sampleRateHz: number,
  canonicalEnd: SpeechSampleTime,
): void {
  const guardSamples = Math.round(
    sampleRateHz * PHONETIC_EDGE_GUARD_SECONDS,
  );
  const minimumRampSamples = Math.round(
    QUEENS_SPEECH_SAMPLE_RATE_HZ * GATE_RAMP_SECONDS,
  );
  const minimumPlateauSamples = Math.round(
    QUEENS_SPEECH_SAMPLE_RATE_HZ * MINIMUM_CLOSED_PLATEAU_SECONDS,
  );
  const closeStart = sourceToCanonicalCeil(
    quietStart + guardSamples,
    sampleRateHz,
  );
  const openedAt = Math.min(
    canonicalEnd,
    sourceToCanonicalFloor(resumeStart - guardSamples, sampleRateHz),
  );
  // Use the silence already available, without moving either phonetic edge.
  // Short pauses keep their existing 40 ms ramps and closed plateau; longer
  // pauses can settle and resume over 80 ms instead of snapping in one frame.
  const rampSamples = Math.max(minimumRampSamples, Math.min(
    Math.round(QUEENS_SPEECH_SAMPLE_RATE_HZ * MAXIMUM_GATE_RAMP_SECONDS),
    Math.floor((openedAt - closeStart - minimumPlateauSamples) / 2),
  ));
  const closedAt = closeStart + rampSamples;
  const openStart = openedAt - rampSamples;
  const previousOpenedAt = output.length === 0 ? 0 : output[output.length - 1]!;
  if (
    closeStart < previousOpenedAt ||
    openStart - closedAt < minimumPlateauSamples ||
    openedAt > 0xffff_ffff
  ) {
    return;
  }
  output.push(closeStart, closedAt, openStart, openedAt);
}

function deriveActivityGates(
  channels: readonly Float32Array[],
  relevantEnd: number,
  windowSamples: number,
  contrastLagSamples: number,
): ActivityGates | null {
  let globalPeak = 0;
  let globalSquaredSum = 0;
  for (const channel of channels) {
    for (let index = 0; index < relevantEnd; index += 1) {
      const sample = finiteSample(channel, index);
      const magnitude = Math.abs(sample);
      if (magnitude > globalPeak) globalPeak = magnitude;
      globalSquaredSum += sample * sample;
    }
  }
  if (globalPeak < SILENCE_PEAK_FLOOR) return null;
  const globalRms = Math.sqrt(
    globalSquaredSum / (relevantEnd * channels.length),
  );

  const metrics: FrameMetrics = {
    rms: 0,
    contrastRms: 0,
    peak: 0,
    samplesAboveGate: 0,
  };
  const channelMetrics: FrameMetrics = {
    rms: 0,
    contrastRms: 0,
    peak: 0,
    samplesAboveGate: 0,
  };
  let quietestRms = Number.POSITIVE_INFINITY;
  let noiseContrastRms = 0;
  let noisePeak = 0;
  for (
    let blockStart = 0;
    blockStart < channels[0]!.length;
    blockStart += windowSamples
  ) {
    measureFrame(
      channels,
      blockStart,
      Math.min(channels[0]!.length, blockStart + windowSamples),
      contrastLagSamples,
      SAMPLE_ACTIVITY_FLOOR,
      metrics,
      channelMetrics,
    );
    if (metrics.rms < quietestRms) {
      quietestRms = metrics.rms;
      noiseContrastRms = metrics.contrastRms;
      noisePeak = metrics.peak;
    }
  }

  return {
    rms: Math.max(
      FRAME_RMS_FLOOR,
      Math.min(quietestRms * 3.5 + 0.00015, globalRms * 0.12),
    ),
    contrastRms: Math.max(
      FRAME_CONTRAST_RMS_FLOOR,
      Math.min(noiseContrastRms * 3.5 + 0.00015, globalRms * 0.15),
    ),
    peak: Math.max(
      FRAME_PEAK_FLOOR,
      Math.min(noisePeak * 2.2 + 0.0003, globalPeak * 0.12),
    ),
    sample: Math.max(
      SAMPLE_ACTIVITY_FLOOR,
      Math.min(quietestRms * 3 + 0.0003, globalPeak * 0.03),
      globalPeak * 0.005,
    ),
  };
}

function measureFrame(
  channels: readonly Float32Array[],
  start: number,
  end: number,
  contrastLagSamples: number,
  sampleGate: number,
  output: FrameMetrics,
  channelOutput: FrameMetrics,
): void {
  let maximumRms = 0;
  let maximumContrastRms = 0;
  let maximumPeak = 0;
  let maximumSamplesAboveGate = 0;
  for (const channel of channels) {
    measureChannelFrame(
      channel,
      start,
      end,
      contrastLagSamples,
      sampleGate,
      channelOutput,
    );
    maximumRms = Math.max(maximumRms, channelOutput.rms);
    maximumContrastRms = Math.max(
      maximumContrastRms,
      channelOutput.contrastRms,
    );
    maximumPeak = Math.max(maximumPeak, channelOutput.peak);
    maximumSamplesAboveGate = Math.max(
      maximumSamplesAboveGate,
      channelOutput.samplesAboveGate,
    );
  }
  output.rms = maximumRms;
  output.contrastRms = maximumContrastRms;
  output.peak = maximumPeak;
  output.samplesAboveGate = maximumSamplesAboveGate;
}

/**
 * Evaluate the complete activity predicate per channel before combining it.
 * Independent metric maxima must never synthesize a phoneme that exists on no
 * physical playback channel. `scratch` is caller-owned and reused per frame.
 */
function activityMaskForFrame(
  channels: readonly Float32Array[],
  start: number,
  end: number,
  contrastLagSamples: number,
  gates: ActivityGates,
  minimumActiveSamples: number,
  scratch: FrameMetrics,
): number {
  let mask = 0;
  for (const channel of channels) {
    measureChannelFrame(
      channel,
      start,
      end,
      contrastLagSamples,
      gates.sample,
      scratch,
    );
    if (isActiveFrame(scratch, gates, minimumActiveSamples, 1)) {
      mask |= STRONGLY_ACTIVE_MASK;
    }
    if (
      isActiveFrame(
        scratch,
        gates,
        minimumActiveSamples,
        HOLD_GATE_RATIO,
      )
    ) {
      mask |= WEAKLY_ACTIVE_MASK;
    }
    if (mask === (STRONGLY_ACTIVE_MASK | WEAKLY_ACTIVE_MASK)) break;
  }
  return mask;
}

function measureChannelFrame(
  channel: Float32Array,
  start: number,
  end: number,
  contrastLagSamples: number,
  sampleGate: number,
  output: FrameMetrics,
): void {
  const length = Math.max(1, end - start);
  let squaredSum = 0;
  let contrastSquaredSum = 0;
  let peak = 0;
  let samplesAboveGate = 0;
  for (let index = start; index < end; index += 1) {
    const sample = finiteSample(channel, index);
    const magnitude = Math.abs(sample);
    const contrast = sample - finiteSample(
      channel,
      Math.max(0, index - contrastLagSamples),
    );
    squaredSum += sample * sample;
    contrastSquaredSum += contrast * contrast;
    if (magnitude > peak) peak = magnitude;
    if (magnitude >= sampleGate) samplesAboveGate += 1;
  }
  output.rms = Math.sqrt(squaredSum / length);
  output.contrastRms = Math.sqrt(contrastSquaredSum / length);
  output.peak = peak;
  output.samplesAboveGate = samplesAboveGate;
}

function isActiveFrame(
  metrics: FrameMetrics,
  gates: ActivityGates,
  minimumActiveSamples: number,
  ratio: number,
): boolean {
  return (
    metrics.samplesAboveGate >=
      Math.max(1, Math.round(minimumActiveSamples * ratio)) &&
    metrics.contrastRms >= gates.contrastRms * ratio &&
    (metrics.rms >= gates.rms * ratio || metrics.peak >= gates.peak * ratio)
  );
}

function validateChannels(
  channels: readonly Float32Array[],
  sampleRateHz: number,
): void {
  if (!Array.isArray(channels)) {
    throw new TypeError("PCM channels must be an array");
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new RangeError("PCM sample rate must be finite and positive");
  }
  const expectedLength = channels[0]?.length ?? 0;
  for (const channel of channels) {
    if (!(channel instanceof Float32Array) || channel.length !== expectedLength) {
      throw new TypeError(
        "PCM channels must be equal-length Float32Array instances",
      );
    }
  }
}

function sourceToCanonicalCeil(sample: number, sampleRateHz: number): number {
  return Math.ceil((sample * QUEENS_SPEECH_SAMPLE_RATE_HZ) / sampleRateHz);
}

function sourceToCanonicalFloor(sample: number, sampleRateHz: number): number {
  return Math.floor((sample * QUEENS_SPEECH_SAMPLE_RATE_HZ) / sampleRateHz);
}

function smoothstep(position: number): number {
  const bounded = Math.max(0, Math.min(1, position));
  return bounded * bounded * (3 - 2 * bounded);
}

function finiteSample(channel: Float32Array, index: number): number {
  const sample = channel[index]!;
  return Number.isFinite(sample) ? sample : 0;
}
