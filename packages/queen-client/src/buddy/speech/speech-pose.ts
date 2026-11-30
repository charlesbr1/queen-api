/** Morphology in calibrated articulation units; opening increases outward. */
export interface QueensSpeechPose {
  width: number;
  cornerY: number;
  opening: number;
  stretchY: number;
  /** Rest uses the neutral face calibration, independently of labial closure. */
  rest: boolean;
  /** Drives idle motion; an anticipated pose can still have idle activity. */
  activity: "idle" | "speaking";
  source: "static" | "timeline";
  /** Labial seal sampled on the audible clock, independently of pose lead. */
  closure: number;
  /** Lower-lip contact with upper incisors, [0,1]; absent means zero. */
  labiodental?: number;
  /** Tongue-tip elevation toward the alveolar region, [0,1]; absent means zero. */
  tongueTip?: number;
  /** Independent jaw opening, [0,1]; absent couples the jaw to lip opening. */
  jawOpening?: number | undefined;
  /** Rounding intensity through a bilabial seal, [0,1]. Presence, including zero,
   * also preserves bounded positive width. Absence disables both preparations. */
  labialRounding?: number | undefined;
}

export const QUEENS_SPEECH_MORPHOLOGY = Object.freeze([
  "width", "cornerY", "opening", "stretchY",
] as const);
export const QUEENS_SPEECH_REST_MORPHOLOGY = Object.freeze([0, 0, -0.1, 0] as const);
export const QUEENS_SPEECH_ARTICULATORS = Object.freeze([
  "labiodental", "tongueTip",
] as const);
export const QUEENS_REST_SPEECH_POSE: Readonly<QueensSpeechPose> = Object.freeze({
  width: 0, cornerY: 0, opening: Math.fround(-0.1), stretchY: 0,
  rest: true, activity: "idle", source: "static", closure: 0,
});

/** Allocate once per owner; presentation subsequently updates this same pose. */
export function createQueensSpeechPose(
  values: Partial<QueensSpeechPose> = {},
): QueensSpeechPose {
  return { ...QUEENS_REST_SPEECH_POSE, ...values };
}

export function writeQueensRestSpeechPose(output: QueensSpeechPose): QueensSpeechPose {
  output.width = 0;
  output.cornerY = 0;
  output.opening = Math.fround(-0.1);
  output.stretchY = 0;
  output.rest = true;
  output.activity = "idle";
  output.closure = 0;
  output.labiodental = 0;
  output.tongueTip = 0;
  output.jawOpening = undefined;
  output.labialRounding = undefined;
  return output;
}

/** Copy owned storage without introducing a new floating-point rounding point. */
export function copyQueensSpeechPose(output: QueensSpeechPose, input: Readonly<QueensSpeechPose>): void {
  output.width = input.width;
  output.cornerY = input.cornerY;
  output.opening = input.opening;
  output.stretchY = input.stretchY;
  output.rest = input.rest;
  output.activity = input.activity;
  output.source = input.source;
  output.closure = input.closure;
  output.labiodental = input.labiodental ?? 0;
  output.tongueTip = input.tongueTip ?? 0;
  output.jawOpening = input.jawOpening;
  output.labialRounding = input.labialRounding;
}

/** Attenuate articulation in owned storage without changing its activity. */
export function blendQueensMouthTowardNeutral(output: QueensSpeechPose, gain: number): void {
  for (let channel = 0; channel < QUEENS_SPEECH_MORPHOLOGY.length; channel++) {
    const neutral = QUEENS_SPEECH_REST_MORPHOLOGY[channel]!;
    const field = QUEENS_SPEECH_MORPHOLOGY[channel]!;
    output[field] = Math.fround(gain <= 0 ? neutral : neutral + (output[field] - neutral) * gain);
  }
  for (const field of QUEENS_SPEECH_ARTICULATORS) {
    output[field] = Math.fround(gain <= 0 ? 0 : (output[field] ?? 0) * gain);
  }
  if (output.jawOpening !== undefined) {
    output.jawOpening = Math.fround(gain <= 0 ? 0 : output.jawOpening * gain);
  }
  if (output.labialRounding !== undefined) {
    output.labialRounding = gain <= 0 ? 0 : output.labialRounding * gain;
  }
}

export function assertQueensSpeechPose(value: unknown): asserts value is QueensSpeechPose {
  if (typeof value !== "object" || value === null) throw new TypeError("Speech pose storage is invalid");
  const pose = value as QueensSpeechPose;
  for (let index = 0; index < QUEENS_SPEECH_MORPHOLOGY.length; index++) {
    if (typeof pose[QUEENS_SPEECH_MORPHOLOGY[index]!] !== "number") throw new TypeError("Speech pose storage is invalid");
  }
  if (typeof pose.rest !== "boolean" || typeof pose.closure !== "number"
    || (pose.activity !== "idle" && pose.activity !== "speaking")
    || (pose.source !== "static" && pose.source !== "timeline")) {
    throw new TypeError("Speech pose storage is invalid");
  }
  for (const field of QUEENS_SPEECH_ARTICULATORS) {
    const value = pose[field];
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
      throw new TypeError("Speech pose articulator storage is invalid");
    }
  }
  if (pose.jawOpening !== undefined && (!Number.isFinite(pose.jawOpening) || pose.jawOpening < 0 || pose.jawOpening > 1)) {
    throw new TypeError("Speech jaw storage is invalid");
  }
  if (pose.labialRounding !== undefined && (!Number.isFinite(pose.labialRounding) || pose.labialRounding < 0 || pose.labialRounding > 1)) {
    throw new TypeError("Speech labial rounding storage is invalid");
  }
}

/** Coerce a complete control message before replacing the owned pose. */
export function readQueensSpeechPoseInto(output: QueensSpeechPose, value: unknown): void {
  if (typeof value !== "object" || value === null) throw new TypeError("Speech pose must be an object");
  const input = value as QueensSpeechPose;
  const { rest, activity, source } = input;
  if (typeof rest !== "boolean" || (activity !== "idle" && activity !== "speaking")
    || (source !== "static" && source !== "timeline")) {
    throw new TypeError("Speech pose state is invalid");
  }
  const width = Math.fround(finiteField(input.width));
  const cornerY = Math.fround(finiteField(input.cornerY));
  // Opening is a signed displacement and retains its Float64 precision.
  const opening = finiteField(input.opening);
  const stretchY = Math.fround(finiteField(input.stretchY));
  const closure = finiteField(input.closure);
  const labiodental = Math.fround(Math.max(0, Math.min(1, finiteField(input.labiodental))));
  const tongueTip = Math.fround(Math.max(0, Math.min(1, finiteField(input.tongueTip))));
  output.width = width;
  output.cornerY = cornerY;
  output.opening = opening;
  output.stretchY = stretchY;
  output.closure = closure;
  output.labiodental = labiodental;
  output.tongueTip = tongueTip;
  output.jawOpening = input.jawOpening === undefined ? undefined
    : Math.max(0, Math.min(1, finiteField(input.jawOpening)));
  output.labialRounding = input.labialRounding === undefined ? undefined
    : Math.max(0, Math.min(1, finiteField(input.labialRounding)));
  output.rest = rest;
  output.activity = activity;
  output.source = source;
}

function finiteField(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

/** Resolve rest only after interpolation and audio-clock envelopes have run. */
export function finishQueensTimelinePose(output: QueensSpeechPose): void {
  output.source = "timeline";
  // Keep canonical lip-rest and closure ownership independent of the jaw
  // sidecar. The renderer suppresses jaw accompaniment at genuine rest.
  output.rest = output.activity === "idle" && output.width === 0 && output.cornerY === 0
    && output.opening === Math.fround(-0.1) && output.stretchY === 0
    && (output.labiodental ?? 0) === 0 && (output.tongueTip ?? 0) === 0;
}
