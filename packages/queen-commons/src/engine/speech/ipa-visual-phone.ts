import { VISUAL_CLASS as V, type VisualClass } from "./visual-pronunciation.js";

export type IpaVisualInventory = Readonly<Record<string, readonly VisualClass[]>>;
export interface IpaVisualPhone {
  readonly classes: readonly VisualClass[];
  readonly approximated: boolean;
}

// Articulatory families also cover loan words and IPA supplied by other speech
// services. Language profiles take precedence over these shared rig targets.
const FAMILIES: readonly [string, VisualClass][] = [
  ["pbmɓʙ", V.BILABIAL_CLOSE], ["fvɱɸβʋ", V.LABIODENTAL_FV],
  ["tdnlθðɾɫɬɮɭɳɖʈɽɗǀǁ", V.DENTAL_ALVEOLAR],
  ["szɕʑʂʐ", V.SIBILANT_SZ], ["ʃʒ", V.POSTALVEOLAR],
  ["kɡgŋqɢɴɣxɠʛǃǂ", V.VELAR_R], ["rʀʁχ", V.RHOTIC],
  ["ɹɻɚɝ", V.ENGLISH_R], ["jɲʎçʝcɟʄ", V.PALATAL_GLIDE],
  ["wʍɰ", V.LABIAL_GLIDE], ["hɦʔħʕʜʢʡ", V.CONSONANT],
  ["aɑæʌ", V.OPEN_A], ["eiɪɨɯ", V.WIDE_EI],
  ["ɛɜɞ", V.OPEN_MID], ["oɔuʊɒ", V.ROUND_OU],
  ["yʏøœɶʉɵɥ", V.ROUND_FRONT], ["əɐᵻᵿ", V.SCHWA],
];
const COMMON: Record<string, readonly VisualClass[]> = Object.create(null);
for (const [symbols, value] of FAMILIES) {
  for (const symbol of symbols) COMMON[symbol] = Object.freeze([value]);
}
for (const symbol of ["tʃ", "dʒ", "tɕ", "dʑ"]) COMMON[symbol] = Object.freeze([V.POSTALVEOLAR]);
for (const symbol of ["ts", "dz"]) COMMON[symbol] = Object.freeze([V.SIBILANT_SZ]);
COMMON.pf = Object.freeze([V.LABIODENTAL_FV]);
Object.freeze(COMMON);

const CONSERVATIVE: IpaVisualPhone = Object.freeze({
  classes: Object.freeze([V.CONSONANT]), approximated: true,
});
const PROVIDER_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  S: "ʃ", Z: "ʒ", N: "ŋ", X: "χ", tS: "tʃ", dZ: "dʒ",
  "s.": "ʂ", "ts.": "tʂ", "t[": "t̪", "d[": "d̪",
});

/** Resolve a compact timed phone, not a spelling or a complete word. */
export function resolveIpaVisualPhone(symbol: string, profile: IpaVisualInventory = COMMON): IpaVisualPhone {
  if (typeof symbol !== "string" || !symbol.length || symbol.length > 12 || /[\s\p{C}]/u.test(symbol)) {
    throw new TypeError("IPA phone must be a non-empty compact symbol (12 characters maximum)");
  }
  const direct = symbol.normalize("NFC").replace(/[ˈˌːˑ͜͡]/gu, "");
  if (Object.hasOwn(profile, direct)) return { classes: profile[direct]!, approximated: false };
  // Nasality, voicing, tongue-position and tone marks do not add lip closures.
  // Secondary labial/palatal gestures remain explicit instead of disappearing.
  const normalized = (Object.hasOwn(PROVIDER_ALIASES, direct) ? PROVIDER_ALIASES[direct]! : direct).normalize("NFD")
    .replace(/[ˈˌːˑ\p{M}˞ʰʱˠˤˀʼᵝ˥˦˧˨˩ꜛꜜ↗↘0-9.:^"\[\]]/gu, "")
    .replace(/ʷ/gu, "w").replace(/ʲ/gu, "j");
  if (!normalized) return CONSERVATIVE;
  const classes: VisualClass[] = [];
  for (let offset = 0; offset < normalized.length;) {
    let found = false;
    for (let length = Math.min(4, normalized.length - offset); length > 0; length--) {
      const part = normalized.slice(offset, offset + length);
      const value = Object.hasOwn(profile, part) ? profile[part] : COMMON[part];
      if (!value) continue;
      for (const target of value) if (classes.at(-1) !== target) classes.push(target);
      offset += length;
      found = true;
      break;
    }
    // An unrecognised external token must not invent a /p b m/ closure or
    // prevent playback. Its conservative gesture is reported in metadata.
    if (!found || classes.length > 4) return CONSERVATIVE;
  }
  return { classes: Object.freeze(classes), approximated: false };
}
