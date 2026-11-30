import { VISUAL_CLASS as V, type VisualClass } from "./visual-pronunciation.js";
import { resolveIpaVisualPhone } from "./ipa-visual-phone.js";

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function spellInteger(value: number): string {
  if (value < 20) return SMALL[value]!;
  if (value < 100) return TENS[Math.floor(value / 10)]! + (value % 10 ? spellInteger(value % 10) : "");
  const divisor = value < 1000 ? 100 : 1000;
  return spellInteger(Math.floor(value / divisor)) + (divisor === 100 ? "hundred" : "thousand") + (value % divisor ? spellInteger(value % divisor) : "");
}

/** Comparison only: never invent a pronunciation from English spelling. */
export function englishSpeechAlignmentKey(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[0-9]+/g, digits => {
      const value = Number(digits);
      return value <= 9999 && (digits.length === 1 || digits[0] !== "0")
        ? spellInteger(value)
        : [...digits].map(digit => SMALL[Number(digit)]!).join("");
    })
    .replace(/[^\p{L}]/gu, "");
}

const PHONE_CLASSES: Readonly<Record<string, readonly VisualClass[]>> = Object.freeze({
  p: [V.BILABIAL_CLOSE], b: [V.BILABIAL_CLOSE], m: [V.BILABIAL_CLOSE], "ɱ": [V.BILABIAL_CLOSE],
  f: [V.LABIODENTAL_FV], v: [V.LABIODENTAL_FV],
  t: [V.DENTAL_ALVEOLAR], d: [V.DENTAL_ALVEOLAR], n: [V.DENTAL_ALVEOLAR], l: [V.DENTAL_ALVEOLAR],
  "θ": [V.DENTAL_ALVEOLAR], "ð": [V.DENTAL_ALVEOLAR], "ɾ": [V.DENTAL_ALVEOLAR], "ɫ": [V.DENTAL_ALVEOLAR],
  s: [V.SIBILANT_SZ], z: [V.SIBILANT_SZ],
  "ʃ": [V.POSTALVEOLAR], "ʒ": [V.POSTALVEOLAR], "tʃ": [V.POSTALVEOLAR], "dʒ": [V.POSTALVEOLAR],
  k: [V.VELAR_R], g: [V.VELAR_R], "ɡ": [V.VELAR_R], "ŋ": [V.VELAR_R], x: [V.VELAR_R],
  h: [V.CONSONANT], "ʔ": [V.CONSONANT],
  r: [V.ENGLISH_R], "ɹ": [V.ENGLISH_R], "ɻ": [V.ENGLISH_R], "ɚ": [V.ENGLISH_R], "ɝ": [V.ENGLISH_R],
  j: [V.PALATAL_GLIDE], w: [V.LABIAL_GLIDE], "ʍ": [V.LABIAL_GLIDE],
  a: [V.OPEN_A], "ɑ": [V.OPEN_A], "æ": [V.OPEN_A], "ʌ": [V.OPEN_A], "ɐ": [V.SCHWA], "ɒ": [V.ROUND_OU],
  e: [V.WIDE_EI], i: [V.WIDE_EI], "ɪ": [V.WIDE_EI], "ɛ": [V.OPEN_MID], "ɜ": [V.OPEN_MID],
  o: [V.ROUND_OU], "ɔ": [V.ROUND_OU], u: [V.ROUND_OU], "ʊ": [V.ROUND_OU],
  "ə": [V.SCHWA], "ᵻ": [V.SCHWA],
  "eɪ": [V.OPEN_MID, V.WIDE_EI], "aɪ": [V.OPEN_A, V.WIDE_EI], "ɑɪ": [V.OPEN_A, V.WIDE_EI],
  "aʊ": [V.OPEN_A, V.ROUND_OU], "ɑʊ": [V.OPEN_A, V.ROUND_OU], "ɔɪ": [V.ROUND_OU, V.WIDE_EI],
  "oʊ": [V.ROUND_OU], "əʊ": [V.SCHWA, V.ROUND_OU],
  "ɪə": [V.WIDE_EI, V.SCHWA], "ɛə": [V.OPEN_MID, V.SCHWA], "eə": [V.OPEN_MID, V.SCHWA], "ʊə": [V.ROUND_OU, V.SCHWA],
  "əl": [V.DENTAL_ALVEOLAR], "n̩": [V.DENTAL_ALVEOLAR], "l̩": [V.DENTAL_ALVEOLAR],
  "əɹ": [V.SCHWA, V.ENGLISH_R], "ɜɹ": [V.OPEN_MID, V.ENGLISH_R], "ɪɹ": [V.WIDE_EI, V.ENGLISH_R],
  "ɔɹ": [V.ROUND_OU, V.ENGLISH_R], "ɑɹ": [V.OPEN_A, V.ENGLISH_R], "ɛɹ": [V.OPEN_MID, V.ENGLISH_R],
  "eɹ": [V.WIDE_EI, V.ENGLISH_R], "ʊɹ": [V.ROUND_OU, V.ENGLISH_R], "aɪɹ": [V.OPEN_A, V.WIDE_EI, V.ENGLISH_R],
});
for (const classes of Object.values(PHONE_CLASSES)) Object.freeze(classes);

export function resolveEnglishPhone(symbol: string) {
  return resolveIpaVisualPhone(symbol, PHONE_CLASSES);
}

/** Native targets retain their calibration; compound IPA keeps its phases. */
export function englishPhoneVisualClasses(symbol: string): readonly VisualClass[] {
  return resolveEnglishPhone(symbol).classes;
}
