import { VISUAL_CLASS as V, type VisualClass } from "./visual-pronunciation.js";
import { resolveIpaVisualPhone } from "./ipa-visual-phone.js";

const SMALL = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun",
  "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
const TENS = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];
function spellInteger(value: number): string {
  if (value < 20) return SMALL[value]!;
  if (value < 100) return (value % 10 ? (value % 10 === 1 ? "ein" : SMALL[value % 10]) + "und" : "") + TENS[Math.floor(value / 10)];
  const divisor = value < 1000 ? 100 : value < 1000000 ? 1000 : 1000000;
  const prefix = Math.floor(value / divisor);
  return (prefix === 1 ? (divisor === 1000000 ? "eine" : "ein") : spellInteger(prefix)) +
    (divisor === 100 ? "hundert" : divisor === 1000 ? "tausend" : prefix === 1 ? "million" : "millionen") +
    (value % divisor ? spellInteger(value % divisor) : "");
}

function foldSpelling(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/gu, "ss");
}

function compactNumberWords(text: string): string {
  return foldSpelling(text)
    .replace(/\bein(?:s|e|en|em|er|es)?\b/gu, "eins")
    .replace(/[^\p{L}]/gu, "")
    .replace(/eins(?=und(?:zwanzig|dreissig|vierzig|funfzig|sechzig|siebzig|achtzig|neunzig))/gu, "ein")
    // Optional "ein" stays optional inside a larger compound as well.
    .replace(/eins?(?=hundert|tausend)/gu, "")
    .replace(/eine(?=million)/gu, "eins");
}

const HUNDRED_READINGS = new Map(Array.from({ length: 90 }, (_, index) => {
  const hundreds = index + 10;
  return [compactNumberWords(spellInteger(hundreds)) + "hundert", compactNumberWords(spellInteger(hundreds * 100))];
}));
const HUNDRED_READING_PATTERN = new RegExp([...HUNDRED_READINGS.keys()].sort((a, b) => b.length - a.length).join("|"), "gu");
const ROMAN_VALUES: Readonly<Record<string, number>> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

function expandRomanGlyph(character: string): string {
  const letters = character.normalize("NFKC").toLowerCase();
  if (!/^[ivxlcdm]+$/u.test(letters)) return character;
  let value = 0;
  for (let index = 0; index < letters.length; index++) {
    const current = ROMAN_VALUES[letters[index]!]!, next = ROMAN_VALUES[letters[index + 1]!] ?? 0;
    value += current < next ? -current : current;
  }
  return String(value);
}

/** Text identity only; every gesture comes from measured IPA, never spelling. */
export function germanSpeechAlignmentKey(text: string): string {
  // Normalize before recognizing numbers, including non-ASCII decimal digits.
  const normalized = text.replace(/\p{Nl}/gu, expandRomanGlyph).normalize("NFKC").toLowerCase().replace(/\p{Nd}/gu, character => {
    const point = character.codePointAt(0)!;
    let zero = point;
    while (zero > 0 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    return String((point - zero) % 10);
  }).replace(/(?<![\p{L}\p{N}.])\d{1,3}(?:\.\d{3})+(?![\p{L}\p{N}]|\.\d)/gu, number => number.replace(/\./gu, ""));
  const spelled = normalized.replace(/[0-9]+/g, digits => {
    const value = Number(digits);
    return value <= 999999999 && (digits.length === 1 || digits[0] !== "0")
      ? spellInteger(value) : [...digits].map(digit => SMALL[Number(digit)]!).join("");
  });
  return compactNumberWords(spelled).replace(HUNDRED_READING_PATTERN, value => HUNDRED_READINGS.get(value)!);
}

const PHONE_CLASSES: Readonly<Record<string, readonly VisualClass[]>> = Object.freeze({
  p: [V.BILABIAL_CLOSE], b: [V.BILABIAL_CLOSE], m: [V.BILABIAL_CLOSE],
  pf: [V.BILABIAL_CLOSE, V.LABIODENTAL_FV],
  f: [V.LABIODENTAL_FV], v: [V.LABIODENTAL_FV], "ɱ": [V.LABIODENTAL_FV],
  t: [V.DENTAL_ALVEOLAR], d: [V.DENTAL_ALVEOLAR], n: [V.DENTAL_ALVEOLAR], l: [V.DENTAL_ALVEOLAR],
  r: [V.DENTAL_ALVEOLAR], "ɾ": [V.DENTAL_ALVEOLAR], "ʁ": [V.CONSONANT], "ʀ": [V.CONSONANT],
  s: [V.SIBILANT_SZ], z: [V.SIBILANT_SZ], ts: [V.SIBILANT_SZ], dz: [V.SIBILANT_SZ],
  "ʃ": [V.POSTALVEOLAR], "ʒ": [V.POSTALVEOLAR], "tʃ": [V.POSTALVEOLAR], "dʒ": [V.POSTALVEOLAR],
  k: [V.VELAR_R], g: [V.VELAR_R], "ɡ": [V.VELAR_R], "ŋ": [V.VELAR_R],
  "ç": [V.CONSONANT], x: [V.CONSONANT], "χ": [V.CONSONANT], h: [V.CONSONANT], "ʔ": [V.CONSONANT],
  j: [V.PALATAL_GLIDE], w: [V.LABIAL_GLIDE],
  a: [V.OPEN_A], "ɑ": [V.OPEN_A], e: [V.WIDE_EI], i: [V.WIDE_EI], "ɪ": [V.WIDE_EI], "ɛ": [V.OPEN_MID],
  o: [V.ROUND_OU], "ɔ": [V.ROUND_OU], u: [V.ROUND_OU], "ʊ": [V.ROUND_OU],
  y: [V.ROUND_FRONT], "ʏ": [V.ROUND_FRONT], "ø": [V.ROUND_FRONT], "œ": [V.ROUND_FRONT],
  "ə": [V.SCHWA], "ɐ": [V.SCHWA], "ɜ": [V.SCHWA],
});
for (const classes of Object.values(PHONE_CLASSES)) Object.freeze(classes);

export function resolveGermanPhone(symbol: string) { return resolveIpaVisualPhone(symbol, PHONE_CLASSES); }
export function germanPhoneVisualClasses(symbol: string): readonly VisualClass[] { return resolveGermanPhone(symbol).classes; }
