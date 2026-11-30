import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createFrenchVisualPronunciation,
  createFrenchVisualPronunciationFromPhonemes,
  frenchSpeechAlignmentKey,
  FRENCH_VISUAL_CLASS,
  normalizeFrenchTranscript,
} from "../../src/engine/speech/french-pronunciation.ts";

test("maps explicit French IPA without losing consonants or schwas", () => {
  const pronunciation = createFrenchVisualPronunciationFromPhonemes(
    "ce que me, les amis",
    {
      words: [
        ["s", "ə"],
        ["k", "ə"],
        ["m", "ə"],
        ["l", "e", "z"],
        ["a", "m", "i"],
      ],
    },
  );
  assert.deepEqual(
    pronunciation.segments.map((segment) => segment.classId),
    [
      FRENCH_VISUAL_CLASS.SIBILANT_SZ,
      FRENCH_VISUAL_CLASS.SCHWA,
      FRENCH_VISUAL_CLASS.VELAR_R,
      FRENCH_VISUAL_CLASS.SCHWA,
      FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
      FRENCH_VISUAL_CLASS.SCHWA,
      FRENCH_VISUAL_CLASS.NEUTRAL,
      FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
      FRENCH_VISUAL_CLASS.WIDE_EI,
      FRENCH_VISUAL_CLASS.SIBILANT_SZ,
      FRENCH_VISUAL_CLASS.OPEN_A,
      FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
      FRENCH_VISUAL_CLASS.WIDE_EI,
    ],
  );
});

test("covers the complete French consonant and glide inventory", () => {
  const phones = [
    "p", "b", "m", "f", "v", "t", "d", "n", "l", "s", "z",
    "ʃ", "ʒ", "k", "ɡ", "ŋ", "ʁ", "j", "ɲ", "w", "ɥ",
  ];
  const pronunciation = createFrenchVisualPronunciationFromPhonemes(
    "inventaire",
    { words: [phones] },
  );
  assert.equal(pronunciation.segments.length, phones.length);
  assert.deepEqual(
    new Set(pronunciation.segments.map((segment) => segment.classId)),
    new Set([
      FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
      FRENCH_VISUAL_CLASS.LABIODENTAL_FV,
      FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
      FRENCH_VISUAL_CLASS.SIBILANT_SZ,
      FRENCH_VISUAL_CLASS.POSTALVEOLAR,
      FRENCH_VISUAL_CLASS.VELAR_R,
      FRENCH_VISUAL_CLASS.RHOTIC,
      FRENCH_VISUAL_CLASS.PALATAL_GLIDE,
      FRENCH_VISUAL_CLASS.LABIAL_GLIDE,
      FRENCH_VISUAL_CLASS.ROUND_FRONT,
    ]),
  );
});

test("keeps French allophones and common loan phones in explicit gestures", () => {
  const phones = [
    "ɱ", "ɸ", "β", "t̪", "ɬ", "ɕ", "ʑ", "ç", "ʎ", "ɟ", "h", "ʔ",
    "æ", "ɒ", "eɪ", "aɪ", "əl", "oʊ",
  ];
  const pronunciation = createFrenchVisualPronunciationFromPhonemes(
    "phonèmes",
    { words: [phones] },
  );

  assert.deepEqual(
    pronunciation.segments.map((segment) => segment.classId),
    [
      FRENCH_VISUAL_CLASS.LABIODENTAL_FV,
      FRENCH_VISUAL_CLASS.LABIODENTAL_FV,
      FRENCH_VISUAL_CLASS.LABIODENTAL_FV,
      FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
      FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
      FRENCH_VISUAL_CLASS.SIBILANT_SZ,
      FRENCH_VISUAL_CLASS.SIBILANT_SZ,
      FRENCH_VISUAL_CLASS.PALATAL_GLIDE,
      FRENCH_VISUAL_CLASS.PALATAL_GLIDE,
      FRENCH_VISUAL_CLASS.PALATAL_GLIDE,
      FRENCH_VISUAL_CLASS.CONSONANT,
      FRENCH_VISUAL_CLASS.CONSONANT,
      FRENCH_VISUAL_CLASS.OPEN_A,
      FRENCH_VISUAL_CLASS.OPEN_A,
      FRENCH_VISUAL_CLASS.WIDE_EI,
      FRENCH_VISUAL_CLASS.WIDE_EI,
      FRENCH_VISUAL_CLASS.SCHWA,
      FRENCH_VISUAL_CLASS.ROUND_OU,
    ],
  );
});

test("normalizes French punctuation, apostrophes, accents and a simple number", () => {
  const source = "« Bonsoir… J’avais 13 reines ! »";
  const normalized = normalizeFrenchTranscript(source);

  assert.equal(normalized.text, "bonsoir… j'avais treize reines!");
  assert.deepEqual(
    normalized.tokens.map(({ kind, value }) => ({ kind, value })),
    [
      { kind: "word", value: "bonsoir" },
      { kind: "boundary", value: "…" },
      { kind: "word", value: "j'avais" },
      { kind: "word", value: "treize" },
      { kind: "word", value: "reines" },
      { kind: "boundary", value: "!" },
    ],
  );
  const numberToken = normalized.tokens[3]!;
  assert.equal(source.slice(numberToken.sourceStart, numberToken.sourceEnd), "13");
});

test("spells representative French integers deterministically", () => {
  assert.equal(
    normalizeFrenchTranscript("0 21 71 80 99 101 999 2001").text,
    "zéro vingt et un soixante et onze quatre-vingts quatre-vingt-dix-neuf cent un neuf cent quatre-vingt-dix-neuf deux mille un",
  );
  assert.equal(normalizeFrenchTranscript("007").text, "zéro zéro sept");
});

test("uses one alignable token per numeric source and canonicalizes ligatures", () => {
  const normalized = normalizeFrenchTranscript("Cœur 21 et 007");
  assert.deepEqual(
    normalized.tokens.map(({ kind, value }) => ({ kind, value })),
    [
      { kind: "word", value: "coeur" },
      { kind: "word", value: "vingt et un" },
      { kind: "word", value: "et" },
      { kind: "word", value: "zéro zéro sept" },
    ],
  );
  assert.equal(frenchSpeechAlignmentKey("cœur"), "coeur");
  assert.equal(frenchSpeechAlignmentKey("21"), "vingtetun");
  assert.equal(frenchSpeechAlignmentKey("vingt-et-un"), "vingtetun");
  assert.equal(frenchSpeechAlignmentKey("007"), "zerozerosept");
});

test("combining marks continue a word but can never invent one", () => {
  const normalized = normalizeFrenchTranscript("\u0301 👑️ e\u0301");
  assert.deepEqual(
    normalized.tokens.map(({ kind, value }) => ({ kind, value })),
    [{ kind: "word", value: "é" }],
  );
  for (const source of ["\u0301", "\uFE0F", "❤️", "👑️"]) {
    assert.deepEqual(createFrenchVisualPronunciation(source).segments, [], source);
    assert.equal(frenchSpeechAlignmentKey(source), "", source);
  }
});

test("astral Unicode letters remain complete pronounceable tokens", () => {
  const source = "𐐀";
  const normalized = normalizeFrenchTranscript(source);
  assert.equal(normalized.tokens.length, 1);
  assert.equal(normalized.tokens[0]?.sourceStart, 0);
  assert.equal(normalized.tokens[0]?.sourceEnd, source.length);
  assert.equal(frenchSpeechAlignmentKey(source).length > 0, true);
  assert.equal(
    createFrenchVisualPronunciation(source).segments.some(
      ({ classId }) => classId !== FRENCH_VISUAL_CLASS.NEUTRAL,
    ),
    true,
  );
});

test("keeps final bilabials visible in the graphemic fallback", () => {
  for (const word of ["stop", "cap", "zoom"]) {
    const pronunciation = createFrenchVisualPronunciation(word);
    assert.equal(
      pronunciation.segments.at(-1)?.classId,
      FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
      `${word} lost its final lip closure`,
    );
  }
});

test("produces compact visual classes with source positions and priors", () => {
  const source = "Maman aime beaucoup.";
  const pronunciation = createFrenchVisualPronunciation(source);
  const classes = pronunciation.segments.map((segment) => segment.classId);

  assert.deepEqual(classes, [
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.OPEN_A,
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.OPEN_A,
    FRENCH_VISUAL_CLASS.WIDE_EI,
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.ROUND_OU,
    FRENCH_VISUAL_CLASS.VELAR_R,
    FRENCH_VISUAL_CLASS.ROUND_OU,
    FRENCH_VISUAL_CLASS.NEUTRAL,
  ]);
  for (const segment of pronunciation.segments) {
    assert.equal(segment.sourceStart >= 0, true);
    assert.equal(segment.sourceEnd > segment.sourceStart, true);
    assert.equal(segment.sourceEnd <= source.length, true);
    assert.equal(segment.relativeDuration > 0, true);
    assert.equal(segment.weight >= 0 && segment.weight <= 1, true);
  }
  assert.equal(pronunciation.totalRelativeDuration > 0, true);
});

test("built-in and caller-supplied name pronunciations are extensible", () => {
  const builtIn = createFrenchVisualPronunciation("Vesper et Naruto");
  assert.equal(builtIn.normalizedText, "vesper et naruto");
  assert.equal(
    builtIn.segments.some((segment) => segment.classId === FRENCH_VISUAL_CLASS.ROUND_OU),
    true,
  );

  const regular = createFrenchVisualPronunciation("Xylia");
  const custom = createFrenchVisualPronunciation("Xylia", {
    exceptions: { XYLIA: "zou-li-a" },
  });
  assert.equal(
    JSON.stringify(regular.segments.map((segment) => segment.classId)) ===
      JSON.stringify(custom.segments.map((segment) => segment.classId)),
    false,
  );
  assert.deepEqual(
    custom.segments.map((segment) => segment.classId),
    [
      FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
      FRENCH_VISUAL_CLASS.ROUND_OU,
      FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
      FRENCH_VISUAL_CLASS.WIDE_EI,
      FRENCH_VISUAL_CLASS.OPEN_A,
    ],
  );
});

test("distinguishes the consonant gestures exposed by the portrait rig", () => {
  const pronunciation = createFrenchVisualPronunciation(
    "maman, faveur, danse, chaque, gare, whisky",
  );
  const classes = new Set(
    pronunciation.segments.map((segment) => segment.classId),
  );

  assert.equal(classes.has(FRENCH_VISUAL_CLASS.BILABIAL_CLOSE), true);
  assert.equal(classes.has(FRENCH_VISUAL_CLASS.LABIODENTAL_FV), true);
  assert.equal(classes.has(FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR), true);
  assert.equal(classes.has(FRENCH_VISUAL_CLASS.POSTALVEOLAR), true);
  assert.equal(classes.has(FRENCH_VISUAL_CLASS.VELAR_R), true);
  assert.equal(classes.has(FRENCH_VISUAL_CLASS.CONSONANT), true);
});

test("results are immutable and invalid exception dictionaries fail early", () => {
  const first = createFrenchVisualPronunciation("Été, Vesper !");
  const second = createFrenchVisualPronunciation("Été, Vesper !");
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.tokens), true);
  assert.equal(Object.isFrozen(first.segments), true);
  assert.equal(Object.isFrozen(first.segments[0]), true);

  assert.throws(
    () => createFrenchVisualPronunciation("test", { exceptions: { "deux mots": "test" } }),
    /single words/,
  );
  assert.throws(
    () => createFrenchVisualPronunciation("test", { exceptions: { test: "" } }),
    /phonetic spellings/,
  );
});
