import readings from "./speech-digit-readings.json" with { type: "json" };
import { speechServiceLanguage } from "@cercle/queen-commons/internal/engine/speech/speech-language";

/** Keep lengthy identifiers unambiguous for synthesis and forced alignment. */
export function speechSynthesisText(text, language = "fr") {
  const digits = readings[speechServiceLanguage(language)];
  return text.replace(/\p{Nd}{10,}/gu, token => [...token].map(character => {
    const point = character.codePointAt(0);
    let zero = point;
    while (zero > 0 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    return digits[(point - zero) % 10];
  }).join(" "));
}
