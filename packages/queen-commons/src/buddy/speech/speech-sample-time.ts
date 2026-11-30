export const QUEENS_SPEECH_SAMPLE_RATE_HZ = 16_000 as const;
export const QUEENS_SPEECH_WINDOW_SAMPLES = 800 as const;

declare const SPEECH_SAMPLE_TIME: unique symbol;

/**
 * Integer position on the canonical 16 kHz Queens speech clock.
 *
 * The brand prevents seconds, milliseconds and arbitrary numbers from being
 * passed to speech-timeline APIs without an explicit boundary conversion.
 * Runtime values remain plain numbers and therefore require no allocation.
 */
export type SpeechSampleTime = number & {
  readonly [SPEECH_SAMPLE_TIME]: "SpeechSampleTime";
};

/** Validate and brand an absolute sample position without changing its value. */
export function speechSampleTime(value: number): SpeechSampleTime {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      "speech sample time must be a non-negative safe integer",
    );
  }
  return value as SpeechSampleTime;
}

/** Add an integer sample duration while preserving exact, overflow-safe time. */
export function addSpeechSamples(
  startSample: SpeechSampleTime,
  sampleCount: number,
): SpeechSampleTime {
  speechSampleTime(startSample);
  if (!Number.isSafeInteger(sampleCount) || sampleCount < 0) {
    throw new RangeError("sample count must be a non-negative safe integer");
  }
  const result = startSample + sampleCount;
  if (!Number.isSafeInteger(result)) {
    throw new RangeError("speech sample time exceeds the safe integer range");
  }
  return result as SpeechSampleTime;
}
