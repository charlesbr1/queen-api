const SERVICE_LANGUAGES = Object.freeze({
  fr: "French", en: "English", "pt-BR": "Portuguese", "es-419": "Spanish", it: "Italian", de: "German",
} as const);

export type QueensSpeechLanguage = keyof typeof SERVICE_LANGUAGES;

/** Canonical language travels with each finite audio/text/phone segment. */
export function resolveQueensSpeechLanguage(value: unknown = "fr"): QueensSpeechLanguage {
  if (typeof value === "string" && Object.hasOwn(SERVICE_LANGUAGES, value)) return value as QueensSpeechLanguage;
  throw new RangeError("Unsupported speech language; expected fr, en, pt-BR, es-419, it or de");
}

export function speechServiceLanguage(language: QueensSpeechLanguage) {
  return SERVICE_LANGUAGES[resolveQueensSpeechLanguage(language)];
}
