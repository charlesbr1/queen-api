import {
  QUEENS_VISEME_CUE_CLASS,
  sampleQueensVisemeCueInto,
  type MutableQueensVisemeCueSample,
  type QueensVisemeCueTrack,
} from "./viseme-cue-track.js";
import type { SpeechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import { assertQueensSpeechPose, type QueensSpeechPose } from "./speech-pose.js";

const BILABIAL_CLOSE_BLEND = 0.55;
const OPEN_A_BLEND = 0.28;
const WIDE_EI_BLEND = 0.26;
const ROUND_OU_BLEND = 0.28;
const ROUND_OU_OPEN_BLEND = 0.18;

const CLOSED_OPENING = -0.08;
const OPEN_A_OPENING = 0.72;
const ROUND_OU_OPENING = 0.38;
const WIDE_EI_MOUTH_WIDEN = 0.34;
const ROUND_OU_MOUTH_WIDEN = -0.3;

/**
 * One-way width and opening corrections; a cue never weakens a pose that is
 * already more articulated in the requested direction. Other fields are kept.
 */
export function applyQueensVisemeCorrectionInPlace(
  track: QueensVisemeCueTrack,
  atSample: SpeechSampleTime,
  expressionState: QueensSpeechPose,
  sample: MutableQueensVisemeCueSample,
): boolean {
  assertQueensSpeechPose(expressionState);
  const cue = sampleQueensVisemeCueInto(track, atSample, sample);
  if (cue === undefined) return false;

  const evidence = cue.envelope * cue.strength * cue.confidence;
  if (!(evidence > 0)) return false;

  switch (cue.classId) {
    case QUEENS_VISEME_CUE_CLASS.BILABIAL_CLOSE:
      return moveOpeningDown(
        expressionState,
        CLOSED_OPENING,
        evidence * BILABIAL_CLOSE_BLEND,
      );

    case QUEENS_VISEME_CUE_CLASS.OPEN_A:
      return moveOpeningUp(
        expressionState,
        OPEN_A_OPENING,
        evidence * OPEN_A_BLEND,
      );

    case QUEENS_VISEME_CUE_CLASS.WIDE_EI:
      return moveMouthWidenUp(
        expressionState,
        WIDE_EI_MOUTH_WIDEN,
        evidence * WIDE_EI_BLEND,
      );

    case QUEENS_VISEME_CUE_CLASS.ROUND_OU: {
      const widthChanged = moveMouthWidenDown(
        expressionState,
        ROUND_OU_MOUTH_WIDEN,
        evidence * ROUND_OU_BLEND,
      );
      const openChanged = moveOpeningUp(
        expressionState,
        ROUND_OU_OPENING,
        evidence * ROUND_OU_OPEN_BLEND,
      );
      return widthChanged || openChanged;
    }
  }
  return false;
}

function moveOpeningDown(
  state: QueensSpeechPose,
  target: number,
  blend: number,
): boolean {
  const current = finiteOrZero(state.opening);
  if (current <= target) return false;
  state.opening = Math.fround(current + (target - current) * blend);
  return true;
}

function moveOpeningUp(
  state: QueensSpeechPose,
  target: number,
  blend: number,
): boolean {
  const current = finiteOrZero(state.opening);
  if (current >= target) return false;
  state.opening = Math.fround(current + (target - current) * blend);
  return true;
}

function moveMouthWidenUp(
  state: QueensSpeechPose,
  target: number,
  blend: number,
): boolean {
  const current = finiteOrZero(state.width);
  if (current >= target) return false;
  state.width = Math.fround(current + (target - current) * blend);
  return true;
}

function moveMouthWidenDown(
  state: QueensSpeechPose,
  target: number,
  blend: number,
): boolean {
  const current = finiteOrZero(state.width);
  if (current <= target) return false;
  state.width = Math.fround(current + (target - current) * blend);
  return true;
}

function finiteOrZero(value: number | undefined): number {
  return Number.isFinite(value) ? Number(value) : 0;
}
