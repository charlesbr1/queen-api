export const QUEENS_SPEECH_ENDPOINT_SAMPLE_RATE_HZ = 16_000 as const;

const ANALYSIS_WINDOW_SECONDS = 0.01;
const ANALYSIS_HOP_SECONDS = 0.005;
const NOISE_PROBE_SECONDS = 0.16;
const TEMPORAL_CONTRAST_LAG_SECONDS = 0.001;
const MIN_ACTIVE_DURATION_SECONDS = 0.00025;

// Absolute floors keep digital silence and very low capture noise inactive.
// The adaptive terms below raise these gates when a clean TTS file still has
// a low, stationary noise floor at its tail.
const SILENCE_PEAK_FLOOR = 0.001;
const FRAME_RMS_FLOOR = 0.0007;
const FRAME_CONTRAST_RMS_FLOOR = 0.0008;
const FRAME_PEAK_FLOOR = 0.002;
const SAMPLE_REFINEMENT_FLOOR = 0.0006;

/**
 * Returns the exclusive index of the last relevant vocal PCM sample.
 *
 * Input is clean mono TTS PCM at its native sample rate. The detector combines short-window
 * energy with 1 ms temporal contrast so a quiet unvoiced consonant is not
 * mistaken for silence, while low-frequency synthesis drift is not mistaken
 * for a phoneme. Its noise estimate comes from the quietest 10 ms block in the
 * final 160 ms. The final reverse scan removes inactive overlap from the
 * detected frame and yields sample-level output.
 *
 * The accepted path allocates nothing: all analysis state is scalar and the
 * input is scanned in place. Non-finite samples are treated as digital zero.
 */
export function estimateLastRelevantSpeechSample(
  pcm: Float32Array,
  sampleRateHz: number = QUEENS_SPEECH_ENDPOINT_SAMPLE_RATE_HZ,
): number {
  if (!(pcm instanceof Float32Array)) {
    throw new TypeError("PCM input must be a Float32Array");
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new RangeError("PCM sample rate must be finite and positive");
  }
  const sampleCount = pcm.length;
  if (sampleCount === 0) return 0;
  const analysisWindowSamples = Math.max(
    1,
    Math.round(sampleRateHz * ANALYSIS_WINDOW_SECONDS),
  );
  const analysisHopSamples = Math.max(
    1,
    Math.round(sampleRateHz * ANALYSIS_HOP_SECONDS),
  );
  const noiseProbeSamples = Math.max(
    analysisWindowSamples,
    Math.round(sampleRateHz * NOISE_PROBE_SECONDS),
  );
  const temporalContrastLagSamples = Math.max(
    1,
    Math.round(sampleRateHz * TEMPORAL_CONTRAST_LAG_SECONDS),
  );
  const minimumActiveSamples = Math.max(
    1,
    Math.round(sampleRateHz * MIN_ACTIVE_DURATION_SECONDS),
  );

  let globalPeak = 0;
  let globalSquaredSum = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const rawSample = pcm[index]!;
    const sample = Number.isFinite(rawSample) ? rawSample : 0;
    const magnitude = Math.abs(sample);
    if (magnitude > globalPeak) globalPeak = magnitude;
    globalSquaredSum += sample * sample;
  }

  if (globalPeak < SILENCE_PEAK_FLOOR) return 0;
  const globalRms = Math.sqrt(globalSquaredSum / sampleCount);

  let noiseRms = 0;
  let noiseContrastRms = 0;
  let noisePeak = 0;
  let quietestMeanSquare = Number.POSITIVE_INFINITY;
  const noiseProbeStart = Math.max(0, sampleCount - noiseProbeSamples);

  for (
    let blockStart = noiseProbeStart;
    blockStart < sampleCount;
    blockStart += analysisWindowSamples
  ) {
    const blockEnd = Math.min(
      sampleCount,
      blockStart + analysisWindowSamples,
    );
    const blockLength = blockEnd - blockStart;
    if (blockLength === 0) continue;

    let squaredSum = 0;
    let contrastSquaredSum = 0;
    let peak = 0;
    for (let index = blockStart; index < blockEnd; index += 1) {
      const sample = finiteSample(pcm, index);
      const magnitude = Math.abs(sample);
      const laggedSample = finiteSample(
        pcm,
        Math.max(0, index - temporalContrastLagSamples),
      );
      const contrast = sample - laggedSample;
      squaredSum += sample * sample;
      contrastSquaredSum += contrast * contrast;
      if (magnitude > peak) peak = magnitude;
    }

    const meanSquare = squaredSum / blockLength;
    if (meanSquare < quietestMeanSquare) {
      quietestMeanSquare = meanSquare;
      noiseRms = Math.sqrt(meanSquare);
      noiseContrastRms = Math.sqrt(contrastSquaredSum / blockLength);
      noisePeak = peak;
    }
  }

  const frameRmsGate = Math.max(
    FRAME_RMS_FLOOR,
    Math.min(noiseRms * 3.5 + 0.00015, globalRms * 0.12),
  );
  const frameContrastGate = Math.max(
    FRAME_CONTRAST_RMS_FLOOR,
    Math.min(noiseContrastRms * 3.5 + 0.00015, globalRms * 0.15),
  );
  const framePeakGate = Math.max(
    FRAME_PEAK_FLOOR,
    Math.min(noisePeak * 2.2 + 0.0003, globalPeak * 0.12),
  );
  const sampleGate = Math.max(
    SAMPLE_REFINEMENT_FLOOR,
    Math.min(noiseRms * 3 + 0.0003, globalPeak * 0.03),
    globalPeak * 0.005,
  );

  let frameEnd = sampleCount;
  while (frameEnd > 0) {
    const frameStart = Math.max(0, frameEnd - analysisWindowSamples);
    const frameLength = frameEnd - frameStart;
    let squaredSum = 0;
    let contrastSquaredSum = 0;
    let peak = 0;
    let samplesAboveGate = 0;

    for (let index = frameStart; index < frameEnd; index += 1) {
      const sample = finiteSample(pcm, index);
      const magnitude = Math.abs(sample);
      const laggedSample = finiteSample(
        pcm,
        Math.max(0, index - temporalContrastLagSamples),
      );
      const contrast = sample - laggedSample;
      squaredSum += sample * sample;
      contrastSquaredSum += contrast * contrast;
      if (magnitude > peak) peak = magnitude;
      if (magnitude >= sampleGate) samplesAboveGate += 1;
    }

    const frameRms = Math.sqrt(squaredSum / frameLength);
    const frameContrastRms = Math.sqrt(
      contrastSquaredSum / frameLength,
    );
    const isActive =
      samplesAboveGate >= minimumActiveSamples &&
      frameContrastRms >= frameContrastGate &&
      (frameRms >= frameRmsGate || peak >= framePeakGate);

    if (isActive) {
      for (let index = frameEnd - 1; index >= frameStart; index -= 1) {
        if (Math.abs(finiteSample(pcm, index)) >= sampleGate) {
          return index + 1;
        }
      }
    }

    if (frameStart === 0) break;
    frameEnd -= analysisHopSamples;
  }
  return 0;
}

function finiteSample(pcm: Float32Array, index: number): number {
  const sample = pcm[index]!;
  return Number.isFinite(sample) ? sample : 0;
}
