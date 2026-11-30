export { hasPronounceableSpeechText } from
  "./engine/speech/pronounceable-speech.js";
import {
  normalizeUnicodeSpeechWhitespace,
  UnsafeUnicodeTextNormalizationError,
} from "./unicode-text-normalization.js";

export function normalizeSpeechTextInput(value) {
  if (typeof value !== "string") return null;
  try {
    return normalizeUnicodeSpeechWhitespace(value);
  } catch (error) {
    if (error instanceof UnsafeUnicodeTextNormalizationError) return null;
    throw error;
  }
}
