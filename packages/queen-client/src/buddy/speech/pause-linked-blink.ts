import {
  QUEENS_MOUTH_GATE_TRANSITION_STRIDE,
  type QueensMouthGateTransitions,
} from "./pcm-mouth-gate.js";
import {
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";

const PAUSE_BLINK_CLOSE_SAMPLES = 1_280;
const PAUSE_BLINK_HOLD_SAMPLES = 400;
const PAUSE_BLINK_OPEN_SAMPLES = 2_160;
const PAUSE_BLINK_DURATION_SAMPLES =
  PAUSE_BLINK_CLOSE_SAMPLES +
  PAUSE_BLINK_HOLD_SAMPLES +
  PAUSE_BLINK_OPEN_SAMPLES;
const MINIMUM_PAUSE_SAMPLES = 4_160;
const PAUSE_BLINK_REFRACTORY_SAMPLES = 36_800;

export interface MutableQueensPauseLinkedBlinkSample {
  value: number;
  startSample: SpeechSampleTime | null;
}

/**
 * Sample one conservative pause-linked blink on the canonical audio clock.
 *
 * The compact mouth-gate vector is already validated at the presentation
 * boundary. This lookup uses only scalar state, allocates nothing and selects
 * the same pauses regardless of render cadence or message delivery timing.
 */
export function queensPauseLinkedBlinkAt(
  transitions: QueensMouthGateTransitions,
  atSample: SpeechSampleTime,
  releaseStartSample: SpeechSampleTime,
): number {
  return samplePauseLinkedBlink(
    transitions,
    atSample,
    releaseStartSample,
    null,
  );
}

/**
 * Sample the envelope and expose the exact source-clock event identity.
 * Caller-owned output keeps the presentation and renderer hot paths
 * allocation-free and removes the need to search backwards from a value.
 */
export function sampleQueensPauseLinkedBlinkInto<
  T extends MutableQueensPauseLinkedBlinkSample,
>(
  transitions: QueensMouthGateTransitions,
  atSample: SpeechSampleTime,
  releaseStartSample: SpeechSampleTime,
  output: T,
): T {
  samplePauseLinkedBlink(transitions, atSample, releaseStartSample, output);
  return output;
}

function samplePauseLinkedBlink(
  transitions: QueensMouthGateTransitions,
  atSample: SpeechSampleTime,
  releaseStartSample: SpeechSampleTime,
  output: MutableQueensPauseLinkedBlinkSample | null,
): number {
  speechSampleTime(atSample);
  speechSampleTime(releaseStartSample);
  if (output !== null) {
    output.value = 0;
    output.startSample = null;
  }
  let previousBlinkStart = -PAUSE_BLINK_REFRACTORY_SAMPLES;

  for (
    let offset = 0;
    offset < transitions.length;
    offset += QUEENS_MOUTH_GATE_TRANSITION_STRIDE
  ) {
    const pauseStart = transitions[offset]!;
    const pauseEnd = transitions[offset + 3]!;
    const pauseDuration = pauseEnd - pauseStart;
    if (pauseDuration < MINIMUM_PAUSE_SAMPLES) continue;

    const blinkStart = pauseStart + Math.floor(
      (pauseDuration - PAUSE_BLINK_DURATION_SAMPLES) / 2,
    );
    const blinkEnd = blinkStart + PAUSE_BLINK_DURATION_SAMPLES;
    if (blinkEnd > releaseStartSample) return 0;
    if (
      blinkStart - previousBlinkStart < PAUSE_BLINK_REFRACTORY_SAMPLES
    ) {
      continue;
    }
    previousBlinkStart = blinkStart;

    if (atSample < blinkStart) return 0;
    if (atSample >= blinkEnd) continue;
    const elapsed = atSample - blinkStart;
    let value: number;
    if (elapsed < PAUSE_BLINK_CLOSE_SAMPLES) {
      value = smoothstep(elapsed / PAUSE_BLINK_CLOSE_SAMPLES);
    } else {
      const afterClose = elapsed - PAUSE_BLINK_CLOSE_SAMPLES;
      value = afterClose < PAUSE_BLINK_HOLD_SAMPLES
        ? 1
        : 1 - smoothstep(
            (afterClose - PAUSE_BLINK_HOLD_SAMPLES) /
              PAUSE_BLINK_OPEN_SAMPLES,
          );
    }
    if (output !== null) {
      output.value = value;
      output.startSample = speechSampleTime(blinkStart);
    }
    return value;
  }

  return 0;
}

function smoothstep(value: number): number {
  return value * value * (3 - 2 * value);
}
