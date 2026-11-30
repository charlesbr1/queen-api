import {
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import {
  assertQueensWordAlignment,
  type QueensAlignedPhone,
  type QueensWordAlignment,
} from "@cercle/queen-commons/internal/buddy/speech/word-alignment";
import {
  createFrenchVisualPronunciation,
  createFrenchVisualPronunciationFromPhonemes,
  frenchSpeechAlignmentKey,
  resolveFrenchPhone,
} from "./french-pronunciation.js";
import { VISUAL_CLASS, type VisualClass, type VisualPronunciation } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import { resolveQueensSpeechLanguage, type QueensSpeechLanguage } from "@cercle/queen-commons/internal/engine/speech/speech-language";
import { createTimedPhoneArticulationPlan } from "./timed-phone-articulation-plan.js";
import { resolveEnglishPhone, englishSpeechAlignmentKey } from "@cercle/queen-commons/internal/engine/speech/english-pronunciation";
import { resolvePortuguesePhone, portugueseSpeechAlignmentKey } from "@cercle/queen-commons/internal/engine/speech/portuguese-pronunciation";
import { resolveSpanishPhone, spanishSpeechAlignmentKey } from "@cercle/queen-commons/internal/engine/speech/spanish-pronunciation";
import { resolveItalianPhone, italianSpeechAlignmentKey } from "@cercle/queen-commons/internal/engine/speech/italian-pronunciation";
import { resolveGermanPhone, germanSpeechAlignmentKey } from "@cercle/queen-commons/internal/engine/speech/german-pronunciation";
import { resolveIpaVisualPhone } from "@cercle/queen-commons/internal/engine/speech/ipa-visual-phone";
import { alignmentTextIdentity } from "./alignment-text-identity.js";

const TIMED_PRONUNCIATIONS = Object.freeze({
  en: { name: "English", alignmentKey: englishSpeechAlignmentKey, resolvePhone: resolveEnglishPhone },
  "pt-BR": { name: "Brazilian Portuguese", alignmentKey: portugueseSpeechAlignmentKey, resolvePhone: resolvePortuguesePhone },
  "es-419": { name: "Latin American Spanish", alignmentKey: spanishSpeechAlignmentKey, resolvePhone: resolveSpanishPhone },
  it: { name: "Italian", alignmentKey: italianSpeechAlignmentKey, resolvePhone: resolveItalianPhone },
  de: { name: "German", alignmentKey: germanSpeechAlignmentKey, resolvePhone: resolveGermanPhone },
});

const MAXIMUM_UINT32 = 0xffff_ffff;

export const PHONETIC_ARTICULATION_TIMING = Object.freeze({
  PROPORTIONAL: "proportional",
  WORD_ALIGNED: "word-aligned",
  PHONE_ALIGNED: "phone-aligned",
} as const);

export const PHONETIC_ARTICULATION_SOURCE = Object.freeze({
  TEXT_RULES: "text-rules",
  ALIGNED_IPA: "aligned-ipa",
} as const);

export type PhoneticArticulationTiming =
  (typeof PHONETIC_ARTICULATION_TIMING)[keyof typeof PHONETIC_ARTICULATION_TIMING];

export type PhoneticArticulationSource =
  (typeof PHONETIC_ARTICULATION_SOURCE)[keyof typeof PHONETIC_ARTICULATION_SOURCE];

export interface PhoneticArticulationPlanInput {
  readonly transcript: string;
  readonly language?: QueensSpeechLanguage;
  /** Exclusive end of this audio segment on the 16 kHz speech clock. */
  readonly endSample: SpeechSampleTime;
  /** Matching server alignment; complete timed phones are required outside fr. */
  readonly wordAlignment?: QueensWordAlignment;
}

/**
 * A compact structure-of-arrays plan of ordered visual gestures. A measured
 * phone can contain several gestures, for example an English diphthong.
 */
export interface PhoneticArticulationPlan {
  readonly classIds: Uint8Array;
  readonly startSamples: Uint32Array;
  readonly endSamples: Uint32Array;
  readonly weights: Float32Array;
  /** Acoustic CTC emission centre, or zero when no phone timing exists. */
  readonly acousticAnchorSamples: Uint32Array;
  /** Measured spans for sustained consonants; absent for text-only plans. */
  readonly acousticStartSamples?: Uint32Array;
  readonly acousticEndSamples?: Uint32Array;
  /** French-local IPA detail, one entry per segment; empty means class fallback. */
  readonly phoneSymbols?: readonly string[];
  /** Optional visual aliases; measured IPA in phoneSymbols is never rewritten. */
  readonly visualPhoneSymbols?: readonly string[];
  readonly segmentCount: number;
  readonly endSample: SpeechSampleTime;
  readonly timing: PhoneticArticulationTiming;
  readonly source: PhoneticArticulationSource;
  /** Unrecognised external phones represented conservatively, never silently. */
  readonly approximatedPhones?: readonly string[];
}

/** Caller-owned storage for allocation-free timeline sampling. */
export interface MutablePhoneticArticulationSample {
  classId: VisualClass;
  weight: number;
  /** `-1` denotes neutral time outside every pronunciation segment. */
  segmentIndex: number;
  startSample: number;
  endSample: number;
}

interface WordSpan {
  readonly start: number;
  readonly end: number;
}

/** Compile text priors into deterministic intervals on the speech clock. */
export function createPhoneticArticulationPlan({
  transcript,
  endSample,
  wordAlignment,
  language,
}: PhoneticArticulationPlanInput): PhoneticArticulationPlan {
  const selectedLanguage = resolveQueensSpeechLanguage(language);
  const planEnd = speechSampleTime(endSample);
  if (planEnd > MAXIMUM_UINT32) {
    throw new RangeError("phonetic articulation plan exceeds uint32 time");
  }
  if (wordAlignment !== undefined) {
    assertQueensWordAlignment(wordAlignment, planEnd);
  }
  if (selectedLanguage !== "fr") {
    return createTimedPhoneArticulationPlan(transcript, planEnd, wordAlignment, TIMED_PRONUNCIATIONS[selectedLanguage]);
  }

  const textPronunciation = createFrenchVisualPronunciation(transcript);
  const alignedWordSpans = wordAlignment === undefined
    ? undefined
    : matchEveryWord(textPronunciation, wordAlignment);
  if (alignedWordSpans === undefined && wordAlignment?.length && completeAlignedPhones(wordAlignment) &&
      alignmentTextIdentity(transcript) === alignmentTextIdentity(wordAlignment.map(word => word.text).join(" "))) {
    // Preserve measured phones for URLs, decimals and punctuation-normalized
    // words. The ordinary French path below remains byte-identical.
    const timed = createTimedPhoneArticulationPlan(transcript, planEnd, wordAlignment, {
      name: "French", alignmentKey: frenchSpeechAlignmentKey, resolvePhone: resolveFrenchPhone,
    });
    // The French resolver produces one gesture per measured phone. Keep its
    // symbol even when punctuation/numeric tokenization takes the timed path.
    const phoneSymbols = wordAlignment.flatMap(word => word.phones!.map(phone => phone.symbol));
    if (phoneSymbols.length !== timed.segmentCount) throw new RangeError("French phone detail must match timed gestures");
    return Object.freeze({ ...timed, phoneSymbols: Object.freeze(phoneSymbols) });
  }
  const alignedPhones = alignedWordSpans === undefined || wordAlignment === undefined
    ? undefined
    : completeAlignedPhones(wordAlignment);
  const alignedPhonemes = alignedWordSpans === undefined || wordAlignment === undefined
    ? undefined
    : alignedPhones?.map((word) => word.map((phone) => phone.symbol)) ??
      completeAlignedPhonemes(wordAlignment);
  const pronunciation = alignedPhonemes === undefined
    ? textPronunciation
    : createFrenchVisualPronunciationFromPhonemes(transcript, {
        words: alignedPhonemes,
      });
  const approximatedPhones = [...new Set(alignedPhonemes?.flat().filter(
    symbol => resolveIpaVisualPhone(symbol).approximated,
  ) ?? [])];
  const segmentCount = pronunciation.segments.length;
  const classIds = new Uint8Array(segmentCount);
  const startSamples = new Uint32Array(segmentCount);
  const endSamples = new Uint32Array(segmentCount);
  const weights = new Float32Array(segmentCount);
  const acousticAnchorSamples = new Uint32Array(segmentCount);
  const acousticStartSamples = alignedPhones === undefined ? undefined : new Uint32Array(segmentCount);
  const acousticEndSamples = alignedPhones === undefined ? undefined : new Uint32Array(segmentCount);
  const phoneSymbols = Object.freeze(pronunciation.segments.map(segment => segment.phoneSymbol ?? ""));
  for (let index = 0; index < segmentCount; index += 1) {
    const segment = pronunciation.segments[index]!;
    classIds[index] = segment.classId;
    weights[index] = segment.weight;
  }

  if (alignedWordSpans === undefined) {
    writeProportionalIntervals(
      pronunciation,
      0,
      planEnd,
      0,
      segmentCount,
      startSamples,
      endSamples,
    );
  } else if (alignedPhones !== undefined) {
    writePhoneAlignedIntervals(
      pronunciation,
      alignedWordSpans,
      alignedPhones,
      planEnd,
      startSamples,
      endSamples,
      acousticAnchorSamples,
      acousticStartSamples!,
      acousticEndSamples!,
    );
  } else {
    writeAlignedIntervals(
      pronunciation,
      alignedWordSpans,
      planEnd,
      startSamples,
      endSamples,
    );
  }

  return Object.freeze({
    classIds,
    startSamples,
    endSamples,
    weights,
    acousticAnchorSamples,
    ...(acousticStartSamples === undefined ? {} : { acousticStartSamples, acousticEndSamples: acousticEndSamples! }),
    phoneSymbols,
    segmentCount,
    endSample: planEnd,
    timing: alignedWordSpans === undefined
      ? PHONETIC_ARTICULATION_TIMING.PROPORTIONAL
      : alignedPhones === undefined
        ? PHONETIC_ARTICULATION_TIMING.WORD_ALIGNED
        : PHONETIC_ARTICULATION_TIMING.PHONE_ALIGNED,
    source: alignedPhonemes === undefined
      ? PHONETIC_ARTICULATION_SOURCE.TEXT_RULES
      : PHONETIC_ARTICULATION_SOURCE.ALIGNED_IPA,
    ...(approximatedPhones.length ? { approximatedPhones: Object.freeze(approximatedPhones) } : {}),
  });
}

function completeAlignedPhones(
  alignment: QueensWordAlignment,
): readonly (readonly QueensAlignedPhone[])[] | undefined {
  const output = new Array<readonly QueensAlignedPhone[]>(alignment.length);
  for (let index = 0; index < alignment.length; index += 1) {
    const phones = alignment[index]!.phones;
    if (phones === undefined || phones.length === 0) return undefined;
    output[index] = phones;
  }
  return output;
}

function completeAlignedPhonemes(
  alignment: QueensWordAlignment,
): readonly (readonly string[])[] | undefined {
  const output = new Array<readonly string[]>(alignment.length);
  for (let index = 0; index < alignment.length; index += 1) {
    const phonemes = alignment[index]!.phonemes;
    if (phonemes === undefined || phonemes.length === 0) return undefined;
    output[index] = phonemes;
  }
  return output;
}

/**
 * Sample one compiled plan without allocating. Gaps before, between or after
 * aligned words are exact neutral poses rather than stretched articulations.
 */
export function samplePhoneticArticulationInto(
  plan: PhoneticArticulationPlan,
  atSample: SpeechSampleTime,
  output: MutablePhoneticArticulationSample,
): MutablePhoneticArticulationSample {
  const sample = speechSampleTime(atSample);
  let low = 0;
  let high = plan.segmentCount - 1;
  let candidate = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (plan.startSamples[middle]! <= sample) {
      candidate = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  if (
    candidate < 0 ||
    sample >= plan.endSample ||
    sample >= plan.endSamples[candidate]!
  ) {
    return writeNeutralSample(output, sample);
  }

  output.classId = plan.classIds[candidate]! as VisualClass;
  output.weight = plan.weights[candidate]!;
  output.segmentIndex = candidate;
  output.startSample = plan.startSamples[candidate]!;
  output.endSample = plan.endSamples[candidate]!;
  return output;
}

function writeAlignedIntervals(
  pronunciation: VisualPronunciation,
  wordSpans: readonly (WordSpan | undefined)[],
  planEnd: number,
  outputStarts: Uint32Array,
  outputEnds: Uint32Array,
): void {
  const { tokenFirstSegment, tokenSegmentCounts } =
    createTokenSegmentIndex(pronunciation);

  let tokenIndex = 0;
  while (tokenIndex < pronunciation.tokens.length) {
    const token = pronunciation.tokens[tokenIndex]!;
    if (token.kind === "word") {
      const span = wordSpans[tokenIndex]!;
      writeTokenIntervals(
        pronunciation,
        tokenIndex,
        span.start,
        span.end,
        tokenFirstSegment,
        tokenSegmentCounts,
        outputStarts,
        outputEnds,
      );
      tokenIndex += 1;
      continue;
    }

    const runStart = tokenIndex;
    while (
      tokenIndex < pronunciation.tokens.length &&
      pronunciation.tokens[tokenIndex]!.kind === "boundary"
    ) {
      tokenIndex += 1;
    }
    const previousWordSpan = previousDefinedSpan(wordSpans, runStart - 1);
    const nextWordSpan = nextDefinedSpan(wordSpans, tokenIndex);
    const start = previousWordSpan?.end ?? 0;
    const end = nextWordSpan?.start ?? planEnd;
    writeTokenRunIntervals(
      pronunciation,
      runStart,
      tokenIndex,
      start,
      Math.max(start, end),
      tokenFirstSegment,
      tokenSegmentCounts,
      outputStarts,
      outputEnds,
    );
  }
}

function writePhoneAlignedIntervals(
  pronunciation: VisualPronunciation,
  wordSpans: readonly (WordSpan | undefined)[],
  alignedPhones: readonly (readonly QueensAlignedPhone[])[],
  planEnd: number,
  outputStarts: Uint32Array,
  outputEnds: Uint32Array,
  acousticAnchors: Uint32Array,
  acousticStarts: Uint32Array,
  acousticEnds: Uint32Array,
): void {
  writeAlignedIntervals(
    pronunciation,
    wordSpans,
    planEnd,
    outputStarts,
    outputEnds,
  );
  const { tokenFirstSegment, tokenSegmentCounts } =
    createTokenSegmentIndex(pronunciation);
  let wordIndex = 0;
  for (let tokenIndex = 0; tokenIndex < pronunciation.tokens.length; tokenIndex += 1) {
    if (pronunciation.tokens[tokenIndex]!.kind !== "word") continue;
    const phones = alignedPhones[wordIndex++]!;
    const firstSegment = tokenFirstSegment[tokenIndex]!;
    const segmentCount = tokenSegmentCounts[tokenIndex]!;
    const span = wordSpans[tokenIndex]!;
    if (firstSegment < 0 || segmentCount !== phones.length) {
      throw new RangeError("phone timing must match every pronunciation segment");
    }
    let boundary = span.start;
    for (let index = 0; index < segmentCount; index += 1) {
      const segmentIndex = firstSegment + index;
      const phone = phones[index]!;
      const next = phones[index + 1];
      const nextBoundary = next === undefined
        ? span.end
        : Math.round((phone.endSample + next.startSample) / 2);
      outputStarts[segmentIndex] = boundary;
      outputEnds[segmentIndex] = Math.max(
        boundary,
        Math.min(span.end, nextBoundary),
      );
      acousticAnchors[segmentIndex] = Math.round(
        (phone.startSample + phone.endSample) / 2,
      );
      acousticStarts[segmentIndex] = phone.startSample;
      acousticEnds[segmentIndex] = phone.endSample;
      boundary = outputEnds[segmentIndex]!;
    }
  }
}

function createTokenSegmentIndex(
  pronunciation: VisualPronunciation,
): {
  tokenFirstSegment: Int32Array;
  tokenSegmentCounts: Uint32Array;
} {
  const tokenFirstSegment = new Int32Array(pronunciation.tokens.length);
  const tokenSegmentCounts = new Uint32Array(pronunciation.tokens.length);
  tokenFirstSegment.fill(-1);
  for (let index = 0; index < pronunciation.segments.length; index += 1) {
    const tokenIndex = pronunciation.segments[index]!.tokenIndex;
    if (tokenFirstSegment[tokenIndex] === -1) tokenFirstSegment[tokenIndex] = index;
    tokenSegmentCounts[tokenIndex]! += 1;
  }
  return { tokenFirstSegment, tokenSegmentCounts };
}

function writeTokenRunIntervals(
  pronunciation: VisualPronunciation,
  firstToken: number,
  tokenEnd: number,
  start: number,
  end: number,
  tokenFirstSegment: Int32Array,
  tokenSegmentCounts: Uint32Array,
  outputStarts: Uint32Array,
  outputEnds: Uint32Array,
): void {
  let firstSegment = -1;
  let segmentCount = 0;
  for (let token = firstToken; token < tokenEnd; token += 1) {
    if (firstSegment < 0 && tokenFirstSegment[token]! >= 0) {
      firstSegment = tokenFirstSegment[token]!;
    }
    segmentCount += tokenSegmentCounts[token]!;
  }
  if (firstSegment < 0 || segmentCount === 0) return;
  writeProportionalIntervals(
    pronunciation,
    start,
    end,
    firstSegment,
    segmentCount,
    outputStarts,
    outputEnds,
  );
}

function writeTokenIntervals(
  pronunciation: VisualPronunciation,
  tokenIndex: number,
  start: number,
  end: number,
  tokenFirstSegment: Int32Array,
  tokenSegmentCounts: Uint32Array,
  outputStarts: Uint32Array,
  outputEnds: Uint32Array,
): void {
  const firstSegment = tokenFirstSegment[tokenIndex]!;
  const segmentCount = tokenSegmentCounts[tokenIndex]!;
  if (firstSegment < 0 || segmentCount === 0) return;
  writeProportionalIntervals(
    pronunciation,
    start,
    end,
    firstSegment,
    segmentCount,
    outputStarts,
    outputEnds,
  );
}

function writeProportionalIntervals(
  pronunciation: VisualPronunciation,
  start: number,
  end: number,
  firstSegment: number,
  segmentCount: number,
  outputStarts: Uint32Array,
  outputEnds: Uint32Array,
): void {
  let totalDuration = 0;
  const segmentEnd = firstSegment + segmentCount;
  for (let index = firstSegment; index < segmentEnd; index += 1) {
    totalDuration += pronunciation.segments[index]!.relativeDuration;
  }
  if (segmentCount === 0 || totalDuration <= 0) return;

  const duration = end - start;
  let elapsed = 0;
  let cursor = start;
  for (let index = firstSegment; index < segmentEnd; index += 1) {
    outputStarts[index] = cursor;
    elapsed += pronunciation.segments[index]!.relativeDuration;
    const next = index === segmentEnd - 1
      ? end
      : Math.max(cursor, Math.min(end, Math.round(
        start + duration * elapsed / totalDuration,
      )));
    outputEnds[index] = next;
    cursor = next;
  }
}

function matchEveryWord(
  pronunciation: VisualPronunciation,
  alignment: QueensWordAlignment,
): readonly (WordSpan | undefined)[] | undefined {
  let wordCount = 0;
  for (const token of pronunciation.tokens) {
    if (token.kind === "word") wordCount += 1;
  }
  if (wordCount !== alignment.length) return undefined;

  const spans = new Array<WordSpan | undefined>(pronunciation.tokens.length);
  let alignedIndex = 0;
  for (let tokenIndex = 0; tokenIndex < pronunciation.tokens.length; tokenIndex += 1) {
    const token = pronunciation.tokens[tokenIndex]!;
    if (token.kind !== "word") continue;
    const aligned = alignment[alignedIndex++]!;
    if (
      frenchSpeechAlignmentKey(token.value) !==
      frenchSpeechAlignmentKey(aligned.text)
    ) {
      return undefined;
    }
    spans[tokenIndex] = {
      start: aligned.startSample,
      end: aligned.endSample,
    };
  }
  return spans;
}

function previousDefinedSpan(
  spans: readonly (WordSpan | undefined)[],
  from: number,
): WordSpan | undefined {
  for (let index = from; index >= 0; index -= 1) {
    const span = spans[index];
    if (span !== undefined) return span;
  }
  return undefined;
}

function nextDefinedSpan(
  spans: readonly (WordSpan | undefined)[],
  from: number,
): WordSpan | undefined {
  for (let index = from; index < spans.length; index += 1) {
    const span = spans[index];
    if (span !== undefined) return span;
  }
  return undefined;
}

function writeNeutralSample(
  output: MutablePhoneticArticulationSample,
  atSample: number,
): MutablePhoneticArticulationSample {
  output.classId = VISUAL_CLASS.NEUTRAL;
  output.weight = 0;
  output.segmentIndex = -1;
  output.startSample = atSample;
  output.endSample = atSample;
  return output;
}
