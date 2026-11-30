import { hasPronounceableSpeechText } from "./speech-text-contract.js";
import {
  isUnicodeGraphemeContinuation,
  normalizeUnicodeSpeechWhitespace,
  trimUnicodeGraphemeSafe,
  unicodeGraphemeBoundaries,
  UnsafeUnicodeTextNormalizationError,
} from "./unicode-text-normalization.js";

export const TTS_SEGMENT_MAX_CHARACTERS = 180;

const SENTENCE_BOUNDARY = /(?<=[.!?…])\s+/gu;
const SOFT_BOUNDARY_BEFORE = /\s/u;
const SOFT_BOUNDARY_AFTER = /[,;:—–-]/u;
function isSoftSplitPosition(text, position) {
  const current = unicodeScalarAtOrEmpty(text, position);
  const next = unicodeScalarAtOrEmpty(text, position + current.length);
  if (/\s/u.test(current) && isUnicodeGraphemeContinuation(next)) return false;
  return (
    SOFT_BOUNDARY_BEFORE.test(current) ||
    SOFT_BOUNDARY_AFTER.test(text[position - 1] ?? "")
  );
}

function unicodeScalarAtOrEmpty(text, position) {
  const codePoint = text.codePointAt(position);
  return codePoint === undefined ? "" : String.fromCodePoint(codePoint);
}

function splitSentenceUnits(text) {
  const boundarySet = new Set(unicodeGraphemeBoundaries(text));
  const units = [];
  let start = 0;
  for (const match of text.matchAll(SENTENCE_BOUNDARY)) {
    const separatorStart = match.index;
    const separatorEnd = separatorStart + match[0].length;
    if (!boundarySet.has(separatorEnd)) continue;
    units.push(text.slice(start, separatorStart));
    start = separatorEnd;
  }
  units.push(text.slice(start));
  return units;
}

function keepUnicodeGraphemeIntact(text, position, minimum, maximum) {
  const boundaries = unicodeGraphemeBoundaries(text);
  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    if (position === start || position === end) return position;
    if (position < start || position > end) continue;
    if (end <= maximum) return end;
    // Relaxing the minimum may add one later segment, but never exceeds the
    // per-request maximum and avoids splitting a scalar/graphème at an exact
    // capacity boundary.
    if (start > 0) return start;
    throw new UnsafeUnicodeTextNormalizationError(
      "One Unicode grapheme exceeds the TTS segment size limit",
    );
  }
  if (position >= minimum && position <= maximum) return position;
  throw new Error("Unable to locate the TTS text boundary");
}

function splitLongUnit(unit, maximumCharacters, initialSeparatorBefore = "") {
  const chunks = [];
  let remaining = trimUnicodeGraphemeSafe(unit);
  let separatorBefore = initialSeparatorBefore;
  while (remaining.length > maximumCharacters) {
    const chunksRemaining = Math.ceil(remaining.length / maximumCharacters);
    const idealBoundary = Math.round(remaining.length / chunksRemaining);
    const minimumBoundary = Math.max(
      1,
      remaining.length - (chunksRemaining - 1) * maximumCharacters,
    );
    const maximumBoundary = Math.min(maximumCharacters, remaining.length - 1);
    let boundary = -1;
    for (let distance = 0; distance <= maximumCharacters; distance += 1) {
      const before = idealBoundary - distance;
      if (
        before >= minimumBoundary &&
        before <= maximumBoundary &&
        isSoftSplitPosition(remaining, before)
      ) {
        boundary = before;
        break;
      }
      const after = idealBoundary + distance;
      if (
        after !== before &&
        after >= minimumBoundary &&
        after <= maximumBoundary &&
        isSoftSplitPosition(remaining, after)
      ) {
        boundary = after;
        break;
      }
    }
    if (boundary < 0) boundary = idealBoundary;
    boundary = keepUnicodeGraphemeIntact(
      remaining,
      boundary,
      minimumBoundary,
      maximumBoundary,
    );
    const left = remaining.slice(0, boundary);
    const right = remaining.slice(boundary);
    const chunk = trimUnicodeGraphemeSafe(left);
    if (chunk.length === 0) {
      throw new Error("Unable to split TTS text into non-empty segments");
    }
    chunks.push({ separatorBefore, text: chunk });
    separatorBefore = /\s$/u.test(left) || /^\s/u.test(right) ? " " : "";
    remaining = trimUnicodeGraphemeSafe(right);
  }
  if (remaining.length > 0) {
    chunks.push({ separatorBefore, text: remaining });
  }
  return chunks;
}

function joinUnitRange(units, start = 0, end = units.length) {
  let result = "";
  for (let index = start; index < end; index += 1) {
    if (index > start) result += units[index].separatorBefore;
    result += units[index].text;
  }
  return result;
}

function minimumSegmentCount(units, maximumCharacters) {
  let count = 1;
  let length = 0;
  for (const unit of units) {
    const candidateLength = length === 0
      ? unit.text.length
      : length + unit.separatorBefore.length + unit.text.length;
    if (candidateLength <= maximumCharacters) {
      length = candidateLength;
    } else {
      count += 1;
      length = unit.text.length;
    }
  }
  return count;
}

function balancedSegments(units, maximumCharacters) {
  const segmentCount = minimumSegmentCount(units, maximumCharacters);
  if (segmentCount === 1) return [joinUnitRange(units)];

  const totalLength = joinUnitRange(units).length;
  const targetLength = totalLength / segmentCount;
  const costs = Array.from(
    { length: segmentCount + 1 },
    () => new Float64Array(units.length + 1).fill(Number.POSITIVE_INFINITY),
  );
  const boundaries = Array.from(
    { length: segmentCount + 1 },
    () => new Int32Array(units.length + 1).fill(-1),
  );
  costs[0][0] = 0;

  for (let group = 1; group <= segmentCount; group += 1) {
    for (let end = group; end <= units.length; end += 1) {
      let length = 0;
      for (let start = end - 1; start >= group - 1; start -= 1) {
        length += units[start].text.length;
        if (start < end - 1) {
          length += units[start + 1].separatorBefore.length;
        }
        if (length > maximumCharacters) break;
        const previousCost = costs[group - 1][start];
        if (!Number.isFinite(previousCost)) continue;
        const delta = length - targetLength;
        const cost = previousCost + delta * delta;
        if (cost < costs[group][end]) {
          costs[group][end] = cost;
          boundaries[group][end] = start;
        }
      }
    }
  }

  const segments = new Array(segmentCount);
  let end = units.length;
  for (let group = segmentCount; group > 0; group -= 1) {
    const start = boundaries[group][end];
    if (start < 0) {
      throw new Error("Unable to balance TTS segments within their size limit");
    }
    segments[group - 1] = joinUnitRange(units, start, end);
    end = start;
  }
  return segments;
}

/**
 * Bound each independent voice-cloning generation so its prosody cannot drift
 * over a long paragraph. Sentence boundaries are preferred; clauses and words
 * are only used when one sentence exceeds the target size.
 */
export function segmentTtsText(
  text,
  maximumCharacters = TTS_SEGMENT_MAX_CHARACTERS,
) {
  if (!Number.isSafeInteger(maximumCharacters) || maximumCharacters < 32) {
    throw new RangeError("TTS segment size must be an integer of at least 32");
  }
  const normalized = normalizeUnicodeSpeechWhitespace(String(text ?? ""));
  if (normalized.length === 0) return [];

  const units = splitSentenceUnits(normalized).flatMap((unit, index) =>
    splitLongUnit(unit, maximumCharacters, index === 0 ? "" : " "),
  );
  return balancedSegments(units, maximumCharacters);
}

/**
 * Segment only when every independently synthesized fragment can also be
 * consumed by the deterministic phonetic runtime. `null` lets UI and HTTP
 * callers reject pathological punctuation/emoji runs before any synthesis.
 */
export function segmentPronounceableTtsText(
  text,
  maximumCharacters = TTS_SEGMENT_MAX_CHARACTERS,
  language = "fr",
) {
  let segments;
  try {
    segments = segmentTtsText(text, maximumCharacters);
  } catch (error) {
    if (error instanceof UnsafeUnicodeTextNormalizationError) return null;
    throw error;
  }
  return segments.length > 0 && segments.every(segment => hasPronounceableSpeechText(segment, language))
    ? segments
    : null;
}
