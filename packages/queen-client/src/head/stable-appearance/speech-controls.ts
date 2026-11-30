import {blendStableSpeechSmileHead} from './speech-smile.js';
import {
  QUEENS_HEAD_MOTION_CHANNEL_7,
  QUEENS_HEAD_MOTION_CHANNEL_8,
  QUEENS_HEAD_MOTION_CHANNEL_9,
  QUEENS_HEAD_MOTION_CHANNEL_10,
} from '@cercle/queen-commons/internal/buddy/motion/queens-motion-layout';
import type { QueensSpeechPose } from '../../buddy/speech/speech-pose.js';
import type { QueensStablePortraitControls } from '../queens-stable-portrait.js';

const CLOSED_MOUTH_OPENING = -0.16;
const ARTICULATION_REST_CLOSURE = Math.fround(0.1);
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.min(maximum, Math.max(minimum, value));
const finite = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

export interface StableSpeechArticulation {
  readonly speechOpening: number;
  readonly speechWidth: number;
  readonly mouthCorner: number;
  readonly mouthStretch: number;
}

export interface StableSpeechRefinement {
  readonly spreadOpening: number;
  readonly labiodentalGain: number;
  readonly vowels?: {
    readonly pucker: number;
    readonly roundedOpening: number;
    readonly roundedJaw: number;
    readonly spread: number;
    readonly stretch: number;
  };
}

const unitSmooth = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

function shapeVowels(pose: QueensSpeechPose, roundingGain: number, vowels: NonNullable<StableSpeechRefinement["vowels"]>): void {
  const seal = clamp(pose.closure, 0, 1);
  const voicedShape = unitSmooth((pose.opening - .026) / .14) * (1 - seal)
    * (1 - (pose.labiodental ?? 0)) * (1 - .85 * (pose.tongueTip ?? 0));
  const round = unitSmooth((-pose.width - .095) / .165) * voicedShape;
  const spread = unitSmooth((pose.width - .15) / .25) * voicedShape;
  if (round > 0) {
    const height = 1 + .8 * unitSmooth((pose.opening - .23) / .17);
    const headroom = 1 - unitSmooth((pose.opening - .51) / .26);
    pose.width = Math.max(Math.min(-.48, pose.width), pose.width - (vowels.pucker - pose.width * roundingGain) * round);
    pose.opening += vowels.roundedOpening * height * headroom * round;
    if (pose.jawOpening !== undefined) pose.jawOpening = Math.min(1, pose.jawOpening + vowels.roundedJaw * round);
  }
  if (spread > 0) {
    pose.width += vowels.spread * pose.width * spread;
    pose.stretchY += vowels.stretch * spread;
    pose.cornerY += .20 * vowels.stretch * spread;
  }
}

/** Refine timeline contacts and apply the loaded portrait's calibration. */
export function shapeStableSpeechPose(pose: QueensSpeechPose, roundingGain: number, refinement?: StableSpeechRefinement): void {
  if (pose.rest || pose.source !== 'timeline') return;
  const round = -pose.width;
  if (refinement?.vowels) {
    shapeVowels(pose, roundingGain, refinement.vowels);
  } else if (round > .12 && roundingGain > 0) {
    const onset = clamp((round - .12) / .14, 0, 1);
    const extra = round * roundingGain * onset * onset * (3 - 2 * onset) * (1 - pose.closure);
    pose.width = Math.max(Math.min(-.43, pose.width), pose.width - extra);
  }
  if (pose.labiodental) {
    const gain = refinement?.labiodentalGain ?? 0;
    const contact = 1 - (1 - pose.labiodental) ** (1.6 + gain);
    const lift = contact * contact;
    pose.labiodental = contact;
    pose.opening -= Math.min(Math.max(0, pose.opening + .10), (.10 + .10 * gain) * lift);
    if (pose.jawOpening !== undefined) pose.jawOpening = Math.max(0, pose.jawOpening - .035 * lift);
  }
  if (refinement?.spreadOpening && pose.closure > 0 && pose.closure < 1 && pose.opening > .10 && pose.width > .08) {
    const spread = unitSmooth((pose.width - .08) / .24);
    const opening = unitSmooth((pose.opening - .10) / .12) * (1 - unitSmooth((pose.opening - .32) / .20));
    // Help the brief vowel that borders a seal without opening sustained /i/ or /e/ further.
    const contact = unitSmooth(pose.closure / .13) * (1 - pose.closure);
    pose.opening += refinement.spreadOpening * spread * opening * contact * (1 - (pose.labiodental ?? 0));
  }
}

/** Final articulation units, matching PortraitFaceAdapter exactly. In
 * particular, a seal removes speech but retains the authored attitude, and
 * closes the mouth to -0.16. No texture calibration belongs in this step.
 * Expressive targets can exceed the stable renderer's narrower domain; they
 * are bounded separately at that renderer's boundary.
 */
export function composeStableSpeechArticulation(
  head: ArrayLike<unknown>,
  pose: Readonly<QueensSpeechPose>,
  output: { -readonly [K in keyof StableSpeechArticulation]: StableSpeechArticulation[K] } = { speechOpening: 0, speechWidth: 0, mouthCorner: 0, mouthStretch: 0 },
): StableSpeechArticulation {
  const widen = finite(head[QUEENS_HEAD_MOTION_CHANNEL_8]);
  const corner = finite(head[QUEENS_HEAD_MOTION_CHANNEL_9]);
  const open = finite(head[QUEENS_HEAD_MOTION_CHANNEL_7]);
  const stretch = finite(head[QUEENS_HEAD_MOTION_CHANNEL_10]);
  const neutral = pose.rest;
  const timeline = pose.source === 'timeline';
  let width = clamp(2 * ((neutral ? 0 : finite(pose.width)) + widen), -1, 1);
  let vertical = (neutral ? 0 : finite(pose.cornerY)) + corner;
  let lipStretch = clamp((neutral ? 0 : finite(pose.stretchY)) + stretch, 0, 1);
  let opening = CLOSED_MOUTH_OPENING;

  if (!neutral) {
    const closure = clamp(finite(pose.closure), 0, 1);
    let authoredClosure = -finite(pose.opening);
    if (timeline && authoredClosure > 0 && authoredClosure <= ARTICULATION_REST_CLOSURE) {
      authoredClosure *= -CLOSED_MOUTH_OPENING / ARTICULATION_REST_CLOSURE;
    }
    opening = clamp(open - authoredClosure, timeline ? CLOSED_MOUTH_OPENING : 0, 1);
    if (closure === 1) {
      width = 2 * widen;
      vertical = corner;
      lipStretch = stretch;
      opening = CLOSED_MOUTH_OPENING;
    } else if (closure > 0) {
      width += (2 * widen - width) * closure;
      vertical += (corner - vertical) * closure;
      lipStretch += (stretch - lipStretch) * closure;
      opening += (CLOSED_MOUTH_OPENING - opening) * closure;
    }
  }
  output.speechOpening = opening; output.speechWidth = width; output.mouthCorner = vertical; output.mouthStretch = lipStretch;
  return output;
}

/** Preserve the calibrated native-texture reveal, independently of the
 * canonical geometry opening. This cap must never limit jaw/cheek motion.
 */
export function stableSpeechTextureAmount(pose: Readonly<QueensSpeechPose>): number {
  return pose.rest ? 0 : Math.min(.45, Math.max(0, finite(pose.opening)) * 1.25)
    * (1 - clamp(finite(pose.closure), 0, 1));
}

/** Neutral speech retains a little lip contact near the corners. Authored
 * smiles and rounded vowels own their shape; this residual recedes smoothly.
 * These are articulation weights, not a fixed percentage of mouth width. */
export function stableSpeechContact(head:ArrayLike<unknown>,pose:Readonly<QueensSpeechPose>):number {
  if(pose.rest||finite(pose.opening)<=0)return 0;
  const smooth=(v:number)=>{const t=clamp(v,0,1);return t*t*(3-2*t);};
  const smile=smooth(Math.max(finite(head[8])/.18,finite(head[9])/.20));
  const round=smooth(-finite(pose.width)/.30),spread=smooth(finite(pose.width)/.30);
  return (1-clamp(finite(pose.closure),0,1))*(1-smile)*(1-.75*round)*(1-.35*spread);
}

/** Adapt the original engine's channels once, at the measured renderer's
 * boundary. Unsupported angular/expression extremes are explicitly bounded.
 * speechWidth owns width deformation; the local width patch is disabled.
 * Small phonetic corner/stretch residuals accompany the calibrated basis;
 * explicit attitude offsets retain ownership of smiling and expression.
 */
export function composeStablePortraitControls(
  head: ArrayLike<unknown>,
  pose: Readonly<QueensSpeechPose>,
  angularLimits: Readonly<{yaw:number;pitch:number}> = {yaw:9,pitch:9},
  independentAxes = false,
  preserveSpeechSmile = false,
  output: { -readonly [K in keyof QueensStablePortraitControls]: QueensStablePortraitControls[K] } = { yaw: 0, pitch: 0, jawOpen: 0, blink: 0 },
  articulation: StableSpeechArticulation = { speechOpening: 0, speechWidth: 0, mouthCorner: 0, mouthStretch: 0 },
  smileHead?: Float64Array,
  smileGains?: { width:number; corners:number },
): QueensStablePortraitControls {
  if (!Number.isFinite(angularLimits.yaw) || !Number.isFinite(angularLimits.pitch) || angularLimits.yaw <= 0 || angularLimits.yaw > 24 || angularLimits.pitch <= 0 || angularLimits.pitch > 24) {
    throw new RangeError('Invalid portrait angular limits');
  }
  const speechContact=stableSpeechContact(head,pose);
  if(preserveSpeechSmile)head=blendStableSpeechSmileHead(head,pose,smileHead,smileGains);
  composeStableSpeechArticulation(head, pose, articulation);
  const yaw = finite(head[3]), pitch = finite(head[4]);
  const angularScale = Math.max(1, (Math.abs(yaw) + Math.abs(pitch) * angularLimits.yaw / angularLimits.pitch) / angularLimits.yaw);

  output.yaw = independentAxes ? clamp(-yaw / angularLimits.yaw, -1, 1) : -yaw / angularLimits.yaw / angularScale;
  output.pitch = independentAxes ? clamp(pitch / angularLimits.pitch, -1, 1) : pitch / angularLimits.pitch / angularScale;
  output.blink = clamp(finite(head[0]), 0, 1);
  output.jawOpen = stableSpeechTextureAmount(pose);
  output.speechOpening = articulation.speechOpening;
  output.speechWidth = clamp(articulation.speechWidth, -1, 1);
  const articulatorGain=pose.rest?0:1-clamp(finite(pose.closure),0,1);
  output.speechContact = speechContact;
  output.speechLabiodental = clamp(finite(pose.labiodental),0,1)*articulatorGain;
  output.speechTongueTip = clamp(finite(pose.tongueTip),0,1)*articulatorGain;
  const round=clamp(-finite(pose.width)/.34,0,1);
  output.speechProtrusion=.35*round*articulatorGain*clamp(articulation.speechOpening/.25,0,1);
  // A seal closes the aperture without erasing preparation for a rounded vowel.
  // The optional French timeline hint follows the existing pose and pause gates.
  // Retain only a bounded part of it; do not alter the canonical adapter or jaw.
  const sealedRound=pose.rest ? 0 : clamp(finite(pose.labialRounding),0,1);
  const seal=clamp(finite(pose.closure),0,1);
  output.speechWidth=clamp(output.speechWidth-Math.min(.14,.68*.45*sealedRound)*seal,-1,1);
  output.speechProtrusion+=.10*sealedRound*seal;
  // A present French preparation hint also retains bounded positive width.
  const sealedSpread=pose.rest||pose.labialRounding===undefined?0:Math.min(.14,.90*Math.max(0,finite(pose.width)));
  output.speechWidth=clamp(output.speechWidth+sealedSpread*seal,-1,1);
  // Labial stops can close the lips while the jaw continues its smaller,
  // slower gesture. Pause/end gates already own the independent pose value.
  output.speechJaw=pose.rest ? 0 : pose.jawOpening === undefined
    ? clamp(articulation.speechOpening,0,1)*(1-.35*round)
    : clamp(finite(pose.jawOpening),0,1);
  output.mouthWidth = 0;
  output.mouthCorner = clamp(finite(head[9]) * 2 + .20*finite(pose.cornerY)*articulatorGain, -1, 1);
  output.mouthStretch = clamp(finite(head[10]) + .25*finite(pose.stretchY)*articulatorGain, 0, 1);
  output.eyeHorizontal = clamp(finite(head[1]) * 2.5, -1, 1);
  output.eyeVertical = clamp(finite(head[2]) * 1.3, -1, 1);
  output.roll = clamp(finite(head[5]) / 6, -1, 1);
  output.brow = clamp(finite(head[6]), -1, 1);
  output.winkLeft = clamp(finite(head[15]), 0, 1);
  output.winkRight = clamp(finite(head[16]), 0, 1);
  output.mouthCornerLeft = clamp(finite(head[17]), -1, 1);
  output.mouthCornerRight = clamp(finite(head[18]), -1, 1);
  return output;
}
