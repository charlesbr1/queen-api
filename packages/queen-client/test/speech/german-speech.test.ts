import assert from "node:assert/strict";
import { test } from "node:test";
import { speechSampleTime as time } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import { createPhoneticArticulationPlan } from "../../src/engine/speech/phonetic-articulation-plan.ts";
import { compilePhoneticLipTimeline } from "../../src/engine/speech/phonetic-lip-timeline.ts";
import { resolveGermanPhone, germanPhoneVisualClasses as classes, germanSpeechAlignmentKey as key } from "@cercle/queen-commons/internal/engine/speech/german-pronunciation";
import { resolveQueensSpeechLanguage, speechServiceLanguage } from "@cercle/queen-commons/internal/engine/speech/speech-language";
import { hasPronounceableSpeechText } from "@cercle/queen-commons/internal/engine/speech/pronounceable-speech";
import { VISUAL_CLASS as V } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import { QueensLipPresentation } from "../../src/buddy/speech/queens-lip-presentation.ts";

test("German is explicit, Unicode-safe and matches native numeral labels", () => {
  assert.equal(resolveQueensSpeechLanguage("de"), "de");
  assert.equal(speechServiceLanguage("de"), "German");
  for (const language of ["DE", "de-DE", "de-AT", "German", "nl"]) assert.throws(() => resolveQueensSpeechLanguage(language), /Unsupported/);
  for (const text of ["Grüße, süß, größer!", "H", "٣", "Ⅻ", "Chloë Nguyen"]) assert.equal(hasPronounceableSpeechText(text, "de"), true);
  assert.equal(hasPronounceableSpeechText("... 👑 !!!", "de"), false);
  assert.equal(key("GRÜSSE"), key("Gru\u0308ße"));
  for (const [number, spoken] of [["0", "null"], ["1", "eins"], ["1 Apfel", "ein Apfel"], ["1 Minute", "eine Minute"],
    ["12", "zwölf"], ["16", "sechzehn"], ["17", "siebzehn"], ["21", "einundzwanzig"], ["30", "dreißig"],
    ["60", "sechzig"], ["70", "siebzig"], ["100", "hundert"], ["101", "einhunderteins"], ["1000", "tausend"],
    ["2026", "zweitausendsechsundzwanzig"], ["9999", "neuntausendneunhundertneunundneunzig"], ["007", "null null sieben"]]) {
    assert.equal(key(number!), key(spoken!), `${number}: ${spoken}`);
  }
});

test("German retains umlauts, diphthongs, vocalic R and the complete /pf/ gesture", () => {
  for (const [phones, expected] of [
    [["y", "yː", "ʏ", "ø", "øː", "œ"], [V.ROUND_FRONT]],
    [["ə", "ɐ", "ɜ"], [V.SCHWA]], [["r", "ɾ", "n̩", "l̩"], [V.DENTAL_ALVEOLAR]],
    [["ç", "x", "χ", "ʁ", "ʀ", "ʔ"], [V.CONSONANT]],
    [["aɪ", "aɪ̯"], [V.OPEN_A, V.WIDE_EI]], [["aʊ"], [V.OPEN_A, V.ROUND_OU]],
    [["ɔø", "ɔʏ"], [V.ROUND_OU, V.ROUND_FRONT]],
    [["pf", "p͡f"], [V.BILABIAL_CLOSE, V.LABIODENTAL_FV]],
    [["ts", "t͡s"], [V.SIBILANT_SZ]], [["tʃ", "dʒ"], [V.POSTALVEOLAR]],
    [["m", "mː", "mm", "p", "b"], [V.BILABIAL_CLOSE]],
  ] as const) for (const phone of phones) {
    assert.deepEqual(classes(phone), expected, phone);
    assert.equal(resolveGermanPhone(phone).approximated, false, phone);
  }
  assert.equal(resolveGermanPhone("☃").approximated, true);
});

test("German expanded provider labels accept Unicode, split compounds and larger cardinals", () => {
  for (const [source, spoken] of [
    ["２１", "einundzwanzig"], ["٣", "drei"], ["Ⅻ", "zwölf"], ["𝟚𝟙", "einundzwanzig"],
    ["21", "ein und zwanzig"], ["21", "ein-und-zwanzig"], ["201", "zwei hundert eins"],
    ["1100", "ein tausend hundert"], ["1100", "elfhundert"], ["1999", "neunzehn hundert neun und neunzig"],
    ["1.000", "tausend"], ["1.000.", "tausend."], ["10.000", "zehntausend"], ["21000", "einundzwanzigtausend"],
    ["1000000", "eine Million"], ["1001000", "eine Million tausend"], ["1000100", "eine Million hundert"],
    ["2000000", "zwei Millionen"], ["1234567", "eine Million zweihundertvierunddreißigtausendfünfhundertsiebenundsechzig"],
    ["999999999", "neunhundertneunundneunzig Millionen neunhundertneunundneunzigtausendneunhundertneunundneunzig"],
    ["1234567890", "eins zwei drei vier fünf sechs sieben acht neun null"],
  ]) {
    const transcript = `Es sind ${source} Stück.`, labels = `Es sind ${spoken} Stück.`;
    assert.equal(key(transcript), key(labels), `${source}: ${spoken}`);
    // All labels, not only one compact spelling, go through the real contract.
    const wordAlignment = labels.split(" ").map((text, index) => ({ text,
      startSample: time(index * 800), endSample: time((index + 1) * 800),
      phones: [{ symbol: "a", startSample: time(index * 800 + 80), endSample: time(index * 800 + 720) }] }));
    const plan = createPhoneticArticulationPlan({ transcript, language: "de", endSample: time(32000), wordAlignment });
    assert.equal(plan.timing, "phone-aligned");
    assert.equal(plan.approximatedPhones, undefined);
  }
  for (const [left, right] of [["1100", "1200"], ["21", "12"], ["1.234", "12345"], ["Mein Haus", "Dein Haus"]]) {
    assert.equal(key(left!) === key(right!), false);
  }
});

test("German /pf/ phase boundaries follow the sound, not the word's leading or trailing padding", () => {
  for (const [phoneStart, phoneEnd] of [[1600, 4800], [11200, 14400], [6400, 6720]]) {
    const wordAlignment = [{ text: "Pf", startSample: time(0), endSample: time(16000), phones: [
      { symbol: "pf", startSample: time(phoneStart!), endSample: time(phoneEnd!) },
    ] }];
    const input = { transcript: "Pf", language: "de" as const, endSample: time(16000), wordAlignment };
    const plan = createPhoneticArticulationPlan(input);
    assert.equal(plan.endSamples[0], (phoneStart! + phoneEnd!) / 2);
    assert.equal(plan.startSamples[1], plan.endSamples[0]);
    for (let index = 0; index < 2; index++) {
      const anchor = plan.acousticAnchorSamples[index]!;
      assert.equal(anchor >= plan.startSamples[index]! && anchor < plan.endSamples[index]!, true);
    }
    const { timeline } = compilePhoneticLipTimeline({ ...input, preparationId: "pf-padding",
      pcm16k: new Float32Array(16000).fill(.1), relevantSpeechEndSample: time(16000) });
    const presentation = new QueensLipPresentation();
    presentation.stageCompactTimeline("pf-padding", 1, timeline);
    presentation.activateCompactTimeline("pf-padding", 1, { mediaTimeSeconds: 0, startSample: time(0) });
    assert.equal(presentation.articulationClosureAt(plan.acousticAnchorSamples[0]! / 16000), 1);
    assert.equal(presentation.articulationClosureAt(plan.acousticAnchorSamples[1]! / 16000), 0);
    assert.equal(timeline.values.every(Number.isFinite), true);
  }
});

test("German compact affricates remain bounded even at single-sample provider precision", () => {
  for (let duration = 1; duration < 12; duration++) {
    const plan = createPhoneticArticulationPlan({ transcript: "Pf", language: "de", endSample: time(16000),
      wordAlignment: [{ text: "Pf", startSample: time(0), endSample: time(16000), phones: [
        { symbol: "pf", startSample: time(0), endSample: time(duration) },
      ] }] });
    for (let index = 0; index < plan.segmentCount; index++) {
      assert.equal(plan.acousticEndSamples![index]! > plan.acousticStartSamples![index]!, true);
      assert.equal(plan.acousticAnchorSamples[index]! >= plan.acousticStartSamples![index]!, true);
      assert.equal(plan.acousticAnchorSamples[index]! < plan.acousticEndSamples![index]!, true);
    }
  }
  const { timeline } = compilePhoneticLipTimeline({ preparationId: "pf-zero", transcript: "Pf", language: "de",
    pcm16k: new Float32Array(16000).fill(.1), relevantSpeechEndSample: time(16000),
    wordAlignment: [{ text: "Pf", startSample: time(0), endSample: time(16000), phones: [
      { symbol: "pf", startSample: time(0), endSample: time(1) },
    ] }] });
  assert.equal(timeline.articulationClosureTrack![1], 0, "A real zero-sample anchor is not missing timing");
});

test("German affricates release the stop before their fricative, including external combined IPA", () => {
  const wordAlignment = [{ text: "Pferd", startSample: time(1600), endSample: time(14400), phones: [
    { symbol: "pf", startSample: time(3200), endSample: time(6400) },
    { symbol: "eː", startSample: time(8000), endSample: time(9600) },
    { symbol: "ɾ", startSample: time(10400), endSample: time(11200) },
    { symbol: "t", startSample: time(12000), endSample: time(13600) },
  ] }];
  const input = { transcript: "Pferd", language: "de" as const, endSample: time(16000), wordAlignment };
  assert.throws(() => createPhoneticArticulationPlan({ transcript: "Pferd", language: "de", endSample: time(16000) }), /complete timed IPA/);
  const plan = createPhoneticArticulationPlan(input);
  assert.deepEqual(Array.from(plan.classIds).slice(0, 2), [V.BILABIAL_CLOSE, V.LABIODENTAL_FV]);
  assert.equal(plan.acousticAnchorSamples[0], 4000);
  assert.equal(plan.acousticAnchorSamples[1], 5600);
  const { timeline, metadata } = compilePhoneticLipTimeline({ ...input, preparationId: "de-affricate",
    pcm16k: new Float32Array(16000).fill(.1), relevantSpeechEndSample: time(15000) });
  assert.equal(metadata.timing, "phone-aligned");
  assert.equal(metadata.approximatedPhones, undefined);
  assert.equal(timeline.values.every(Number.isFinite), true);
  const presentation = new QueensLipPresentation();
  presentation.stageCompactTimeline("de", 1, timeline);
  presentation.activateCompactTimeline("de", 1, { mediaTimeSeconds: 0, startSample: time(0) });
  assert.equal(presentation.articulationClosureAt(4000 / 16000), 1);
  assert.equal(presentation.articulationClosureAt(5600 / 16000), 0, "The /f/ must not retain a /p/ seal");
});
