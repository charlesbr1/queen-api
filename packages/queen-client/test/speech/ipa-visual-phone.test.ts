import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveIpaVisualPhone } from "@cercle/queen-commons/internal/engine/speech/ipa-visual-phone";
import { resolveEnglishPhone } from "@cercle/queen-commons/internal/engine/speech/english-pronunciation";
import { resolvePortuguesePhone } from "@cercle/queen-commons/internal/engine/speech/portuguese-pronunciation";
import { resolveSpanishPhone } from "@cercle/queen-commons/internal/engine/speech/spanish-pronunciation";
import { resolveItalianPhone } from "@cercle/queen-commons/internal/engine/speech/italian-pronunciation";
import { resolveGermanPhone } from "@cercle/queen-commons/internal/engine/speech/german-pronunciation";
import { compilePhoneticLipTimeline } from "../../src/engine/speech/phonetic-lip-timeline.ts";
import { VISUAL_CLASS as V } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import { speechSampleTime as time } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";

test("English compounds from idea, tired, quiet retain all phonetic phases", () => {
  for (const [phone, expected] of [
    ["iə", [V.WIDE_EI, V.SCHWA]],
    ["aɪɚ", [V.OPEN_A, V.WIDE_EI, V.ENGLISH_R]],
    ["aɪə", [V.OPEN_A, V.WIDE_EI, V.SCHWA]],
  ] as const) {
    const result = resolveEnglishPhone(phone);
    assert.deepEqual(result.classes, expected);
    assert.equal(result.approximated, false);
  }
});

test("shared IPA families cover accented loan words without changing native targets", () => {
  const inventory = "pbmɓʙfvɱɸβʋtdnlθðɾɫɬɮɭɳɖʈɽɗszɕʑʂʐʃʒkɡgŋqɢɴɣxɠʛrʀʁχɹɻɚɝjɲʎçʝcɟʄwʍɰhɦʔħʕʜʢʡaɑæʌeiɪɨɯɛɜɞoɔuʊɒyʏøœɶʉɵɥəɐᵻᵿǀǁǃǂ";
  for (const resolve of [resolveIpaVisualPhone, resolveEnglishPhone, resolvePortuguesePhone, resolveSpanishPhone, resolveItalianPhone, resolveGermanPhone]) {
    for (const symbol of inventory) {
      for (const modifier of ["", "ː", "\u0303", "\u0325", "\u032a", "ʲ", "ʷ", "ʰ"]) {
        assert.equal(resolve(symbol + modifier).approximated, false, symbol + modifier);
      }
    }
  }
  assert.deepEqual(resolvePortuguesePhone("y").classes, [V.WIDE_EI]);
  assert.deepEqual(resolveEnglishPhone("y").classes, [V.ROUND_FRONT]);
  assert.deepEqual(resolvePortuguesePhone("ɐ̃ʊ̃").classes, [V.SCHWA, V.ROUND_OU]);
  assert.deepEqual(resolveEnglishPhone("əl").classes, [V.DENTAL_ALVEOLAR]);
});

test("unknown external phones keep every language playable with explicit diagnostics", () => {
  for (const language of ["fr", "en", "pt-BR", "es-419", "it", "de"] as const) {
    const { timeline, metadata } = compilePhoneticLipTimeline({
      preparationId: "provider-extension", language, transcript: "test",
      pcm16k: new Float32Array(16000).fill(.1), relevantSpeechEndSample: time(14000),
      wordAlignment: [{ text: "test", startSample: time(1600), endSample: time(9600),
        phones: [{ symbol: "☃", startSample: time(3200), endSample: time(6400) }] }],
    });
    assert.deepEqual(metadata.approximatedPhones, ["☃"]);
    assert.equal(metadata.timing, "phone-aligned");
    assert.equal(timeline.values.every(Number.isFinite), true);
    assert.equal(timeline.articulationClosureTrack, undefined);
  }
  for (const symbol of ["constructor", "__proto__", "toString", "☃"]) {
    assert.equal(resolveEnglishPhone(symbol).approximated, true);
  }
  for (const symbol of ["", "a b", "\u0000", "a".repeat(13)]) assert.throws(() => resolveEnglishPhone(symbol), /compact/);
});
