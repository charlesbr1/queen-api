import {
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";

export const QUEENS_VISEME_CUE_STRIDE = 5 as const;

/** Stable protocol identifiers. Zero is deliberately reserved for no cue. */
export const QUEENS_VISEME_CUE_CLASS = Object.freeze({
  BILABIAL_CLOSE: 1,
  OPEN_A: 2,
  WIDE_EI: 3,
  ROUND_OU: 4,
} as const);

export type QueensVisemeCueClass =
  (typeof QUEENS_VISEME_CUE_CLASS)[keyof typeof QUEENS_VISEME_CUE_CLASS];

/**
 * Compact viseme-correction sidecar on the absolute 16 kHz speech clock.
 *
 * Each cue occupies five uint32 values:
 * [start, attackEnd, releaseStart, end, packed]. Intervals are half-open,
 * [start, end), so adjacent cues are unambiguous. `packed` uses bits 0..3 for
 * the class, 4..11 for strength, 12..19 for confidence and leaves 20..31 zero.
 */
export type QueensVisemeCueTrack = Uint32Array;

/** Caller-owned output for the allocation-free sampling path. */
export interface MutableQueensVisemeCueSample {
  /** Zero when no cue owns the requested sample. */
  classId: QueensVisemeCueClass | 0;
  /** C1 attack/hold/release envelope in [0, 1]. */
  envelope: number;
  /** Packed strength normalized from uint8 to [0, 1]. */
  strength: number;
  /** Packed confidence normalized from uint8 to [0, 1]. */
  confidence: number;
}

const CLASS_MASK = 0x0f;
const STRENGTH_SHIFT = 4;
const CONFIDENCE_SHIFT = 12;
const BYTE_MASK = 0xff;
const RESERVED_BITS_MASK = 0xfff0_0000;
const UINT8_SCALE = 1 / 0xff;

/** Pack one cue's metadata while preserving the reserved-zero invariant. */
export function packQueensVisemeCueMetadata(
  classId: QueensVisemeCueClass,
  strength: number,
  confidence: number,
): number {
  assertVisemeClass(classId);
  assertUint8(strength, "viseme strength");
  assertUint8(confidence, "viseme confidence");
  return (
    classId |
    (strength << STRENGTH_SHIFT) |
    (confidence << CONFIDENCE_SHIFT)
  ) >>> 0;
}

/** Validate a complete sidecar once at its protocol boundary. */
export function assertQueensVisemeCueTrack(
  value: unknown,
  startSample: SpeechSampleTime,
  endSample: SpeechSampleTime,
): asserts value is QueensVisemeCueTrack {
  const lowerBound = speechSampleTime(startSample);
  const upperBound = speechSampleTime(endSample);
  if (upperBound < lowerBound) {
    throw new RangeError("viseme cue bounds must be ordered");
  }
  if (
    !(value instanceof Uint32Array) ||
    !(value.buffer instanceof ArrayBuffer) ||
    value.byteOffset !== 0 ||
    value.byteLength !== value.buffer.byteLength ||
    value.length % QUEENS_VISEME_CUE_STRIDE !== 0
  ) {
    throw new TypeError(
      "viseme cue track must be an exact Uint32Array of five-value cues",
    );
  }

  let previousEnd = lowerBound;
  for (
    let offset = 0;
    offset < value.length;
    offset += QUEENS_VISEME_CUE_STRIDE
  ) {
    const start = value[offset]!;
    const attackEnd = value[offset + 1]!;
    const releaseStart = value[offset + 2]!;
    const end = value[offset + 3]!;
    const packed = value[offset + 4]!;
    if (
      start < previousEnd ||
      start > attackEnd ||
      attackEnd > releaseStart ||
      releaseStart >= end ||
      end > upperBound
    ) {
      throw new RangeError(
        "viseme cues must be ordered, disjoint and bounded",
      );
    }
    if ((packed & RESERVED_BITS_MASK) !== 0) {
      throw new RangeError("viseme cue reserved bits must be zero");
    }
    assertVisemeClass(packed & CLASS_MASK);
    previousEnd = speechSampleTime(end);
  }
}

/** Authoritative bilabial gestures may overlap during coarticulation. Their
 * plateaux remain ordered and bounded; external corrective cues stay disjoint. */
export function assertQueensBilabialClosureTrack(
  value: unknown,
  startSample: SpeechSampleTime,
  endSample: SpeechSampleTime,
): asserts value is QueensVisemeCueTrack {
  const lower = speechSampleTime(startSample), upper = speechSampleTime(endSample);
  if (upper < lower || !(value instanceof Uint32Array) ||
      !(value.buffer instanceof ArrayBuffer) || value.byteOffset !== 0 ||
      value.byteLength !== value.buffer.byteLength || value.length % QUEENS_VISEME_CUE_STRIDE !== 0) {
    throw new TypeError("bilabial gestures require a complete bounded Uint32Array");
  }
  let previousStart = lower;
  for (let offset = 0; offset < value.length; offset += QUEENS_VISEME_CUE_STRIDE) {
    const start = value[offset]!, attackEnd = value[offset + 1]!, releaseStart = value[offset + 2]!, end = value[offset + 3]!;
    if (start < previousStart || start > attackEnd || attackEnd > releaseStart ||
        releaseStart >= end || end > upper || (value[offset + 4]! & RESERVED_BITS_MASK) !== 0) {
      throw new RangeError("bilabial gestures must be ordered and bounded");
    }
    if ((value[offset + 4]! & CLASS_MASK) !== QUEENS_VISEME_CUE_CLASS.BILABIAL_CLOSE) {
      throw new RangeError(
        "articulation closure track may contain only bilabial cues",
      );
    }
    previousStart = speechSampleTime(start);
  }
}

/** C1 union of finite lip-contact gestures. Overlap gives partial reopening,
 * not a shorter measured contact or an instantaneous opening/closing ramp.
 * Single gestures preserve the disjoint sampler's exact arithmetic. */
export function sampleQueensBilabialClosure(track: QueensVisemeCueTrack, atSample: SpeechSampleTime): number {
  speechSampleTime(atSample);
  let openness = 1, active = 0, last = 0;
  for (let offset = 0; offset < track.length; offset += QUEENS_VISEME_CUE_STRIDE) {
    const start = track[offset]!, attackEnd = track[offset + 1]!, releaseStart = track[offset + 2]!, end = track[offset + 3]!;
    if (atSample < start) break;
    if (atSample >= end) continue;
    const envelope = atSample < attackEnd
      ? smoothstep((atSample - start) / (attackEnd - start))
      : atSample <= releaseStart ? 1 : 1 - smoothstep((atSample - releaseStart) / (end - releaseStart));
    const packed = track[offset + 4]!;
    const strength = ((packed >>> STRENGTH_SHIFT) & BYTE_MASK) * UINT8_SCALE;
    const confidence = ((packed >>> CONFIDENCE_SHIFT) & BYTE_MASK) * UINT8_SCALE;
    last = envelope * strength * confidence;
    active++;
    openness *= 1 - last;
  }
  return active === 1 ? last : 1 - openness;
}

/**
 * Find and sample one cue with O(log n) lookup and no allocation.
 *
 * The exact caller-owned object is returned while a cue owns `atSample`.
 * Outside every half-open cue interval it is reset to the neutral state and
 * `undefined` is returned.
 */
export function sampleQueensVisemeCueInto(
  track: QueensVisemeCueTrack,
  atSample: SpeechSampleTime,
  output: MutableQueensVisemeCueSample,
): MutableQueensVisemeCueSample | undefined {
  speechSampleTime(atSample);

  let low = 0;
  let high = track.length / QUEENS_VISEME_CUE_STRIDE - 1;
  let match = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const start = track[middle * QUEENS_VISEME_CUE_STRIDE]!;
    if (start <= atSample) {
      match = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  if (match < 0) return clearSample(output);

  const offset = match * QUEENS_VISEME_CUE_STRIDE;
  const start = track[offset]!;
  const attackEnd = track[offset + 1]!;
  const releaseStart = track[offset + 2]!;
  const end = track[offset + 3]!;
  if (atSample >= end) return clearSample(output);

  const packed = track[offset + 4]!;
  output.classId = (packed & CLASS_MASK) as QueensVisemeCueClass;
  output.strength =
    ((packed >>> STRENGTH_SHIFT) & BYTE_MASK) * UINT8_SCALE;
  output.confidence =
    ((packed >>> CONFIDENCE_SHIFT) & BYTE_MASK) * UINT8_SCALE;
  if (start < attackEnd && atSample < attackEnd) {
    output.envelope = smoothstep(
      (atSample - start) / (attackEnd - start),
    );
  } else if (atSample <= releaseStart) {
    output.envelope = 1;
  } else {
    output.envelope = 1 - smoothstep(
      (atSample - releaseStart) / (end - releaseStart),
    );
  }
  return output;
}

function clearSample(
  output: MutableQueensVisemeCueSample,
): undefined {
  output.classId = 0;
  output.envelope = 0;
  output.strength = 0;
  output.confidence = 0;
  return undefined;
}

function assertVisemeClass(value: number): asserts value is QueensVisemeCueClass {
  if (
    !Number.isInteger(value) ||
    value < QUEENS_VISEME_CUE_CLASS.BILABIAL_CLOSE ||
    value > QUEENS_VISEME_CUE_CLASS.ROUND_OU
  ) {
    throw new RangeError("viseme class must be one of the four protocol classes");
  }
}

function assertUint8(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > BYTE_MASK) {
    throw new RangeError(`${label} must be an unsigned 8-bit integer`);
  }
}

function smoothstep(value: number): number {
  return value * value * (3 - 2 * value);
}
