import { VISUAL_CLASS as V, type VisualClass } from "./visual-pronunciation.js";
import { resolveIpaVisualPhone } from "./ipa-visual-phone.js";

const SMALL = [
  "zero", "um", "dois", "tres", "quatro", "cinco", "seis", "sete", "oito", "nove",
  "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis",
  "dezessete", "dezoito", "dezenove",
];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

function spellInteger(value: number): string {
  if (value < 20) return SMALL[value]!;
  if (value < 100) return TENS[Math.floor(value / 10)]! + (value % 10 ? "e" + spellInteger(value % 10) : "");
  if (value === 100) return "cem";
  if (value < 1000) return HUNDREDS[Math.floor(value / 100)]! + (value % 100 ? "e" + spellInteger(value % 100) : "");
  const remainder = value % 1000;
  return (value < 2000 ? "" : spellInteger(Math.floor(value / 1000))) + "mil" +
    (remainder ? (remainder < 100 || remainder % 100 === 0 ? "e" : "") + spellInteger(remainder) : "");
}

/** Matching only; measured IPA is the only pronunciation source. */
export function portugueseSpeechAlignmentKey(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/\bcatorze\b/gu, "quatorze")
    .replace(/[0-9]+/g, digits => {
      const value = Number(digits);
      return value <= 9999 && (digits.length === 1 || digits[0] !== "0")
        ? spellInteger(value) : [...digits].map(digit => SMALL[Number(digit)]!).join("");
    })
    .replace(/[^\p{L}]/gu, "");
}

const PHONE_CLASSES: Readonly<Record<string, readonly VisualClass[]>> = Object.freeze({
  p: [V.BILABIAL_CLOSE], b: [V.BILABIAL_CLOSE], m: [V.BILABIAL_CLOSE], "ɱ": [V.BILABIAL_CLOSE],
  f: [V.LABIODENTAL_FV], v: [V.LABIODENTAL_FV],
  t: [V.DENTAL_ALVEOLAR], d: [V.DENTAL_ALVEOLAR], n: [V.DENTAL_ALVEOLAR], l: [V.DENTAL_ALVEOLAR],
  "ɾ": [V.DENTAL_ALVEOLAR], r: [V.RHOTIC], "ɫ": [V.DENTAL_ALVEOLAR],
  "ɲ": [V.PALATAL_GLIDE], "ʎ": [V.PALATAL_GLIDE],
  s: [V.SIBILANT_SZ], z: [V.SIBILANT_SZ],
  "ʃ": [V.POSTALVEOLAR], "ʒ": [V.POSTALVEOLAR], "tʃ": [V.POSTALVEOLAR], "dʒ": [V.POSTALVEOLAR],
  k: [V.VELAR_R], g: [V.VELAR_R], "ɡ": [V.VELAR_R], "ŋ": [V.VELAR_R],
  x: [V.CONSONANT], h: [V.CONSONANT], "ɦ": [V.CONSONANT], "ʔ": [V.CONSONANT],
  "ʁ": [V.RHOTIC], "ʀ": [V.RHOTIC], "χ": [V.RHOTIC],
  "ɹ": [V.ENGLISH_R], "ɻ": [V.ENGLISH_R],
  j: [V.PALATAL_GLIDE], w: [V.LABIAL_GLIDE],
  a: [V.OPEN_A], "ɑ": [V.OPEN_A], "ɐ": [V.SCHWA], "æ": [V.SCHWA],
  e: [V.WIDE_EI], i: [V.WIDE_EI], "ɪ": [V.WIDE_EI],
  // Some pt-br phonemizers emit y for unstressed /i/, not French /y/.
  y: [V.WIDE_EI], "ɛ": [V.OPEN_MID], "ə": [V.SCHWA], "ɨ": [V.SCHWA],
  o: [V.ROUND_OU], "ɔ": [V.ROUND_OU], u: [V.ROUND_OU], "ʊ": [V.ROUND_OU],
});
for (const classes of Object.values(PHONE_CLASSES)) Object.freeze(classes);

/** Nasality is not a lip seal. Only explicit bilabial consonants close the lips. */
export function portuguesePhoneVisualClasses(symbol: string): readonly VisualClass[] {
  return resolvePortuguesePhone(symbol).classes;
}

export function resolvePortuguesePhone(symbol: string) {
  return resolveIpaVisualPhone(symbol, PHONE_CLASSES);
}
