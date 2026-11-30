import { resolveQueensSpeechLanguage } from "./engine/speech/speech-language.js";

const CONTRACT_VERSION = 6;
const MAX_HEADER_LENGTH = 1_048_576;
const MAX_ITEMS = 65_536;
const freeze = Object.freeze;

function requireValue(condition, message) {
  if (!condition) throw new TypeError("Queens speech contract: " + message);
}
function transcriptValue(value) {
  requireValue(typeof value === "string" && value.length <= 4096 && value.trim().length > 0,
    "requires its transcript (1–4096 UTF-16 units)");
  return value;
}
function languageValue(value) {
  requireValue(typeof value === "string" && value.length > 0, "requires an explicit language");
  return resolveQueensSpeechLanguage(value);
}
function confidenceValue(value) {
  requireValue(Number.isFinite(value) && value >= 0 && value <= 1, "invalid confidence");
  return value;
}
function symbolValue(value) {
  requireValue(typeof value === "string" && value.length > 0 && value.length <= 12 && !/\s/u.test(value), "invalid IPA symbol");
  return value;
}
function span(start, end, previousEnd, maximum = Number.MAX_SAFE_INTEGER) {
  requireValue(Number.isSafeInteger(start) && Number.isSafeInteger(end) &&
    start >= previousEnd && start >= 0 && end > start && end <= maximum, "invalid or overlapping sample span");
}

/**
 * Validates the expanded preparation input without serializing it.
 * @param {unknown} items
 * @returns {import("./buddy/speech/word-alignment.js").QueensWordAlignment}
 */
export function validateQueensWordAlignment(items) {
  requireValue(Array.isArray(items) && items.length > 0 && items.length <= MAX_ITEMS, "alignment must not be empty or oversized");
  let previousEnd = 0;
  return freeze(Array.from(items, item => {
    requireValue(item !== null && typeof item === "object" && !Array.isArray(item) &&
      typeof item.text === "string" && item.text.trim().length > 0 && item.text.length <= 4096, "invalid word");
    span(item.startSample, item.endSample, previousEnd);
    previousEnd = item.endSample;
    const confidence = item.confidence === undefined ? {} : { confidence: confidenceValue(item.confidence) };
    let phones, phonemes;
    if (item.phones !== undefined) {
      requireValue(Array.isArray(item.phones) && item.phones.length > 0 && item.phones.length <= MAX_ITEMS, "invalid phones");
      let previousPhoneEnd = item.startSample;
      phones = freeze(Array.from(item.phones, phone => {
        requireValue(phone !== null && typeof phone === "object" && !Array.isArray(phone), "invalid phone");
        span(phone.startSample, phone.endSample, previousPhoneEnd, item.endSample);
        previousPhoneEnd = phone.endSample;
        return freeze({ symbol: symbolValue(phone.symbol), startSample: phone.startSample, endSample: phone.endSample,
          ...(phone.confidence === undefined ? {} : { confidence: confidenceValue(phone.confidence) }) });
      }));
      phonemes = freeze(phones.map(phone => phone.symbol));
    } else if (item.phonemes !== undefined) {
      requireValue(Array.isArray(item.phonemes) && item.phonemes.length > 0 && item.phonemes.length <= MAX_ITEMS, "invalid phonemes");
      phonemes = freeze(Array.from(item.phonemes, symbolValue));
    }
    return freeze({ text: item.text, startSample: item.startSample, endSample: item.endSample, ...confidence,
      ...(phonemes === undefined ? {} : { phonemes }), ...(phones === undefined ? {} : { phones }) });
  }));
}

function textBoundary(text, index) {
  return !(index > 0 && index < text.length && /[\uD800-\uDBFF]/u.test(text[index - 1]) &&
    /[\uDC00-\uDFFF]/u.test(text[index]));
}

/** JSON body: [version, transcript, language, IPA dictionary, words]. */
/**
 * @param {import("./buddy/speech/word-alignment.js").QueensWordAlignment} items
 * @param {string} transcript
 * @param {import("./engine/speech/speech-language.js").QueensSpeechLanguage} language
 */
export function encodeQueensSpeechContract(items, transcript, language) {
  transcript = transcriptValue(transcript);
  language = languageValue(language);
  const alignment = validateQueensWordAlignment(items);
  const symbols = [], symbolIds = new Map();
  function symbolId(symbol) {
    if (!symbolIds.has(symbol)) { symbolIds.set(symbol, symbols.length); symbols.push(symbol); }
    return symbolIds.get(symbol);
  }
  let textCursor = 0;
  const words = alignment.map(word => {
    const index = transcript.indexOf(word.text, textCursor), end = index + word.text.length;
    const exactSpan = index >= 0 && textBoundary(transcript, index) && textBoundary(transcript, end);
    const reference = exactSpan ? [index, word.text.length] : word.text;
    if (exactSpan) textCursor = end;
    const entry = [reference, word.startSample, word.endSample - word.startSample];
    const payload = word.phones?.map(phone => [symbolId(phone.symbol), phone.startSample - word.startSample,
      phone.endSample - phone.startSample, ...(phone.confidence === undefined ? [] : [phone.confidence])])
      ?? word.phonemes?.map(symbolId);
    if (payload !== undefined || word.confidence !== undefined) entry.push(payload ?? null);
    if (word.confidence !== undefined) entry.push(word.confidence);
    return entry;
  });
  return [CONTRACT_VERSION, transcript, language, symbols, words];
}

/** Decodes once during preparation; no transport objects are created per animation frame. */
/** @param {unknown} payload @returns {import("./speech.js").QueensSpeechContract} */
export function decodeQueensSpeechContract(payload) {
  requireValue(Array.isArray(payload) && payload.length === 5 && payload[0] === CONTRACT_VERSION, "unsupported version or shape");
  const transcript = transcriptValue(payload[1]), language = languageValue(payload[2]);
  const symbols = payload[3], words = payload[4];
  requireValue(Array.isArray(symbols) && symbols.length <= MAX_ITEMS, "invalid IPA dictionary");
  for (const symbol of symbols) symbolValue(symbol);
  requireValue(new Set(symbols).size === symbols.length, "duplicate IPA dictionary entry");
  requireValue(Array.isArray(words) && words.length > 0 && words.length <= MAX_ITEMS, "alignment must not be empty or oversized");
  const symbolAt = id => {
    requireValue(Number.isSafeInteger(id) && id >= 0 && id < symbols.length, "invalid IPA dictionary index");
    return symbols[id];
  };
  let textCursor = 0;
  const alignment = Array.from(words, entry => {
    requireValue(Array.isArray(entry) && entry.length >= 3 && entry.length <= 5, "invalid word tuple");
    const [reference, start, duration, data, confidence] = entry;
    requireValue(Number.isSafeInteger(start) && Number.isSafeInteger(duration) && duration > 0, "invalid word sample offset or duration");
    let text;
    if (typeof reference === "string") {
      text = reference;
    } else {
      requireValue(Array.isArray(reference) && reference.length === 2, "invalid text reference");
      const [offset, length] = reference;
      requireValue(Number.isSafeInteger(offset) && Number.isSafeInteger(length) && offset >= textCursor && length > 0 &&
        Number.isSafeInteger(offset + length) && offset + length <= transcript.length &&
        textBoundary(transcript, offset) && textBoundary(transcript, offset + length), "invalid text span");
      textCursor = offset + length;
      text = transcript.slice(offset, textCursor);
    }
    const word = { text, startSample: start, endSample: start + duration };
    if (entry.length === 5) word.confidence = confidenceValue(confidence);
    if (entry.length >= 4) {
      requireValue(data !== null || entry.length === 5, "empty phone slot");
      if (data !== null) {
        requireValue(Array.isArray(data) && data.length > 0 && data.length <= MAX_ITEMS, "invalid phone payload");
        if (Array.isArray(data[0])) {
          word.phones = Array.from(data, phone => {
            requireValue(Array.isArray(phone) && (phone.length === 3 || phone.length === 4), "invalid phone tuple");
            const [id, offset, length] = phone;
            requireValue(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(length) && length > 0 &&
              Number.isSafeInteger(start + offset), "invalid phone sample offset or duration");
            return { symbol: symbolAt(id), startSample: start + offset, endSample: start + offset + length,
              ...(phone.length === 4 ? { confidence: confidenceValue(phone[3]) } : {}) };
          });
        } else { word.phonemes = Array.from(data, symbolAt); }
      }
    }
    return word;
  });
  return freeze({ transcript, language, wordAlignment: validateQueensWordAlignment(alignment) });
}

/**
 * @param {import("./buddy/speech/word-alignment.js").QueensWordAlignment} items
 * @param {string} transcript
 * @param {import("./engine/speech/speech-language.js").QueensSpeechLanguage} language
 */
export function encodeQueensWordAlignmentHeader(items, transcript, language) {
  const json = JSON.stringify(encodeQueensSpeechContract(items, transcript, language));
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  const result = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
  requireValue(result.length <= MAX_HEADER_LENGTH, "header is oversized");
  return result;
}

/** @param {unknown} value @returns {import("./speech.js").QueensSpeechContract | undefined} */
export function decodeQueensSpeechContractHeader(value) {
  if (value === undefined || value === null || value === "") return undefined;
  requireValue(typeof value === "string" && value.length <= MAX_HEADER_LENGTH && /^[A-Za-z0-9_-]+$/u.test(value) &&
    value.length % 4 !== 1, "malformed header encoding");
  let payload;
  try {
    const binary = atob(value.replace(/-/gu, "+").replace(/_/gu, "/"));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (cause) { throw new TypeError("Queens speech contract: malformed header", { cause }); }
  return decodeQueensSpeechContract(payload);
}
