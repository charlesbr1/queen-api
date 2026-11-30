import {
  VISUAL_CLASS as FRENCH_VISUAL_CLASS,
  type VisualClass as FrenchVisualClass,
  type PronunciationToken as FrenchPronunciationToken,
  type NormalizedTranscript as NormalizedFrenchTranscript,
  type VisualPronunciationSegment,
  type VisualPronunciation,
} from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import { resolveIpaVisualPhone } from "@cercle/queen-commons/internal/engine/speech/ipa-visual-phone";
export {
  FRENCH_VISUAL_CLASS,
  type FrenchVisualClass,
  type FrenchPronunciationToken,
  type NormalizedFrenchTranscript,
};

/** French-local detail; shared multilingual visual classes remain unchanged. */
export interface FrenchVisualPronunciationSegment extends VisualPronunciationSegment {
  readonly phoneSymbol?: string;
}
export interface FrenchVisualPronunciation extends VisualPronunciation {
  readonly segments: readonly FrenchVisualPronunciationSegment[];
}

export interface FrenchVisualPronunciationOptions {
  /**
   * Case-insensitive normalized word -> readable French phonetic spelling.
   * Hyphens may mark syllables. Custom entries override built-ins.
   */
  readonly exceptions?: Readonly<Record<string, string>>;
}

export interface FrenchAlignedPhonemes {
  /** One IPA token array per normalized word, in transcript order. */
  readonly words: readonly (readonly string[])[];
}

export const DEFAULT_FRENCH_PRONUNCIATION_EXCEPTIONS = Object.freeze({
  vesper: "vès-père",
  naruto: "na-rou-to",
} satisfies Readonly<Record<string, string>>);

const WORD_START = /\p{L}/u;
const WORD_CONTINUATION = /[\p{L}\p{M}]/u;
const DIGIT = /[0-9]/;
const WORD_CONNECTOR = /['\-]/;
const NORMALIZED_EXCEPTION_VALUE = /^[\p{L}\p{M}'\- ]+$/u;
const PRONOUNCED_FINAL_P_WORDS = new Set(["cap", "stop"]);

interface MutableToken {
  kind: "word" | "boundary";
  value: string;
  sourceStart: number;
  sourceEnd: number;
}

interface MutableSegment {
  classId: FrenchVisualClass;
  tokenIndex: number;
  sourceStart: number;
  sourceEnd: number;
  relativeDuration: number;
  weight: number;
  phoneSymbol?: string;
}

interface GraphemeRule {
  readonly spelling: string;
  readonly classId: FrenchVisualClass;
  readonly durationScale?: number;
  readonly nasal?: boolean;
}

const VOWEL_RULES: readonly GraphemeRule[] = Object.freeze([
  { spelling: "eaux", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.15 },
  { spelling: "oeu", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.1 },
  { spelling: "eau", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.15 },
  { spelling: "ain", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.15, nasal: true },
  { spelling: "ein", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.15, nasal: true },
  { spelling: "oin", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.15, nasal: true },
  { spelling: "an", classId: FRENCH_VISUAL_CLASS.OPEN_A, durationScale: 1.15, nasal: true },
  { spelling: "am", classId: FRENCH_VISUAL_CLASS.OPEN_A, durationScale: 1.15, nasal: true },
  { spelling: "en", classId: FRENCH_VISUAL_CLASS.OPEN_A, durationScale: 1.15, nasal: true },
  { spelling: "em", classId: FRENCH_VISUAL_CLASS.OPEN_A, durationScale: 1.15, nasal: true },
  { spelling: "in", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.1, nasal: true },
  { spelling: "im", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.1, nasal: true },
  { spelling: "yn", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.1, nasal: true },
  { spelling: "ym", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.1, nasal: true },
  { spelling: "on", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.15, nasal: true },
  { spelling: "om", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.15, nasal: true },
  { spelling: "ou", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.05 },
  { spelling: "au", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.05 },
  { spelling: "eu", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.05 },
  { spelling: "oi", classId: FRENCH_VISUAL_CLASS.ROUND_OU, durationScale: 1.1 },
  { spelling: "ai", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.05 },
  { spelling: "ei", classId: FRENCH_VISUAL_CLASS.WIDE_EI, durationScale: 1.05 },
]);

const CONSONANT_RULES: readonly GraphemeRule[] = Object.freeze([
  { spelling: "ch", classId: FRENCH_VISUAL_CLASS.POSTALVEOLAR },
  { spelling: "sh", classId: FRENCH_VISUAL_CLASS.POSTALVEOLAR },
  { spelling: "ph", classId: FRENCH_VISUAL_CLASS.LABIODENTAL_FV },
  { spelling: "th", classId: FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR },
  { spelling: "gn", classId: FRENCH_VISUAL_CLASS.POSTALVEOLAR },
  { spelling: "gu", classId: FRENCH_VISUAL_CLASS.VELAR_R },
  { spelling: "qu", classId: FRENCH_VISUAL_CLASS.VELAR_R },
]);

/** Normalize the linguistic input while preserving source spans per token. */
export function normalizeFrenchTranscript(
  source: string,
): NormalizedFrenchTranscript {
  assertString(source, "French transcript");
  const mutable: MutableToken[] = [];
  let index = 0;
  while (index < source.length) {
    const character = unicodeScalarAt(source, index);
    if (WORD_START.test(character)) {
      const start = index;
      index += character.length;
      while (index < source.length) {
        const current = unicodeScalarAt(source, index);
        if (WORD_CONTINUATION.test(current)) {
          index += current.length;
          continue;
        }
        const normalizedConnector = normalizeConnector(current);
        const next = index + current.length < source.length
          ? unicodeScalarAt(source, index + current.length)
          : undefined;
        if (
          normalizedConnector !== undefined &&
          next !== undefined &&
          WORD_START.test(next)
        ) {
          index += current.length;
          continue;
        }
        break;
      }
      mutable.push({
        kind: "word",
        value: normalizeLexeme(source.slice(start, index)),
        sourceStart: start,
        sourceEnd: index,
      });
      continue;
    }
    if (DIGIT.test(character)) {
      const start = index;
      while (index < source.length && DIGIT.test(source[index]!)) index += 1;
      const digits = source.slice(start, index);
      // The aligner reports one timed word for one numeric source token. Keep
      // the spoken expansion in that same token so its IPA and phone timings
      // can still be applied atomically (for example `21` -> `vingt et un`).
      mutable.push({
        kind: "word",
        value: spellSimpleInteger(digits).join(" "),
        sourceStart: start,
        sourceEnd: index,
      });
      continue;
    }
    const boundary = normalizedBoundaryAt(source, index);
    if (boundary !== undefined) {
      const previous = mutable.at(-1);
      if (previous?.kind === "boundary" && previous.sourceEnd === index) {
        previous.value = strongerBoundary(previous.value, boundary.value);
        previous.sourceEnd = boundary.end;
      } else {
        mutable.push({
          kind: "boundary",
          value: boundary.value,
          sourceStart: index,
          sourceEnd: boundary.end,
        });
      }
      index = boundary.end;
      continue;
    }
    index += character.length;
  }

  const tokens = Object.freeze(mutable.map((token) => Object.freeze(token)));
  return Object.freeze({
    text: formatNormalizedTokens(tokens),
    tokens,
  });
}

/** Build deterministic visual timing priors; no audio or model is consulted. */
export function createFrenchVisualPronunciation(
  source: string,
  options: FrenchVisualPronunciationOptions = {},
): FrenchVisualPronunciation {
  const normalized = normalizeFrenchTranscript(source);
  const exceptions = buildExceptionMap(options.exceptions);
  const segments: MutableSegment[] = [];

  normalized.tokens.forEach((token, tokenIndex) => {
    if (token.kind === "boundary") {
      appendSegment(segments, {
        classId: FRENCH_VISUAL_CLASS.NEUTRAL,
        tokenIndex,
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        relativeDuration: boundaryDuration(token.value),
        weight: 0,
      });
      return;
    }
    const spelling = exceptions.get(token.value) ?? token.value;
    pronounceSpelling(spelling, token, tokenIndex, segments);
  });

  return freezePronunciation(normalized, segments);
}

/**
 * Canonical comparison key shared by transcript tokens and aligner output.
 * It mirrors the pronunciation normalizer, including spoken integers and
 * ligatures, before removing accents and separators.
 */
export function frenchSpeechAlignmentKey(source: string): string {
  const normalized = normalizeFrenchTranscript(source);
  let key = "";
  for (const token of normalized.tokens) {
    if (token.kind === "word") key += token.value;
  }
  return key
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** Build the same visual plan from an explicit server-side IPA sequence. */
export function createFrenchVisualPronunciationFromPhonemes(
  source: string,
  aligned: FrenchAlignedPhonemes,
): FrenchVisualPronunciation {
  const normalized = normalizeFrenchTranscript(source);
  if (typeof aligned !== "object" || aligned === null || !Array.isArray(aligned.words)) {
    throw new TypeError("French aligned phonemes must contain a word array");
  }
  const expectedWords = normalized.tokens.reduce(
    (count, token) => count + (token.kind === "word" ? 1 : 0),
    0,
  );
  if (aligned.words.length !== expectedWords) {
    throw new RangeError("French aligned phonemes must match every normalized word");
  }

  const segments: MutableSegment[] = [];
  let wordIndex = 0;
  normalized.tokens.forEach((token, tokenIndex) => {
    if (token.kind === "boundary") {
      appendSegment(segments, {
        classId: FRENCH_VISUAL_CLASS.NEUTRAL,
        tokenIndex,
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        relativeDuration: boundaryDuration(token.value),
        weight: 0,
      });
      return;
    }
    pronouncePhonemes(
      aligned.words[wordIndex++]!,
      token,
      tokenIndex,
      segments,
    );
  });
  return freezePronunciation(normalized, segments);
}

function pronounceSpelling(
  rawSpelling: string,
  token: FrenchPronunciationToken,
  tokenIndex: number,
  output: MutableSegment[],
): void {
  const spelling = normalizeLexeme(rawSpelling);
  let index = 0;
  while (index < spelling.length) {
    const character = unicodeScalarAt(spelling, index);
    if (character === " " || WORD_CONNECTOR.test(character)) {
      index += character.length;
      continue;
    }

    const remaining = spelling.slice(index);
    if (isSilentEnding(remaining, index, spelling)) break;
    const finalWide = finalWideEnding(remaining, index, spelling);
    if (finalWide !== undefined) {
      addGrapheme(output, token, tokenIndex, spelling.length, index, finalWide, {
        classId: FRENCH_VISUAL_CLASS.WIDE_EI,
        phoneSymbol: "e",
        relativeDuration: 0.9,
        weight: 0.82,
      });
      index += finalWide;
      continue;
    }

    const vowel = VOWEL_RULES.find((rule) =>
      remaining.startsWith(rule.spelling) &&
      (!rule.nasal || nasalRuleApplies(spelling, index, rule.spelling.length))
    );
    if (vowel !== undefined) {
      const metrics = classMetrics(vowel.classId);
      addGrapheme(output, token, tokenIndex, spelling.length, index, vowel.spelling.length, {
        classId: vowel.classId,
        ...graphemePhone(vowel.spelling, vowel.nasal === true),
        relativeDuration: metrics.relativeDuration * (vowel.durationScale ?? 1),
        weight: metrics.weight,
      });
      index += vowel.spelling.length;
      continue;
    }

    if (character === "h") {
      index += 1;
      continue;
    }
    const consonantRule = CONSONANT_RULES.find((rule) =>
      remaining.startsWith(rule.spelling)
    );
    if (consonantRule !== undefined) {
      addGrapheme(
        output,
        token,
        tokenIndex,
        spelling.length,
        index,
        consonantRule.spelling.length,
        {
          classId: consonantRule.classId,
          relativeDuration: 0.6,
          weight: 0.7,
        },
      );
      index += consonantRule.spelling.length;
      continue;
    }
    if (character === "b" || character === "m" || character === "p") {
      addGrapheme(output, token, tokenIndex, spelling.length, index, 1, {
        classId: FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
        relativeDuration: 0.65,
        weight: 1,
      });
      index += 1;
      continue;
    }

    const simpleVowel = simpleVowelClass(character);
    if (simpleVowel !== undefined) {
      const metrics = classMetrics(simpleVowel);
      addGrapheme(output, token, tokenIndex, spelling.length, index, 1, {
        classId: simpleVowel,
        ...graphemePhone(character, false),
        ...metrics,
      });
      index += 1;
      continue;
    }

    addGrapheme(output, token, tokenIndex, spelling.length, index, character.length, {
      classId: simpleConsonantClass(
        character,
        index + character.length < spelling.length
          ? unicodeScalarAt(spelling, index + character.length)
          : undefined,
      ),
      relativeDuration: 0.55,
      weight: 0.65,
    });
    index += character.length;
  }
}

function pronouncePhonemes(
  phonemes: readonly string[],
  token: FrenchPronunciationToken,
  tokenIndex: number,
  output: MutableSegment[],
): void {
  if (!Array.isArray(phonemes) || phonemes.length === 0) {
    throw new TypeError(`French phonemes for ${token.value} are invalid`);
  }
  const sourceLength = token.sourceEnd - token.sourceStart;
  for (let index = 0; index < phonemes.length; index += 1) {
    const phoneme = normalizedPhone(phonemes[index]);
    const metrics = phonemeMetrics(phoneme);
    const sourceStart = token.sourceStart + Math.floor(
      index * sourceLength / phonemes.length,
    );
    const sourceEnd = Math.min(
      token.sourceEnd,
      Math.max(
        sourceStart + 1,
        token.sourceStart + Math.ceil(
          (index + 1) * sourceLength / phonemes.length,
        ),
      ),
    );
    // Keep one entry per phone even when adjacent phones share a viseme.
    output.push({
      ...metrics,
      phoneSymbol: phoneme,
      tokenIndex,
      sourceStart,
      sourceEnd,
    });
  }
}

function normalizedPhone(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 12 ||
    /\s/u.test(value)
  ) {
    throw new TypeError("French phoneme tokens must be compact strings");
  }
  return value
    .normalize("NFC")
    .replace(/[ˈˌːˑ]/gu, "")
    .replace(/͡/gu, "");
}

function phonemeMetrics(
  phoneme: string,
): Pick<MutableSegment, "classId" | "relativeDuration" | "weight"> {
  if (["p", "b", "m"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.BILABIAL_CLOSE, 0.62, 1);
  }
  if (["f", "v", "ɱ", "ɸ", "β", "ʋ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.LABIODENTAL_FV, 0.65, 0.94);
  }
  if ([
    "t", "d", "n", "l", "θ", "ð", "t̪", "s̪", "ɫ", "ɬ", "ɭ", "ɳ",
    "ɖ", "ʈ",
  ].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR, 0.58, 0.76);
  }
  if (["s", "z", "ɕ", "ʑ", "ʂ", "ʐ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.SIBILANT_SZ, 0.68, 0.88);
  }
  if (["ʃ", "ʒ", "tʃ", "dʒ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.POSTALVEOLAR, 0.7, 0.88);
  }
  if (["k", "ɡ", "g", "ŋ", "x", "ɣ", "q"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.VELAR_R, 0.58, 0.72);
  }
  if (["ʁ", "r", "ɾ", "ʀ", "ɹ", "ɻ", "χ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.RHOTIC, 0.66, 0.78);
  }
  if (["j", "ɲ", "ç", "ʎ", "c", "ɟ", "ʝ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.PALATAL_GLIDE, 0.48, 0.78);
  }
  if (phoneme === "w") {
    return phonemeValues(FRENCH_VISUAL_CLASS.LABIAL_GLIDE, 0.48, 0.86);
  }
  if (phoneme === "ɥ") {
    return phonemeValues(FRENCH_VISUAL_CLASS.ROUND_FRONT, 0.48, 0.86);
  }
  if (["a", "ɑ", "ɑ̃", "ɐ", "ɐ̃", "ʌ", "æ", "ɒ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.OPEN_A, 1, 0.98);
  }
  if (["e", "i", "ɪ", "eɪ", "aɪ", "ɛɪ", "æi"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.WIDE_EI, 0.92, 0.94);
  }
  if (["ɛ", "ɛ̃", "ɜ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.OPEN_MID, 0.96, 0.94);
  }
  if (["ə", "ᵻ", "ɚ", "əl", "n̩", "l̩", "r̩"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.SCHWA, 0.72, 0.78);
  }
  if (["o", "ɔ", "ɔ̃", "u", "ʊ", "oʊ", "əʊ", "aʊ", "ʊə"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.ROUND_OU, 1, 0.96);
  }
  if (["y", "ø", "œ", "œ̃"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.ROUND_FRONT, 0.96, 0.96);
  }
  if (["h", "ʔ", "ħ", "ʕ"].includes(phoneme)) {
    return phonemeValues(FRENCH_VISUAL_CLASS.CONSONANT, 0.55, 0.6);
  }
  const resolved = resolveIpaVisualPhone(phoneme);
  return phonemeValues(resolved.classes[0]!, 0.55, 0.6);
}

/** Preserve the native French rig targets when word tokenization differs. */
export function resolveFrenchPhone(symbol: string) {
  const normalized = normalizedPhone(symbol);
  return {
    classes: Object.freeze([phonemeMetrics(normalized).classId]),
    approximated: resolveIpaVisualPhone(symbol).approximated,
  };
}

function phonemeValues(
  classId: FrenchVisualClass,
  relativeDuration: number,
  weight: number,
): Pick<MutableSegment, "classId" | "relativeDuration" | "weight"> {
  return { classId, relativeDuration, weight };
}

function freezePronunciation(
  normalized: NormalizedFrenchTranscript,
  segments: MutableSegment[],
): FrenchVisualPronunciation {
  const frozenSegments = Object.freeze(
    segments.map((segment) => Object.freeze(segment)),
  );
  return Object.freeze({
    normalizedText: normalized.text,
    tokens: normalized.tokens,
    segments: frozenSegments,
    totalRelativeDuration: frozenSegments.reduce(
      (total, segment) => total + segment.relativeDuration,
      0,
    ),
  });
}

function addGrapheme(
  output: MutableSegment[],
  token: FrenchPronunciationToken,
  tokenIndex: number,
  spellingLength: number,
  spellingStart: number,
  spellingSpan: number,
  values: Pick<MutableSegment, "classId" | "relativeDuration" | "weight" | "phoneSymbol">,
): void {
  const sourceLength = token.sourceEnd - token.sourceStart;
  const sourceStart = token.sourceStart + Math.floor(
    spellingStart * sourceLength / spellingLength,
  );
  const sourceEnd = Math.min(
    token.sourceEnd,
    Math.max(
      sourceStart + 1,
      token.sourceStart + Math.ceil(
        (spellingStart + spellingSpan) * sourceLength / spellingLength,
      ),
    ),
  );
  appendSegment(output, {
    ...values,
    tokenIndex,
    sourceStart,
    sourceEnd,
  });
}

function appendSegment(output: MutableSegment[], segment: MutableSegment): void {
  const previous = output.at(-1);
  if (
    previous !== undefined &&
    previous.classId === segment.classId &&
    previous.phoneSymbol === segment.phoneSymbol &&
    previous.tokenIndex === segment.tokenIndex &&
    segment.classId !== FRENCH_VISUAL_CLASS.NEUTRAL
  ) {
    previous.sourceEnd = Math.max(previous.sourceEnd, segment.sourceEnd);
    previous.relativeDuration += segment.relativeDuration;
    previous.weight = Math.max(previous.weight, segment.weight);
    return;
  }
  output.push(segment);
}

/** Conservative spelling fallback only; aligned IPA always supplies the phone. */
function graphemePhone(spelling: string, nasal: boolean): { phoneSymbol?: string } {
  if (nasal) return {};
  if (spelling === "ou") return { phoneSymbol: "u" };
  if (["au", "eau", "eaux", "o", "ô", "ö"].includes(spelling)) return { phoneSymbol: "o" };
  if (spelling === "eu") return { phoneSymbol: "ø" };
  if (spelling === "oeu") return { phoneSymbol: "œ" };
  if ("uùûü".includes(spelling)) return { phoneSymbol: "y" };
  if ("iîïyÿ".includes(spelling)) return { phoneSymbol: "i" };
  if (spelling === "é") return { phoneSymbol: "e" };
  if (["è", "ê", "ai", "ei"].includes(spelling)) return { phoneSymbol: "ɛ" };
  return {};
}

function classMetrics(
  classId: FrenchVisualClass,
): Pick<MutableSegment, "relativeDuration" | "weight"> {
  switch (classId) {
    case FRENCH_VISUAL_CLASS.OPEN_A:
      return { relativeDuration: 0.95, weight: 0.9 };
    case FRENCH_VISUAL_CLASS.WIDE_EI:
      return { relativeDuration: 0.85, weight: 0.82 };
    case FRENCH_VISUAL_CLASS.ROUND_OU:
      return { relativeDuration: 0.95, weight: 0.88 };
    default:
      return { relativeDuration: 0.55, weight: 0.25 };
  }
}

function simpleVowelClass(character: string): FrenchVisualClass | undefined {
  if ("aàâä".includes(character)) return FRENCH_VISUAL_CLASS.OPEN_A;
  if ("eéèêëiîïyÿ".includes(character)) return FRENCH_VISUAL_CLASS.WIDE_EI;
  if ("oôöuùûü".includes(character)) return FRENCH_VISUAL_CLASS.ROUND_OU;
  return undefined;
}

function simpleConsonantClass(
  character: string,
  following: string | undefined,
): FrenchVisualClass {
  if (character === "f" || character === "v") {
    return FRENCH_VISUAL_CLASS.LABIODENTAL_FV;
  }
  if ("tdnlsz".includes(character)) {
    return FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR;
  }
  if (
    character === "j" ||
    (character === "g" && following !== undefined && "eéièêëiîïyÿ".includes(following))
  ) {
    return FRENCH_VISUAL_CLASS.POSTALVEOLAR;
  }
  if (
    "kqgr".includes(character) ||
    (character === "c" && (following === undefined || !"eéièêëiîïyÿ".includes(following)))
  ) {
    return FRENCH_VISUAL_CLASS.VELAR_R;
  }
  if (character === "c") {
    return FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR;
  }
  return FRENCH_VISUAL_CLASS.CONSONANT;
}

function isSilentEnding(
  remaining: string,
  index: number,
  spelling: string,
): boolean {
  if (index === 0) return false;
  if (remaining === "p" && PRONOUNCED_FINAL_P_WORDS.has(spelling)) return false;
  return (
    remaining === "e" ||
    remaining === "es" ||
    /^[sxztdpg]$/u.test(remaining)
  );
}

function nasalRuleApplies(
  spelling: string,
  start: number,
  length: number,
): boolean {
  const nasalMarker = spelling[start + length - 1];
  if (
    nasalMarker === "m" &&
    start > 0 &&
    simpleVowelClass(spelling[start - 1]!) !== undefined
  ) {
    return false;
  }
  const following = spelling[start + length];
  return following === undefined || simpleVowelClass(following) === undefined;
}

function finalWideEnding(
  remaining: string,
  index: number,
  spelling: string,
): number | undefined {
  if (index === 0 || (remaining !== "er" && remaining !== "ez")) return undefined;
  return spelling.endsWith(remaining) ? remaining.length : undefined;
}

function buildExceptionMap(
  custom: Readonly<Record<string, string>> | undefined,
): ReadonlyMap<string, string> {
  const output = new Map<string, string>(
    Object.entries(DEFAULT_FRENCH_PRONUNCIATION_EXCEPTIONS),
  );
  if (custom === undefined) return output;
  if (typeof custom !== "object" || custom === null || Array.isArray(custom)) {
    throw new TypeError("French pronunciation exceptions must be a record");
  }
  const customKeys = new Set<string>();
  for (const rawKey of Object.keys(custom).sort()) {
    const key = normalizeLexeme(rawKey);
    const value = normalizeLexeme(custom[rawKey]!);
    if (key.length === 0 || /\s/u.test(key) || !NORMALIZED_EXCEPTION_VALUE.test(key)) {
      throw new TypeError("French pronunciation exception keys must be single words");
    }
    if (value.length === 0 || !NORMALIZED_EXCEPTION_VALUE.test(value)) {
      throw new TypeError("French pronunciation exception values must be phonetic spellings");
    }
    if (customKeys.has(key)) {
      throw new TypeError(`duplicate normalized French pronunciation exception: ${key}`);
    }
    customKeys.add(key);
    output.set(key, value);
  }
  return output;
}

function normalizeLexeme(value: string): string {
  return value
    .normalize("NFC")
    .toLocaleLowerCase("fr-FR")
    .replace(/[’‘ʼ]/gu, "'")
    .replace(/[‐‑‒–—]/gu, "-")
    .replace(/œ/gu, "oe")
    .replace(/æ/gu, "ae")
    .trim();
}

function unicodeScalarAt(value: string, index: number): string {
  const codePoint = value.codePointAt(index);
  if (codePoint === undefined) {
    throw new RangeError("Unicode scalar index is outside the French text");
  }
  return String.fromCodePoint(codePoint);
}

function normalizeConnector(value: string): "'" | "-" | undefined {
  if (/[’‘ʼ']/u.test(value)) return "'";
  if (/[-‐‑‒–—]/u.test(value)) return "-";
  return undefined;
}

function normalizedBoundaryAt(
  source: string,
  start: number,
): { value: string; end: number } | undefined {
  const character = source[start]!;
  if (character === ".") {
    let end = start + 1;
    while (source[end] === ".") end += 1;
    return { value: end - start >= 2 ? "…" : ".", end };
  }
  if (character === "…") return { value: "…", end: start + 1 };
  if (",;:!?".includes(character)) return { value: character, end: start + 1 };
  if (/[–—]/u.test(character)) return { value: "—", end: start + 1 };
  return undefined;
}

function strongerBoundary(left: string, right: string): string {
  return boundaryDuration(right) > boundaryDuration(left) ? right : left;
}

function boundaryDuration(value: string): number {
  if (value === ",") return 0.6;
  if (value === ";" || value === ":" || value === "—") return 0.9;
  return 1.35;
}

function formatNormalizedTokens(tokens: readonly FrenchPronunciationToken[]): string {
  let output = "";
  for (const token of tokens) {
    if (token.kind === "boundary") {
      output = output.trimEnd() + token.value;
    } else {
      if (output.length > 0 && !output.endsWith(" ") && !/[.!?…,:;—]$/u.test(output)) {
        output += " ";
      } else if (/[.!?…,:;—]$/u.test(output)) {
        output += " ";
      }
      output += token.value;
    }
  }
  return output;
}

function spellSimpleInteger(digits: string): readonly string[] {
  const value = Number(digits);
  if (!Number.isSafeInteger(value) || value > 9_999 || (digits.length > 1 && digits[0] === "0")) {
    return [...digits].map((digit) => SMALL_NUMBERS[Number(digit)]!);
  }
  return spellBelowTenThousand(value).split(" ");
}

const SMALL_NUMBERS = Object.freeze([
  "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept",
  "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze",
  "quinze", "seize",
] as const);

const TENS = Object.freeze(["", "", "vingt", "trente", "quarante", "cinquante", "soixante"] as const);

function spellBelowTenThousand(value: number): string {
  if (value < 1_000) return spellBelowThousand(value);
  const thousands = Math.floor(value / 1_000);
  const remainder = value % 1_000;
  const prefix = thousands === 1 ? "mille" : `${spellBelowThousand(thousands)} mille`;
  return remainder === 0 ? prefix : `${prefix} ${spellBelowThousand(remainder)}`;
}

function spellBelowThousand(value: number): string {
  if (value < 100) return spellBelowHundred(value);
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  const prefix = hundreds === 1 ? "cent" : `${SMALL_NUMBERS[hundreds]!} cent`;
  return remainder === 0 ? `${prefix}${hundreds > 1 ? "s" : ""}` : `${prefix} ${spellBelowHundred(remainder)}`;
}

function spellBelowHundred(value: number): string {
  if (value <= 16) return SMALL_NUMBERS[value]!;
  if (value < 20) return `dix-${SMALL_NUMBERS[value - 10]!}`;
  if (value < 70) {
    const tens = Math.floor(value / 10);
    const unit = value % 10;
    if (unit === 0) return TENS[tens]!;
    return `${TENS[tens]}${unit === 1 ? " et " : "-"}${SMALL_NUMBERS[unit]}`;
  }
  if (value < 80) {
    const remainder = value - 60;
    return `soixante${remainder === 11 ? " et " : "-"}${spellBelowHundred(remainder)}`;
  }
  const remainder = value - 80;
  if (remainder === 0) return "quatre-vingts";
  return `quatre-vingt-${spellBelowHundred(remainder)}`;
}

function assertString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string`);
}
