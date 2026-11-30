import type { PhoneticArticulationPlan } from "./phonetic-articulation-plan.js";
import { VISUAL_CLASS, type VisualClass } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";

// The complete phrase is available before playback. A symmetric, finite
// support lets neighbouring phones share the mouth without delaying audio.
// Brief gestures undershoot their isolated target; sustained phones retain it.
const SUPPORT_RADIUS_SAMPLES = 1_280; // 80 ms, canonical 16 kHz clock

export interface DurationCoarticulationSupport {
  readonly widthStarts?: Uint32Array;
  readonly widthEnds?: Uint32Array;
  readonly starts: Uint32Array;
  readonly ends: Uint32Array;
  readonly radiusSamples?: number;
  /** Optional bounded morphology support for short measured gestures. Contact
   * and tongue channels keep radiusSamples; all acoustic anchors stay fixed. */
  readonly minimumMorphologyRadiusSamples?: number;
}

/** Preserve rounding through the release of a short /p ɥ i/ gesture.
 * Only a visual width boundary moves; acoustic spans and other articulators
 * retain their existing support. Stops, pauses and unrelated vowels are exact. */
export function withRoundedGlideRelease(
  plan: PhoneticArticulationPlan, support: DurationCoarticulationSupport,
): DurationCoarticulationSupport {
  let widthStarts: Uint32Array | undefined, widthEnds: Uint32Array | undefined;
  for (let i = 1; i + 1 < plan.segmentCount; i++) {
    const symbol = plan.visualPhoneSymbols?.[i] ?? plan.phoneSymbols?.[i];
    if (symbol !== "ɥ" || plan.classIds[i - 1] !== VISUAL_CLASS.BILABIAL_CLOSE || plan.phoneSymbols?.[i + 1] !== "i") continue;
    if (support.starts[i]! > support.ends[i - 1]! || support.starts[i + 1]! > support.ends[i]!) continue;
    const start = plan.acousticStartSamples?.[i], end = plan.acousticEndSamples?.[i];
    const nextStart = plan.acousticStartSamples?.[i + 1];
    if (start === undefined || end === undefined || nextStart === undefined || end - start > 640 || nextStart - end > 960) continue;
    const extension = Math.min(192, Math.floor((support.ends[i + 1]! - support.starts[i + 1]!) / 3));
    if (extension <= 0) continue;
    widthStarts ??= support.starts.slice(); widthEnds ??= support.ends.slice();
    widthEnds[i] = widthEnds[i]! + extension;
    widthStarts[i + 1] = widthStarts[i + 1]! + extension;
  }
  return widthStarts && widthEnds ? {...support, widthStarts, widthEnds} : support;
}

type PoseWriter = (
  classId: VisualClass, weight: number, energy: number, output: Float32Array,
  segmentIndex?: number,
) => void;

/** Extend only connected word gaps; measured phone anchors stay untouched. */
export function createDurationCoarticulationSupport(
  plan: PhoneticArticulationPlan,
  maximumConnectedGapSamples: number,
  radiusSamples = SUPPORT_RADIUS_SAMPLES,
  minimumMorphologyRadiusSamples = radiusSamples,
): DurationCoarticulationSupport {
  if (!Number.isSafeInteger(radiusSamples) || radiusSamples <= 0) {
    throw new RangeError("Coarticulation radius must be a positive integer sample count");
  }
  if (!Number.isSafeInteger(minimumMorphologyRadiusSamples) ||
      minimumMorphologyRadiusSamples <= 0 || minimumMorphologyRadiusSamples > radiusSamples) {
    throw new RangeError("Morphology support must be positive and no wider than contact support");
  }
  const starts = plan.startSamples.slice();
  const ends = plan.endSamples.slice();
  for (let index = 1; index < plan.segmentCount; index++) {
    const previousEnd = ends[index - 1]!;
    const nextStart = starts[index]!;
    const gap = nextStart - previousEnd;
    if (gap > 0 && gap <= maximumConnectedGapSamples &&
        plan.classIds[index - 1] !== VISUAL_CLASS.NEUTRAL &&
        plan.classIds[index] !== VISUAL_CLASS.NEUTRAL) {
      const midpoint = Math.round((previousEnd + nextStart) / 2);
      ends[index - 1] = midpoint;
      starts[index] = midpoint;
    }
  }
  return { starts, ends, radiusSamples, minimumMorphologyRadiusSamples };
}

/**
 * Compile a convex mixture of neighbouring phonetic targets on the audio clock.
 * The integrated compact kernel is C2, non-negative and sums to one over a
 * connected phrase. No per-frame history, resampling taps or speed change.
 * Exact bilabial seals and authoritative pause/end gates are applied separately.
 */
export function writeDurationCoarticulatedPose(
  plan: PhoneticArticulationPlan,
  support: DurationCoarticulationSupport,
  atSample: number,
  energy: number,
  writeTarget: PoseWriter,
  output: Float32Array,
  scratch: Float32Array,
): boolean {
  writeTarget(VISUAL_CLASS.NEUTRAL, 1, energy, output);
  const neutralWidth = output[0]!, neutralCorner = output[1]!;
  const neutralOpen = output[2]!, neutralStretch = output[3]!;
  let width = neutralWidth, corner = neutralCorner;
  let opening = neutralOpen, stretch = neutralStretch;
  let active = false;
  let labiodental = 0, tongueTip = 0;

  const radius = support.radiusSamples ?? SUPPORT_RADIUS_SAMPLES;
  const left = atSample - radius;
  const right = atSample + radius;
  let low = 0, high = plan.segmentCount;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((support.widthEnds ?? support.ends)[middle]! <= left) low = middle + 1;
    else high = middle;
  }
  // A common radius at each sample retains a convex partition of the targets.
  // Only short, non-labial gestures narrow it. Compact C2 bumps enter and leave
  // smoothly, with no target amplification or sampling-history dependence.
  let narrowing = 0;
  const minimumRadius = support.minimumMorphologyRadiusSamples ?? radius;
  if (minimumRadius < radius) {
    for (let index = low; index < plan.segmentCount && support.starts[index]! < right; index++) {
      const id = plan.classIds[index];
      if (id === VISUAL_CLASS.NEUTRAL || id === VISUAL_CLASS.BILABIAL_CLOSE) continue;
      const duration = support.ends[index]! - support.starts[index]!;
      const strength = Math.max(0, Math.min(1, (radius * 4 / 3 - duration) / radius));
      const centre = (support.starts[index]! + support.ends[index]!) / 2;
      const distance = (atSample - centre) / (radius + duration / 2);
      const bump = Math.abs(distance) >= 1 ? 0 : (1 - distance * distance) ** 3;
      narrowing = 1 - (1 - narrowing) * (1 - strength * bump);
    }
  }
  const morphologyRadius = radius + (minimumRadius - radius) * narrowing;
  for (let index = low; index < plan.segmentCount && support.starts[index]! < right; index++) {
    const classId = plan.classIds[index]! as VisualClass;
    if (classId === VISUAL_CLASS.NEUTRAL) continue;
    const weight = compactKernelIntegral((support.ends[index]! - atSample) / radius) -
      compactKernelIntegral((support.starts[index]! - atSample) / radius);
    const widthWeight = support.widthStarts && support.widthEnds
      ? compactKernelIntegral((support.widthEnds[index]! - atSample) / morphologyRadius) -
        compactKernelIntegral((support.widthStarts[index]! - atSample) / morphologyRadius)
      : -1;
    if (weight <= 0 && widthWeight <= 0) continue;
    const morphologyWeight = morphologyRadius === radius ? weight
      : compactKernelIntegral((support.ends[index]! - atSample) / morphologyRadius) -
        compactKernelIntegral((support.starts[index]! - atSample) / morphologyRadius);
    active = true;
    writeTarget(classId, plan.weights[index]!, energy, scratch, index);
    width += (scratch[0]! - neutralWidth) * (widthWeight < 0 ? morphologyWeight : widthWeight);
    corner += (scratch[1]! - neutralCorner) * morphologyWeight;
    opening += (scratch[2]! - neutralOpen) * morphologyWeight;
    stretch += (scratch[3]! - neutralStretch) * morphologyWeight;
    if (output.length > 4) {
      labiodental += (scratch[4] ?? 0) * weight;
      tongueTip += (scratch[5] ?? 0) * weight;
    }
  }
  output[0] = width;
  output[1] = corner;
  output[2] = opening;
  output[3] = stretch;
  if (output.length > 4) {
    output[4] = labiodental;
    output[5] = tongueTip;
  }
  return !active;
}

// Integral of 15/16 * (1 - x²)² on [-1, 1], with exact support boundaries.
function compactKernelIntegral(x: number): number {
  if (x <= -1) return 0;
  if (x >= 1) return 1;
  const square = x * x;
  return 0.5 + x * (15 + square * (-10 + 3 * square)) / 16;
}
