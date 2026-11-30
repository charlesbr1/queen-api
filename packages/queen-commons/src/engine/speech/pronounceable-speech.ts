import { resolveQueensSpeechLanguage } from "./speech-language.js";

export function hasPronounceableSpeechText(value: unknown, language: unknown = "fr"): value is string {
  resolveQueensSpeechLanguage(language);
  // Speech services may spell a letter (including French H), a Unicode
  // numeral or a name that a local spelling rule cannot pronounce.
  return typeof value === "string" && /[\p{L}\p{N}]/u.test(value.normalize("NFKC"));
}
