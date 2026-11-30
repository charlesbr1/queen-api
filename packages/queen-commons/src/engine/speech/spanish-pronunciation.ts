import { VISUAL_CLASS as V, type VisualClass } from "./visual-pronunciation.js";
import { resolveIpaVisualPhone } from "./ipa-visual-phone.js";

const SMALL = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
  "diez", "once", "doce", "trece", "catorce", "quince", "dieciseis", "diecisiete", "dieciocho", "diecinueve",
  "veinte", "veintiuno", "veintidos", "veintitres", "veinticuatro", "veinticinco", "veintiseis", "veintisiete", "veintiocho", "veintinueve"];
const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const HUNDREDS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

function spellInteger(value: number): string {
  if (value < 30) return SMALL[value]!;
  if (value < 100) return TENS[Math.floor(value / 10)]! + (value % 10 ? "y" + spellInteger(value % 10) : "");
  if (value === 100) return "cien";
  if (value < 1000) return HUNDREDS[Math.floor(value / 100)]! + (value % 100 ? spellInteger(value % 100) : "");
  return (value < 2000 ? "" : spellInteger(Math.floor(value / 1000))) + "mil" +
    (value % 1000 ? spellInteger(value % 1000) : "");
}

/** Text identity only. Timed IPA, never spelling, supplies the pronunciation. */
export function spanishSpeechAlignmentKey(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[0-9]+/g, digits => {
      const value = Number(digits);
      return value <= 9999 && (digits.length === 1 || digits[0] !== "0")
        ? spellInteger(value) : [...digits].map(digit => SMALL[Number(digit)]!).join("");
    })
    // An aligner may expand 21 libros / 21 páginas with apocope or agreement.
    .replace(/\bveintiun(?:a)?\b/gu, "veintiuno")
    .replace(/\bun(?:a)?\b/gu, "uno")
    .replace(/\b(doscient|trescient|cuatrocient|quinient|seiscient|setecient|ochocient|novecient)as\b/gu, "$1os")
    .replace(/[^\p{L}]/gu, "");
}

const PHONE_CLASSES: Readonly<Record<string, readonly VisualClass[]>> = Object.freeze({
  p: [V.BILABIAL_CLOSE], b: [V.BILABIAL_CLOSE], m: [V.BILABIAL_CLOSE],
  // Spanish /b/ lenition: lips approach without a stop seal or tooth contact.
  "β": [V.BILABIAL_APPROXIMANT], "ɸ": [V.BILABIAL_APPROXIMANT],
  f: [V.LABIODENTAL_FV], v: [V.LABIODENTAL_FV], "ɱ": [V.LABIODENTAL_FV],
  t: [V.DENTAL_ALVEOLAR], d: [V.DENTAL_ALVEOLAR], n: [V.DENTAL_ALVEOLAR], l: [V.DENTAL_ALVEOLAR],
  "ð": [V.DENTAL_ALVEOLAR], "θ": [V.DENTAL_ALVEOLAR], "ɾ": [V.DENTAL_ALVEOLAR], r: [V.DENTAL_ALVEOLAR],
  s: [V.SIBILANT_SZ], z: [V.SIBILANT_SZ],
  "tʃ": [V.POSTALVEOLAR], "dʒ": [V.POSTALVEOLAR], "ʃ": [V.POSTALVEOLAR], "ʒ": [V.POSTALVEOLAR],
  k: [V.VELAR_R], g: [V.VELAR_R], "ɡ": [V.VELAR_R], "ɣ": [V.VELAR_R], "ŋ": [V.VELAR_R],
  x: [V.CONSONANT], "χ": [V.CONSONANT], h: [V.CONSONANT], "ɦ": [V.CONSONANT],
  "ɲ": [V.PALATAL_GLIDE], "ʎ": [V.PALATAL_GLIDE], "ʝ": [V.PALATAL_GLIDE], j: [V.PALATAL_GLIDE],
  w: [V.LABIAL_GLIDE],
  a: [V.OPEN_A], "ɑ": [V.OPEN_A], "ɐ": [V.OPEN_A],
  e: [V.WIDE_EI], i: [V.WIDE_EI], "ɪ": [V.WIDE_EI], "ɛ": [V.OPEN_MID],
  o: [V.ROUND_OU], u: [V.ROUND_OU], "ɔ": [V.ROUND_OU], "ʊ": [V.ROUND_OU],
});
for (const classes of Object.values(PHONE_CLASSES)) Object.freeze(classes);

/** Dialect and loan-word variants use the shared compositional IPA resolver. */
export function resolveSpanishPhone(symbol: string) {
  return resolveIpaVisualPhone(symbol, PHONE_CLASSES);
}

export function spanishPhoneVisualClasses(symbol: string): readonly VisualClass[] {
  return resolveSpanishPhone(symbol).classes;
}
