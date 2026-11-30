import assert from "node:assert/strict";
import { test } from "node:test";

import { speechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import {
  createFrenchVisualPronunciation,
  FRENCH_VISUAL_CLASS,
} from "../../src/engine/speech/french-pronunciation.ts";
import {
  createPhoneticArticulationPlan,
  PHONETIC_ARTICULATION_SOURCE,
  PHONETIC_ARTICULATION_TIMING,
  samplePhoneticArticulationInto,
  type MutablePhoneticArticulationSample,
} from "../../src/engine/speech/phonetic-articulation-plan.ts";

test("prefers complete aligned IPA over the text-rule fallback", () => {
  const plan = createPhoneticArticulationPlan({
    transcript: "ce que me",
    endSample: speechSampleTime(24_000),
    wordAlignment: [
      {
        text: "ce",
        startSample: speechSampleTime(1_000),
        endSample: speechSampleTime(6_000),
        phonemes: ["s", "ə"],
      },
      {
        text: "que",
        startSample: speechSampleTime(7_000),
        endSample: speechSampleTime(13_000),
        phonemes: ["k", "ə"],
      },
      {
        text: "me",
        startSample: speechSampleTime(14_000),
        endSample: speechSampleTime(20_000),
        phonemes: ["m", "ə"],
      },
    ],
  });
  assert.equal(plan.source, PHONETIC_ARTICULATION_SOURCE.ALIGNED_IPA);
  assert.deepEqual([...plan.classIds], [
    FRENCH_VISUAL_CLASS.SIBILANT_SZ,
    FRENCH_VISUAL_CLASS.SCHWA,
    FRENCH_VISUAL_CLASS.VELAR_R,
    FRENCH_VISUAL_CLASS.SCHWA,
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.SCHWA,
  ]);
});

test("a matching word alignment moves each word onto its measured interval", () => {
  const transcript = "Papa arrive";
  const aligned = createPhoneticArticulationPlan({
    transcript,
    endSample: speechSampleTime(32_000),
    wordAlignment: [
      { text: "papa", startSample: speechSampleTime(4_000), endSample: speechSampleTime(9_000) },
      { text: "arrive", startSample: speechSampleTime(16_000), endSample: speechSampleTime(28_000) },
    ],
  });
  const proportional = createPhoneticArticulationPlan({
    transcript,
    endSample: speechSampleTime(32_000),
  });

  assert.equal(aligned.timing, PHONETIC_ARTICULATION_TIMING.WORD_ALIGNED);
  assert.equal(proportional.timing, PHONETIC_ARTICULATION_TIMING.PROPORTIONAL);
  assert.equal(aligned.startSamples[0], 4_000);
  assert.equal(proportional.startSamples[0], 0);
  const secondTokenFirstSegment = createFrenchVisualPronunciation(transcript)
    .segments.findIndex((segment) => segment.tokenIndex === 1);
  assert.equal(aligned.startSamples[secondTokenFirstSegment], 16_000);
  assert.equal(
    aligned.startSamples.some(
      (sample, index) => sample !== proportional.startSamples[index],
    ),
    true,
  );
});

test("ligatures and numeric tokens retain server word alignment", () => {
  const plan = createPhoneticArticulationPlan({
    transcript: "Cœur 21",
    endSample: speechSampleTime(20_000),
    wordAlignment: [
      {
        text: "coeur",
        startSample: speechSampleTime(1_000),
        endSample: speechSampleTime(7_000),
        phonemes: ["k", "œ", "ʁ"],
      },
      {
        text: "21",
        startSample: speechSampleTime(9_000),
        endSample: speechSampleTime(18_000),
        phonemes: ["v", "ɛ̃", "t", "e", "œ̃"],
      },
    ],
  });

  assert.equal(plan.timing, PHONETIC_ARTICULATION_TIMING.WORD_ALIGNED);
  assert.equal(plan.source, PHONETIC_ARTICULATION_SOURCE.ALIGNED_IPA);
  assert.equal(plan.startSamples[0], 1_000);
  assert.equal(plan.startSamples[3], 9_000);
  assert.deepEqual([...plan.classIds], [
    FRENCH_VISUAL_CLASS.VELAR_R,
    FRENCH_VISUAL_CLASS.ROUND_FRONT,
    FRENCH_VISUAL_CLASS.RHOTIC,
    FRENCH_VISUAL_CLASS.LABIODENTAL_FV,
    FRENCH_VISUAL_CLASS.OPEN_MID,
    FRENCH_VISUAL_CLASS.DENTAL_ALVEOLAR,
    FRENCH_VISUAL_CLASS.WIDE_EI,
    FRENCH_VISUAL_CLASS.ROUND_FRONT,
  ]);
});

test("acoustic phone emissions drive exact anchors without leaving pose gaps", () => {
  const plan = createPhoneticArticulationPlan({
    transcript: "Papa",
    endSample: speechSampleTime(10_000),
    wordAlignment: [{
      text: "papa",
      startSample: speechSampleTime(1_000),
      endSample: speechSampleTime(9_000),
      phones: [
        phone("p", 1_600, 1_920),
        phone("a", 3_200, 3_520),
        phone("p", 4_800, 5_120),
        phone("a", 7_040, 7_360),
      ],
    }],
  });

  assert.equal(plan.timing, PHONETIC_ARTICULATION_TIMING.PHONE_ALIGNED);
  assert.equal(plan.source, PHONETIC_ARTICULATION_SOURCE.ALIGNED_IPA);
  assert.deepEqual([...plan.classIds], [
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.OPEN_A,
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.OPEN_A,
  ]);
  assert.deepEqual([...plan.startSamples], [1_000, 2_560, 4_160, 6_080]);
  assert.deepEqual([...plan.endSamples], [2_560, 4_160, 6_080, 9_000]);
  assert.deepEqual([...plan.acousticAnchorSamples], [1_760, 3_360, 4_960, 7_200]);
});

test("preserves every pronunciation class and segment in source order", () => {
  const transcript = "Maman aime beaucoup.";
  const pronunciation = createFrenchVisualPronunciation(transcript);
  const plan = createPhoneticArticulationPlan({
    transcript,
    endSample: speechSampleTime(48_000),
  });

  assert.equal(plan.segmentCount, pronunciation.segments.length);
  assert.deepEqual(
    [...plan.classIds],
    pronunciation.segments.map((segment) => segment.classId),
  );
  assert.deepEqual(
    new Set(plan.classIds),
    new Set(pronunciation.segments.map((segment) => segment.classId)),
  );
  for (const requiredClass of [
    FRENCH_VISUAL_CLASS.NEUTRAL,
    FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
    FRENCH_VISUAL_CLASS.OPEN_A,
    FRENCH_VISUAL_CLASS.WIDE_EI,
    FRENCH_VISUAL_CLASS.ROUND_OU,
  ]) {
    assert.equal(plan.classIds.includes(requiredClass), true);
  }
  for (let index = 0; index < plan.segmentCount; index += 1) {
    assert.equal(plan.startSamples[index]! <= plan.endSamples[index]!, true);
    if (index > 0) {
      assert.equal(plan.startSamples[index], plan.endSamples[index - 1]);
    }
  }
  assert.equal(plan.endSamples.at(-1), 48_000);
});

test("keeps bilabial closures, aligned gaps and the terminal tail neutral", () => {
  const plan = createPhoneticArticulationPlan({
    transcript: "Papa maman",
    endSample: speechSampleTime(24_000),
    wordAlignment: [
      { text: "papa", startSample: speechSampleTime(2_000), endSample: speechSampleTime(8_000) },
      { text: "maman", startSample: speechSampleTime(12_000), endSample: speechSampleTime(20_000) },
    ],
  });
  const sample: MutablePhoneticArticulationSample = {
    classId: FRENCH_VISUAL_CLASS.CONSONANT,
    weight: 1,
    segmentIndex: 99,
    startSample: 99,
    endSample: 100,
  };

  const firstBilabial = plan.classIds.findIndex(
    (classId) => classId === FRENCH_VISUAL_CLASS.BILABIAL_CLOSE,
  );
  const bilabialCenter = Math.floor(
    (plan.startSamples[firstBilabial]! + plan.endSamples[firstBilabial]!) / 2,
  );
  assert.equal(
    samplePhoneticArticulationInto(
      plan,
      speechSampleTime(bilabialCenter),
      sample,
    ),
    sample,
  );
  assert.equal(sample.classId, FRENCH_VISUAL_CLASS.BILABIAL_CLOSE);
  assert.equal(sample.segmentIndex, firstBilabial);

  samplePhoneticArticulationInto(plan, speechSampleTime(10_000), sample);
  assert.equal(sample.classId, FRENCH_VISUAL_CLASS.NEUTRAL);
  assert.equal(sample.segmentIndex, -1);
  samplePhoneticArticulationInto(plan, speechSampleTime(22_000), sample);
  assert.equal(sample.classId, FRENCH_VISUAL_CLASS.NEUTRAL);
  assert.equal(sample.segmentIndex, -1);
  samplePhoneticArticulationInto(plan, speechSampleTime(24_000), sample);
  assert.equal(sample.classId, FRENCH_VISUAL_CLASS.NEUTRAL);
  assert.equal(sample.segmentIndex, -1);
});

test("falls back atomically and deterministically when aligned words differ", () => {
  const input = {
    transcript: "Bonsoir Vesper",
    endSample: speechSampleTime(20_000),
    wordAlignment: [
      { text: "mauvais", startSample: speechSampleTime(2_000), endSample: speechSampleTime(8_000) },
      { text: "ordre", startSample: speechSampleTime(10_000), endSample: speechSampleTime(18_000) },
    ],
  } as const;
  const first = createPhoneticArticulationPlan(input);
  const second = createPhoneticArticulationPlan(input);
  const withoutAlignment = createPhoneticArticulationPlan({
    transcript: input.transcript,
    endSample: input.endSample,
  });

  assert.equal(first.timing, PHONETIC_ARTICULATION_TIMING.PROPORTIONAL);
  assert.deepEqual(first.classIds, second.classIds);
  assert.deepEqual(first.startSamples, second.startSamples);
  assert.deepEqual(first.endSamples, second.endSamples);
  assert.deepEqual(first.weights, second.weights);
  assert.deepEqual(first.startSamples, withoutAlignment.startSamples);
  assert.deepEqual(first.endSamples, withoutAlignment.endSamples);
  assert.equal(Object.isFrozen(first), true);
});

test("maps punctuation onto measured pauses without swallowing empty gaps", () => {
  const transcript = "Papa, maman.";
  const pronunciation = createFrenchVisualPronunciation(transcript);
  const plan = createPhoneticArticulationPlan({
    transcript,
    endSample: speechSampleTime(24_000),
    wordAlignment: [
      { text: "papa", startSample: speechSampleTime(2_000), endSample: speechSampleTime(8_000) },
      { text: "maman", startSample: speechSampleTime(12_000), endSample: speechSampleTime(20_000) },
    ],
  });
  const comma = pronunciation.segments.findIndex(
    (segment) => segment.classId === FRENCH_VISUAL_CLASS.NEUTRAL,
  );
  const period = pronunciation.segments.findLastIndex(
    (segment) => segment.classId === FRENCH_VISUAL_CLASS.NEUTRAL,
  );

  assert.deepEqual(
    [plan.startSamples[comma], plan.endSamples[comma]],
    [8_000, 12_000],
  );
  assert.deepEqual(
    [plan.startSamples[period], plan.endSamples[period]],
    [20_000, 24_000],
  );
});

function phone(symbol: string, startSample: number, endSample: number) {
  return {
    symbol,
    startSample: speechSampleTime(startSample),
    endSample: speechSampleTime(endSample),
  };
}
