const GRAPHEME_EXTEND = /\p{M}/u;
const EMOJI_MODIFIER = /[\u{1F3FB}-\u{1F3FF}]/u;
const VARIATION_SELECTOR = /[\uFE0E\uFE0F\u{E0100}-\u{E01EF}]/u;
const EMOJI_TAG = /[\u{E0020}-\u{E007F}]/u;
const ZERO_WIDTH_JOINER = "\u200D";
const LATIN_SCRIPT = /\p{Script=Latin}/u;
const LETTER = /\p{L}/u;
const FALLBACK_SIMPLE_NONLETTER = /^[0-9\s.,;:!?…'"«»()\[\]{}\-‐‑‒–—/\\]$/u;

export class UnsafeUnicodeTextNormalizationError extends Error {}

export function isUnicodeGraphemeContinuation(character) {
  return (
    character === ZERO_WIDTH_JOINER ||
    GRAPHEME_EXTEND.test(character) ||
    VARIATION_SELECTOR.test(character) ||
    EMOJI_MODIFIER.test(character) ||
    EMOJI_TAG.test(character)
  );
}

function fallbackUnicodeGraphemeBoundaries(text) {
  const boundaries = [0];
  let offset = 0;
  let previousIsSimple = false;
  for (const character of text) {
    const isSimple =
      (LETTER.test(character) && LATIN_SCRIPT.test(character)) ||
      FALLBACK_SIMPLE_NONLETTER.test(character);
    // Without Intl.Segmenter, cut only between two independently safe French
    // scalars. Any unfamiliar script, combining sequence, emoji or joiner is
    // conservatively grouped with both neighbours. This may reject a rare
    // oversized cluster, but it cannot tear an unknown grapheme.
    if (offset > 0 && previousIsSimple && isSimple) boundaries.push(offset);
    offset += character.length;
    previousIsSimple = isSimple;
  }
  boundaries.push(text.length);
  return boundaries;
}

export function unicodeGraphemeBoundaries(text) {
  if (typeof Intl.Segmenter !== "function") {
    return fallbackUnicodeGraphemeBoundaries(text);
  }
  const segmenter = new Intl.Segmenter("fr", { granularity: "grapheme" });
  const boundaries = Array.from(
    segmenter.segment(text),
    (grapheme) => grapheme.index,
  );
  boundaries.push(text.length);
  return boundaries;
}

export function trimUnicodeGraphemeSafe(text) {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  if (start === 0 && end === text.length) return text;
  const boundaries = new Set(unicodeGraphemeBoundaries(text));
  if (!boundaries.has(start) || !boundaries.has(end)) {
    throw new UnsafeUnicodeTextNormalizationError(
      "Whitespace trimming would split a Unicode grapheme",
    );
  }
  return start >= end ? "" : text.slice(start, end);
}

export function normalizeUnicodeSpeechWhitespace(text) {
  const trimmed = trimUnicodeGraphemeSafe(text);
  if (trimmed.length === 0) return "";

  const boundaries = unicodeGraphemeBoundaries(trimmed);
  let normalized = "";
  let pendingSpace = false;
  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const grapheme = trimmed.slice(boundaries[index], boundaries[index + 1]);
    if (/^\s+$/u.test(grapheme)) {
      pendingSpace = normalized.length > 0;
      continue;
    }
    if (pendingSpace) normalized += " ";
    normalized += grapheme;
    pendingSpace = false;
  }
  return normalized;
}
