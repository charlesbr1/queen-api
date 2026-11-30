/** Stable visual classes used before audio alignment. */
export const VISUAL_CLASS = Object.freeze({
  NEUTRAL: 0,
  BILABIAL_CLOSE: 1,
  OPEN_A: 2,
  WIDE_EI: 3,
  ROUND_OU: 4,
  CONSONANT: 5,
  LABIODENTAL_FV: 6,
  DENTAL_ALVEOLAR: 7,
  POSTALVEOLAR: 8,
  VELAR_R: 9,
  SIBILANT_SZ: 10,
  RHOTIC: 11,
  PALATAL_GLIDE: 12,
  LABIAL_GLIDE: 13,
  OPEN_MID: 14,
  ROUND_FRONT: 15,
  SCHWA: 16,
  ENGLISH_R: 17,
  BILABIAL_APPROXIMANT: 18,
} as const);

export type VisualClass =
  (typeof VISUAL_CLASS)[keyof typeof VISUAL_CLASS];

export interface PronunciationToken {
  readonly kind: "word" | "boundary";
  readonly value: string;
  /** UTF-16 offsets into the original transcript. */
  readonly sourceStart: number;
  readonly sourceEnd: number;
}

export interface NormalizedTranscript {
  readonly text: string;
  readonly tokens: readonly PronunciationToken[];
}

export interface VisualPronunciationSegment {
  readonly classId: VisualClass;
  /** Index in `tokens`, stable even when a number expands into several words. */
  readonly tokenIndex: number;
  /** UTF-16 offsets into the original, unnormalized transcript. */
  readonly sourceStart: number;
  readonly sourceEnd: number;
  /** Relative timing prior; the audio aligner remains authoritative. */
  readonly relativeDuration: number;
  /** Visual salience/correction prior in [0, 1]. */
  readonly weight: number;
}

export interface VisualPronunciation {
  readonly normalizedText: string;
  readonly tokens: readonly PronunciationToken[];
  readonly segments: readonly VisualPronunciationSegment[];
  readonly totalRelativeDuration: number;
}
