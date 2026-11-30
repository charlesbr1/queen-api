import { VISUAL_CLASS as V, type VisualClass } from "./visual-pronunciation.js";
import { resolveIpaVisualPhone } from "./ipa-visual-phone.js";

const SMALL = ["zero", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove",
  "dieci", "undici", "dodici", "tredici", "quattordici", "quindici", "sedici", "diciassette", "diciotto", "diciannove"];
const TENS = ["", "", "venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];

function spellInteger(value: number): string {
  if (value < 20) return SMALL[value]!;
  if (value < 100) {
    const unit = value % 10, tens = TENS[Math.floor(value / 10)]!;
    return (unit === 1 || unit === 8 ? tens.slice(0, -1) : tens) + (unit ? SMALL[unit]! : "");
  }
  if (value < 1000) {
    const remainder = value % 100;
    return (value < 200 ? "" : SMALL[Math.floor(value / 100)]) + "cento" + (remainder ? spellInteger(remainder) : "");
  }
  return (value < 2000 ? "mille" : SMALL[Math.floor(value / 1000)]! + "mila") +
    (value % 1000 ? spellInteger(value % 1000) : "");
}

/** Identity matching only. Measured IPA supplies every mouth gesture. */
export function italianSpeechAlignmentKey(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[0-9]+/g, digits => {
      const value = Number(digits);
      return value <= 9999 && (digits.length === 1 || digits[0] !== "0")
        ? spellInteger(value) : [...digits].map(digit => SMALL[Number(digit)]!).join("");
    })
    .replace(/\bun(?:a)?\b/gu, "uno")
    // Numeral compounds may lose their final vowel before a following noun.
    .replace(/\b([\p{L}]*(?:vent|trent|quarant|cinquant|sessant|settant|ottant|novant|cento?|mille|mila))un\b/gu, "$1uno")
    .replace(/[^\p{L}]/gu, "")
    // Both elided and unelided hundred compounds are legitimate spellings.
    .replace(/cento(?=uno|otto|ottanta|undici)/gu, "cent");
}

const PHONE_CLASSES: Readonly<Record<string, readonly VisualClass[]>> = Object.freeze({
  p: [V.BILABIAL_CLOSE], b: [V.BILABIAL_CLOSE], m: [V.BILABIAL_CLOSE],
  f: [V.LABIODENTAL_FV], v: [V.LABIODENTAL_FV], "ɱ": [V.LABIODENTAL_FV],
  t: [V.DENTAL_ALVEOLAR], d: [V.DENTAL_ALVEOLAR], n: [V.DENTAL_ALVEOLAR], l: [V.DENTAL_ALVEOLAR],
  r: [V.DENTAL_ALVEOLAR], "ɾ": [V.DENTAL_ALVEOLAR],
  s: [V.SIBILANT_SZ], z: [V.SIBILANT_SZ], ts: [V.SIBILANT_SZ], dz: [V.SIBILANT_SZ],
  tts: [V.SIBILANT_SZ], ddz: [V.SIBILANT_SZ],
  "ʃ": [V.POSTALVEOLAR], "ʒ": [V.POSTALVEOLAR], "tʃ": [V.POSTALVEOLAR], "dʒ": [V.POSTALVEOLAR],
  "ttʃ": [V.POSTALVEOLAR], "ddʒ": [V.POSTALVEOLAR],
  k: [V.VELAR_R], g: [V.VELAR_R], "ɡ": [V.VELAR_R], "ŋ": [V.VELAR_R],
  "ɲ": [V.PALATAL_GLIDE], "ʎ": [V.PALATAL_GLIDE], j: [V.PALATAL_GLIDE], w: [V.LABIAL_GLIDE],
  a: [V.OPEN_A], "ɑ": [V.OPEN_A], "ɐ": [V.OPEN_A],
  e: [V.WIDE_EI], i: [V.WIDE_EI], "ɪ": [V.WIDE_EI], "ɛ": [V.OPEN_MID],
  o: [V.ROUND_OU], u: [V.ROUND_OU], "ɔ": [V.ROUND_OU], "ʊ": [V.ROUND_OU],
  h: [V.CONSONANT], x: [V.CONSONANT],
});
for (const classes of Object.values(PHONE_CLASSES)) Object.freeze(classes);

/** Geminates retain their measured duration, not a second mouth excursion. */
export function resolveItalianPhone(symbol: string) {
  return resolveIpaVisualPhone(symbol, PHONE_CLASSES);
}

export function italianPhoneVisualClasses(symbol: string): readonly VisualClass[] {
  return resolveItalianPhone(symbol).classes;
}
