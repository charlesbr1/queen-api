import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { speechSampleTime as sample } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import type { QueensSpeechLanguage } from "@cercle/queen-commons/internal/engine/speech/speech-language";
import { VISUAL_CLASS } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import { compilePhoneticLipTimeline } from "../../src/engine/speech/phonetic-lip-timeline.ts";
import { createPhoneticArticulationPlan } from "../../src/engine/speech/phonetic-articulation-plan.ts";
import { assertFiniteLipTimeline, type FiniteLipTimeline } from "../../src/buddy/speech/finite-lip-timeline.ts";
import { QueensLipPresentation } from "../../src/buddy/speech/queens-lip-presentation.ts";
import { DirectSpeechPresentation } from "../../src/speech/direct-speech-presentation.ts";
import { createQueensSpeechPose, copyQueensSpeechPose, readQueensSpeechPoseInto, writeQueensRestSpeechPose } from "../../src/buddy/speech/speech-pose.ts";
import { sampleQueensBilabialClosure } from "../../src/buddy/speech/viseme-cue-track.ts";

function input(phones: [string, number, number][], language: QueensSpeechLanguage = "fr", end = 12_800) {
  return {
    preparationId: "articulator-fixture", transcript: "test", language,
    pcm16k: new Float32Array(end).fill(.09), relevantSpeechEndSample: sample(end),
    wordAlignment: [{ text: "test", startSample: sample(0), endSample: sample(end),
      phones: phones.map(([symbol, start, stop]) => ({ symbol, startSample: sample(start), endSample: sample(stop) })),
    }],
  };
}
function held(phone: string): FiniteLipTimeline {
  return compilePhoneticLipTimeline(input([[phone, 0, 12_800]])).timeline;
}
function presentation(timeline: FiniteLipTimeline) {
  const p = new QueensLipPresentation();
  p.stageCompactTimeline("one", 0, timeline);
  p.activateCompactTimeline("one", 0, { mediaTimeSeconds: 0, startSample: sample(0), neutralAtSample: sample(timeline.sourceSampleCount) });
  return p;
}
function heldPose(phone: string) {
  const out = createQueensSpeechPose();
  presentation(held(phone)).sampleInto(.4, out);
  return out;
}

function assertContactRampMotion(timeline: FiniteLipTimeline, offset: number, phase: 'attack' | 'release', nominalSamples: number) {
  const track = timeline.articulationClosureTrack!.slice(offset, offset + 5);
  const start = track[phase === 'attack' ? 0 : 2]!, end = track[phase === 'attack' ? 1 : 3]!;
  assert(end > start, 'The articulation retains a finite movement');
  const pose = createQueensSpeechPose(), p = presentation(timeline);
  let stroke = 0;
  for (let n = start; n <= end; n++) {
    p.sampleInto(n / 16000, pose);
    stroke = Math.max(stroke, pose.opening + .16);
  }
  const referenceStroke = Math.fround(.62) + .16, nominalSeconds = nominalSamples / 16000;
  let previous = sampleQueensBilabialClosure(track, sample(start)) * stroke, previousSpeed: number | undefined;
  for (let n = start + 1; n <= end; n++) {
    const position = sampleQueensBilabialClosure(track, sample(n)) * stroke;
    const speed = (position - previous) * 16000;
    assert(Math.abs(speed) <= 1.5 * referenceStroke / nominalSeconds + 1e-8, 'Absolute stroke speed stays within the nominal full-stroke budget');
    if (previousSpeed !== undefined) assert(Math.abs(speed - previousSpeed) * 16000 <= 6 * referenceStroke / nominalSeconds ** 2 + 1e-5, 'Absolute stroke acceleration stays within the nominal full-stroke budget');
    previous = position; previousSpeed = speed;
  }
}

test("French vowel height and rounding contrasts survive the compact timeline", () => {
  const i = heldPose("i"), e = heldPose("e"), a = heldPose("a");
  assert(i.opening < e.opening && e.opening < a.opening);
  assert(i.opening > .20 && i.opening < .30 && i.width > 0);
  for (const group of [["u", "o", "ɔ"], ["y", "ø", "œ"]]) {
    const [close, mid, open] = group.map(heldPose);
    assert(close!.opening < mid!.opening && mid!.opening < open!.opening);
    for (const pose of [close!, mid!, open!]) assert(pose.width < -.15);
  }
  // Golden held /a/ frame captured before this change: broad opening is exact.
  assert.deepEqual([...held("a").values.slice(128, 132)], [
    .039823997765779495, .09956000000238419, .5770080089569092, .06969200074672699,
  ]);
  assert(heldPose("s").opening < i.opening && heldPose("z").opening < i.opening);
});

test("French emissions spread and lift /e/ independently of aperture", () => {
  const utterance = input([["e", 0, 12_800]]);
  const baseline = compilePhoneticLipTimeline(utterance).timeline;
  const shaped = compilePhoneticLipTimeline({ ...utterance, phoneTiming: "emission" }).timeline;
  const original = createQueensSpeechPose();
  const expressive = createQueensSpeechPose();
  presentation(baseline).sampleInto(.4, original);
  presentation(shaped).sampleInto(.4, expressive);

  assert(expressive.width > original.width + .15);
  assert(expressive.cornerY > original.cornerY + .30);
  assert(expressive.stretchY > original.stretchY + .07);
  assert.equal(expressive.opening, original.opening);
  assert.equal(expressive.jawOpening, original.jawOpening);
});

test("French spelling fallback distinguishes unambiguous i, u and ou", () => {
  const compile = (transcript: string) => compilePhoneticLipTimeline({
    preparationId: transcript, transcript, pcm16k: new Float32Array(12_800).fill(.09), relevantSpeechEndSample: sample(12_800),
  }).timeline;
  const poses = ["i", "u", "ou"].map(word => {
    const out = createQueensSpeechPose(); presentation(compile(word)).sampleInto(.4, out); return out;
  });
  assert(poses[0]!.width > 0 && poses[1]!.width < 0 && poses[2]!.width < 0);
  assert.notEqual(poses[1]!.width, poses[2]!.width);
});

test("French velars retain vowel lip context instead of inserting a spread-mouth gesture", () => {
  const atVelar = (vowel: string) => {
    const timeline = compilePhoneticLipTimeline(input([[vowel, 0, 4_800], ["k", 4_800, 6_400], [vowel, 6_400, 12_800]])).timeline;
    const pose = createQueensSpeechPose();
    presentation(timeline).sampleInto(.35, pose);
    return pose;
  };
  const rounded = atVelar("u"), spread = atVelar("i");
  assert(rounded.width < -.20, "rounded context must not widen at /k/");
  assert(spread.width > .15, "spread context remains available");
  assert(rounded.cornerY < .1 && spread.cornerY < .15, "no fixed velar smile");
  assert(Math.abs(rounded.opening - spread.opening) < .005, "only nearby vowel overlap may change opening at the centre");
  assert(Math.abs(heldPose("k").width) < .02, "isolated velar has no forced widening");
});

test("French velar context does not cross a bilabial seal or a silent word gap", () => {
  const x = input([["u", 0, 3_200], ["p", 3_200, 4_800], ["k", 4_800, 8_000]], "fr", 8_000);
  const out = createQueensSpeechPose();
  presentation(compilePhoneticLipTimeline(x).timeline).sampleInto(.40, out);
  assert(Math.abs(out.width) < .02);
  const gap = {...input([["k", 0, 8_000]], "fr", 16_000), transcript: "a test", wordAlignment: [
    {text: "a", startSample: sample(0), endSample: sample(3_200), phones: [{symbol:"u", startSample:sample(0), endSample:sample(3_200)}]},
    {text: "test", startSample: sample(4_800), endSample: sample(8_000), phones: [{symbol:"k", startSample:sample(4_800), endSample:sample(8_000)}]},
  ]};
  presentation(compilePhoneticLipTimeline(gap).timeline).sampleInto(.40, out);
  assert(Math.abs(out.width) < .02);
});

test("French internal consonants carry vowel rounding without changing tongue contact or opening", () => {
  const poseAt = (phone: string, vowel: string) => {
    // Vowel centres are 237.5 ms away, inside the bounded context, while the
    // consonant centre is outside both 60 ms interpolation kernels.
    const t = compilePhoneticLipTimeline(input([[vowel, 0, 4_400], [phone, 4_400, 7_600], [vowel, 7_600, 12_000]], "fr", 12_000)).timeline;
    const pose = createQueensSpeechPose();
    presentation(t).sampleInto(.375, pose);
    return pose;
  };
  for (const phone of ["ʁ", "r", "ʀ", "χ", "t", "d", "n", "l"]) {
    const rounded = poseAt(phone, "u"), spread = poseAt(phone, "i");
    assert(rounded.width < -.25 && spread.width > .18, phone);
    // Jaw now carries the existing width-dependent rounding compensation on
    // its own slower track; canonical lip/contact channels remain protected.
    const {width: _roundedWidth, jawOpening: _roundedJaw, ...roundOther} = rounded;
    const {width: _spreadWidth, jawOpening: _spreadJaw, ...spreadOther} = spread;
    assert.deepEqual(roundOther, spreadOther, "only lip width is contextual at the held consonant centre: " + phone);
    assert.equal(rounded.tongueTip, heldPose(phone).tongueTip);
  }
  // Lip-defined constrictions remain authoritative even between rounded vowels.
  for (const phone of ["f", "v", "ʃ", "ʒ", "w"]) {
    const {jawOpening: _a, ...rounded} = poseAt(phone, "u");
    const {jawOpening: _b, ...spread} = poseAt(phone, "i");
    assert.deepEqual(rounded, spread, phone);
  }
});

test("French sibilants carry rounded lip context without changing their constriction", () => {
  const at = (phone: string, vowel: string) => {
    const timeline = compilePhoneticLipTimeline(input([[vowel, 0, 4_400], [phone, 4_400, 7_600], [vowel, 7_600, 12_000]], "fr", 12_000)).timeline;
    const out = createQueensSpeechPose(); presentation(timeline).sampleInto(.375, out); return out;
  };
  for (const phone of ["s", "z"]) {
    const isolated = heldPose(phone), spread = at(phone, "i"), rounded = at(phone, "u");
    // The jaw's wider support still sees the neighbouring vowels here.
    const {jawOpening: _sj, ...spreadLips} = spread;
    const {jawOpening: _ij0, ...isolatedLips} = isolated;
    assert.deepEqual(spreadLips, isolatedLips, "unrounded context preserves the old sibilant lips");
    assert(rounded.width < -.25 && isolated.width > .1, phone);
    const {width: _rw, jawOpening: _rj, ...roundOther} = rounded;
    const {width: _iw, jawOpening: _ij, ...isolatedOther} = isolated;
    assert.deepEqual(roundOther, isolatedOther, "opening, vertical shape and contacts stay exact");
    const read = (x: ReturnType<typeof input>, time: number) => {
      const out = createQueensSpeechPose(); presentation(compilePhoneticLipTimeline(x).timeline).sampleInto(time, out); return out;
    };
    assert.equal(read(input([["u", 0, 3_200], ["p", 3_200, 4_800], [phone, 4_800, 12_800]]), .55).width, isolated.width);
    assert.equal(read(input([["u", 0, 3_200], [phone, 3_200, 24_000]], "fr", 24_000), .7).width, isolated.width);
    const gap = {...input([[phone, 0, 8_000]], "fr", 16_000), transcript: "a test", wordAlignment: [
      {text:"a",startSample:sample(0),endSample:sample(3_200),phones:[{symbol:"u",startSample:sample(0),endSample:sample(3_200)}]},
      {text:"test",startSample:sample(4_800),endSample:sample(12_800),phones:[{symbol:phone,startSample:sample(4_800),endSample:sample(12_800)}]},
    ]};
    assert.equal(read(gap, .55).width, isolated.width);
  }
});

test("French rhotic and tongue-tip context stops at a seal, pause or distant vowel", () => {
  for (const phone of ["ʁ", "t", "n", "l"]) {
    const read = (x: ReturnType<typeof input>, time: number) => {
      const out = createQueensSpeechPose();
      presentation(compilePhoneticLipTimeline(x).timeline).sampleInto(time, out); return out;
    };
    const isolated = heldPose(phone);
    const seal = read(input([["u", 0, 3_200], ["p", 3_200, 4_800], [phone, 4_800, 12_800]]), .55);
    assert.equal(seal.width, isolated.width, phone + " after seal");
    const distant = read(input([["u", 0, 3_200], [phone, 3_200, 24_000]], "fr", 24_000), .7);
    assert.equal(distant.width, isolated.width, phone + " distant vowel");
    const gap = {...input([[phone, 0, 8_000]], "fr", 16_000), transcript: "a test", wordAlignment: [
      {text:"a",startSample:sample(0),endSample:sample(3_200),phones:[{symbol:"u",startSample:sample(0),endSample:sample(3_200)}]},
      {text:"test",startSample:sample(4_800),endSample:sample(12_800),phones:[{symbol:phone,startSample:sample(4_800),endSample:sample(12_800)}]},
    ]};
    assert.equal(read(gap, .55).width, isolated.width, phone + " after pause");
  }
});

test("Unaligned French speech bounds velar context by its real proportional intervals", () => {
  const end = sample(32_000);
  const plan = createPhoneticArticulationPlan({transcript:"cou",language:"fr",endSample:end});
  const index = plan.classIds.indexOf(VISUAL_CLASS.VELAR_R);
  assert(index >= 0 && plan.acousticStartSamples === undefined);
  const centre = (plan.startSamples[index]! + plan.endSamples[index]!) / 2;
  assert(plan.endSamples[index]! - centre > 960, "sample is outside the neighbouring vowel kernel");
  const timeline = compilePhoneticLipTimeline({preparationId:"long-unaligned-cou",transcript:"cou",language:"fr",
    pcm16k:new Float32Array(end).fill(.09),relevantSpeechEndSample:end}).timeline;
  const pose = createQueensSpeechPose();
  presentation(timeline).sampleInto(centre/16000,pose);
  assert(Math.abs(pose.width)<.02,"zero-filled acoustic anchors must not import a distant vowel");
});

test("French /ɥ/ and short /y/ retain rounding but undershoot a held isolated vowel", () => {
  const isolated = heldPose("y");
  for (const phone of ["y", "ɥ"]) {
    const t = compilePhoneticLipTimeline(input([["s", 0, 4_000], [phone, 4_000, 4_320], ["i", 4_320, 12_800]])).timeline;
    const out = createQueensSpeechPose();
    presentation(t).sampleInto(.25375, out);
    assert(out.width > isolated.width, "short gesture must not force full isolated rounding");
    assert(out.opening < isolated.opening);
    assertFiniteLipTimeline(t);
  }
  assert(heldPose("ɥ").width < -.2);
});

test("French emission y+i has an explicit visual alias without rewriting measured phones", () => {
  const x = input([["y", 4000, 4320], ["i", 4320, 12000]], "fr", 12000);
  const before = structuredClone(x.wordAlignment);
  const actual = compilePhoneticLipTimeline({...x, phoneTiming:"emission"});
  assert.deepEqual(x.wordAlignment, before);
  assert.deepEqual(actual.metadata.visualPhoneAliases, [{index:0,measured:"y",visual:"ɥ"}]);
  const explicit = compilePhoneticLipTimeline({...input([["ɥ",4000,4320],["i",4320,12000]],"fr",12000),phoneTiming:"emission"});
  // The recognizer's original target weight is retained; a visual alias need
  // not inherit the distinct prior confidence of a literal /ɥ/ transcription.
  const a=createQueensSpeechPose(),b=createQueensSpeechPose(),plain=createQueensSpeechPose();
  presentation(actual.timeline).sampleInto(.255,a);presentation(explicit.timeline).sampleInto(.255,b);
  presentation(compilePhoneticLipTimeline(x).timeline).sampleInto(.255,plain);
  assert(a.width<0 && Math.abs(a.width-b.width)<.01);
  assert(a.opening<plain.opening && Math.abs(a.opening-b.opening)<.01);
  assert.equal(compilePhoneticLipTimeline(x).metadata.visualPhoneAliases,undefined,"intervals retain measured vowel interpretation");
  assert.equal(compilePhoneticLipTimeline({...input([["y",4000,7200],["i",7200,12000]],"fr",12000),phoneTiming:"emission"}).metadata.visualPhoneAliases,undefined,"held vowel must not become a glide");
  const across = {...x,transcript:"tu ici",wordAlignment:[
    {text:"tu",startSample:sample(0),endSample:sample(4320),phones:[before[0]!.phones[0]!] },
    {text:"ici",startSample:sample(4320),endSample:sample(12000),phones:[before[0]!.phones[1]!] },
  ]};
  assert.equal(compilePhoneticLipTimeline({...across,phoneTiming:"emission"}).metadata.visualPhoneAliases,undefined);
});

test("A short emission after p retains contact and reopens progressively without changing phone times", () => {
  const x=input([["p",4000,4320],["y",4320,4640],["i",4640,5600],["a",5600,12000]],"fr",12000);
  const t=compilePhoneticLipTimeline({...x,phoneTiming:"emission"}).timeline, p=presentation(t), out=createQueensSpeechPose();
  for (let n=4000;n<=4320;n+=80) {p.sampleInto(n/16000,out);assert.equal(out.closure,1);}
  p.sampleInto((4320+480)/16000,out);assert(Math.abs(out.closure-.5)<.001,"half release after30ms");
  p.sampleInto((4320+960)/16000,out);assert.equal(out.closure,0);
  let last=1;for(let n=4320;n<=5280;n+=16){p.sampleInto(n/16000,out);assert(out.closure<=last+1e-7);last=out.closure;}
});

test("An incoming emission seal cannot spend surplus lead hiding the preceding vowel", () => {
  const x=input([["i",16000,16320],["p",16960,17280],["a",17600,24000]],"fr",24000);
  const t=compilePhoneticLipTimeline({...x,phoneTiming:"emission"}).timeline,p=presentation(t),out=createQueensSpeechPose();
  p.sampleInto(1.01,out);assert(out.closure<.5,"previous brief gesture remains visible before the stop");
  for(let n=16960;n<=17280;n+=80){p.sampleInto(n/16000,out);assert.equal(out.closure,1,"measured contact retained");}
  const cue=t.articulationClosureTrack!;assert(cue[1]!-cue[0]!>=1440,"no faster closing ramp");
});

test("A brief /e/ before /m/ remains visible up to its CTC centre", () => {
  const source = input([["y", 60800, 61440], ["e", 63280, 63920], ["m", 63920, 64560],
    ["i", 64880, 65520], ["l", 65840, 66480], ["i", 66800, 67120]], "fr", 68000);
  const timeline = compilePhoneticLipTimeline({ ...source, phoneTiming: "emission" }).timeline;
  const cue = timeline.articulationClosureTrack!;
  const sampled = presentation(timeline);
  assert.equal(cue[1]! - cue[0]!, 640, "The transition retains a 40 ms closing ramp");
  assert(sampled.articulationClosureAt(63600 / 16000) <= .5, "The vowel still has visible aperture");
  for (const at of [63920, 64240, 64560]) {
    assert.equal(sampled.articulationClosureAt(at / 16000), 1, "The measured /m/ remains sealed");
  }
});

test("French palatal glide stays close instead of inserting an open smile before i", () => {
  const j = heldPose("j"), i = heldPose("i");
  assert(j.width > .2 && j.width <= i.width);
  assert(j.opening > .2 && j.opening <= i.opening && i.opening - j.opening < .04);
  assert(j.cornerY < .1 && j.labiodental === 0 && j.tongueTip === 0);
  const t = compilePhoneticLipTimeline(input([["i",0,4_800],["j",4_800,6_400],["i",6_400,12_800]])).timeline;
  const p = presentation(t), out = createQueensSpeechPose();
  for (let ms = 250; ms <= 450; ms += 5) {
    p.sampleInto(ms/1000,out);
    assert(out.opening <= i.opening + .001, "No extra opening through /i j i/");
    assert(out.cornerY < .1, "No broad palatal smile");
  }
});

test("measured French bilabial spans remain fully sealed until their measured end", () => {
  const x = input([["m", 3_200, 9_600], ["a", 9_600, 12_800]]);
  const plan = createPhoneticArticulationPlan({ transcript: x.transcript, endSample: sample(12_800), wordAlignment: x.wordAlignment });
  assert.deepEqual([...plan.acousticStartSamples!], [3_200, 9_600]);
  assert.deepEqual([...plan.acousticEndSamples!], [9_600, 12_800]);
  const p = presentation(compilePhoneticLipTimeline(x).timeline);
  for (const at of [.2, .3, .4, .5, .59, .6]) assert.equal(p.articulationClosureAt(at), 1);
  assert.equal(p.articulationClosureAt(.7), 0, "following vowel owns its acoustic centre");
});

test("bilabial seals remain distinct across a short intervening vowel", () => {
  const t = compilePhoneticLipTimeline(input([["p", 3_000, 3_320], ["a", 4_000, 4_320], ["p", 5_000, 5_320], ["a", 6_000, 12_800]])).timeline;
  const p = presentation(t);
  assert.equal(p.articulationClosureAt(3_160 / 16_000), 1);
  assert.equal(p.articulationClosureAt(5_160 / 16_000), 1);
  assert(p.articulationClosureAt(4_160 / 16_000) < .01);
});

test("explicit articulators distinguish F/V contact from graded tongue-tip gestures", () => {
  const f = heldPose("f"), v = heldPose("v"), l = heldPose("l"), t = heldPose("t"), n = heldPose("n");
  assert((f.labiodental ?? 0) > .7 && f.tongueTip === 0);
  assert.deepEqual(f, v);
  assert((l.tongueTip ?? 0) > (t.tongueTip ?? 0) && (t.tongueTip ?? 0) > (n.tongueTip ?? 0));
  assert.equal(t.labiodental, 0);
  assert.equal(heldPose("s").tongueTip, 0);
  assert.equal(heldPose("a").labiodental, 0);
});

test("articulator storage validates full ownership, shape and finite unit-range coefficients", () => {
  const t = held("f"); assertFiniteLipTimeline(t);
  for (const invalid of [new Float32Array(1), new Float32Array(t.frameCount * 2 + 1).subarray(1),
    new Float32Array(t.frameCount * 2).fill(NaN), new Float32Array(t.frameCount * 2).fill(1.1), new Float32Array(t.frameCount * 2).fill(-.1)]) {
    assert.throws(() => assertFiniteLipTimeline({ ...t, articulatorValues: invalid }), /articulator/);
  }
  const { articulatorValues: _sidecar, ...legacy } = t;
  assertFiniteLipTimeline(legacy);
});

test("structured clone and transferable buffers preserve the optional sidecar", () => {
  const t = held("f"), before = t.articulatorValues!.slice(), clone = structuredClone(t);
  assertFiniteLipTimeline(clone); assert.deepEqual(clone.articulatorValues, before);
  assert.notEqual(clone.articulatorValues!.buffer, t.articulatorValues!.buffer);
  const moved = structuredClone(t, { transfer: [t.values.buffer, t.activity.buffer, t.articulatorValues!.buffer] });
  assert.equal(t.articulatorValues!.byteLength, 0);
  assertFiniteLipTimeline(moved); assert.deepEqual(moved.articulatorValues, before);
});

test("presentation interpolates explicit articulators and clears them on legacy reuse", () => {
  const t = held("f"), p = new QueensLipPresentation({ poseLeadMilliseconds: 0 });
  t.articulatorValues![0] = .2; t.articulatorValues![2] = .8;
  p.stageCompactTimeline("f", 0, t); p.activateCompactTimeline("f", 0, { mediaTimeSeconds: 0, startSample: sample(0) });
  const out = createQueensSpeechPose(); p.sampleInto(200 / 16_000, out);
  assert(Math.abs(out.labiodental! - .5) < 1e-7);
  p.deactivate(); const { articulatorValues: _sidecar, ...legacy } = held("a");
  p.stageCompactTimeline("a", 1, legacy); p.activateCompactTimeline("a", 1, { mediaTimeSeconds: 0, startSample: sample(0) });
  p.sampleInto(.4, out); assert.equal(out.labiodental, 0); assert.equal(out.tongueTip, 0);
});

test("the direct transport retains articulators across both progressive ownership slots", async () => {
  const p = new QueensLipPresentation(), transport = new DirectSpeechPresentation(p, () => {}), out = createQueensSpeechPose();
  const a = await transport.stageTimeline(held("f"));
  await transport.activateTimeline(a, { mediaTimeSeconds: 0, startSample: sample(0), neutralAtSample: sample(12_800) });
  const b = await transport.stageTimeline(held("l"));
  await transport.activateTimeline(b, { mediaTimeSeconds: .8, startSample: sample(12_800), neutralAtSample: sample(25_600) });
  p.sampleInto(.4, out); assert(out.labiodental! > .7); assert.equal(out.tongueTip, 0);
  p.sampleInto(1.2, out); assert(out.tongueTip! > .5); assert.equal(out.labiodental, 0);
  const repeated = { ...out }; p.sampleInto(1.1, out); p.sampleInto(1.2, out); assert.deepEqual(out, repeated);
  await transport.cancelTimeline(a, "completed");
  p.sampleInto(1.2, out); assert.deepEqual(out, repeated);
  await transport.cancelTimeline(b, "completed"); assert.equal(p.isActive, false);
});

test("pause and final release damp articulators on the same authoritative audio clock", () => {
  const t = held("f"), p = new QueensLipPresentation(), out = createQueensSpeechPose();
  p.stageCompactTimeline("f", 0, t); p.activateCompactTimeline("f", 0, {
    mediaTimeSeconds: 0, startSample: sample(0), releaseStartSample: sample(11_200), neutralAtSample: sample(12_800),
    mouthGateTransitions: new Uint32Array([3_200, 4_800, 8_000, 9_600]),
  });
  p.sampleInto(.1, out); const full = out.labiodental!; assert(full > .7);
  p.sampleInto(.4, out); assert.equal(out.labiodental, 0); assert.equal(out.tongueTip, 0);
  const ungated = presentation(t), reference = createQueensSpeechPose();
  ungated.sampleInto(.65, reference); p.sampleInto(.65, out); assert.equal(out.labiodental, reference.labiodental);
  ungated.sampleInto(.75, reference); p.sampleInto(.75, out); assert(Math.abs(out.labiodental! - reference.labiodental! / 2) < 1e-7);
  p.sampleInto(.8, out); assert.equal(out.labiodental, 0); assert.equal(out.tongueTip, 0); assert.equal(out.rest, true);
});

test("pose copy, external read and rest cannot retain stale optional articulators", () => {
  const output = createQueensSpeechPose({ labiodental: .8, tongueTip: .6 });
  copyQueensSpeechPose(output, createQueensSpeechPose()); assert.equal(output.labiodental, 0); assert.equal(output.tongueTip, 0);
  readQueensSpeechPoseInto(output, { ...createQueensSpeechPose(), labiodental: 2, tongueTip: -.2 });
  assert.equal(output.labiodental, 1); assert.equal(output.tongueTip, 0);
  writeQueensRestSpeechPose(output); assert.equal(output.labiodental, 0); assert.equal(output.tongueTip, 0);
});

test("the five other language timelines retain their previous four-channel bytes", () => {
  // Captured from the pre-change compiler with these exact PCM/phone fixtures.
  const expected: [QueensSpeechLanguage, string][] = [
    ["en", "ef38854e3e4b6ff2131d78100b9447f860abd67749de08482cfdffd8778cc7cc"],
    ["pt-BR", "54bc5e6e2d3454650614b397cfea44fc8e643c04284f2967bc5c6ec20f18c9ab"],
    ["es-419", "ef38854e3e4b6ff2131d78100b9447f860abd67749de08482cfdffd8778cc7cc"],
    ["it", "ef38854e3e4b6ff2131d78100b9447f860abd67749de08482cfdffd8778cc7cc"],
    ["de", "ef38854e3e4b6ff2131d78100b9447f860abd67749de08482cfdffd8778cc7cc"],
  ];
  const phones = ["p", "a", "i", "e", "u", "o", "ɔ", "y", "ø", "œ", "f", "v", "s", "z", "t", "d", "n", "l", "m"];
  for (const [language, hash] of expected) {
    const t = compilePhoneticLipTimeline(input(phones.map((phone, i) => [phone, i * 3_200, (i + 1) * 3_200]), language, phones.length * 3_200)).timeline;
    assert.equal(createHash("sha256").update(new Uint8Array(t.values.buffer)).digest("hex"), hash);
    assert.equal(createHash("sha256").update(t.activity).digest("hex"), "f1736b4a255e4c78f3b8400386de23fd372ccf066b7971d7710fce21926054e8");
    assert.equal(createHash("sha256").update(new Uint8Array(t.articulationClosureTrack!.buffer)).digest("hex"), "602d4e323189e98895894ce4f65d66f62f5923e117a14a04c5bd9ba10423ed79");
    assert.equal(t.articulatorValues, undefined);
  }
});

test('CTC event centres do not force a whole bilabial reopening into ten milliseconds',()=>{
 const source=input([['b',4800,5120],['ɔ̃',5120,5440],['ʒ',7360,7680],['u',8320,8640],['ʁ',11200,11520]]);
 const interval=presentation(compilePhoneticLipTimeline(source).timeline);
 const emission=presentation(compilePhoneticLipTimeline({...source,phoneTiming:'emission'}).timeline);
 assert.equal(emission.articulationClosureAt(.30),1);
 assert.equal(emission.articulationClosureAt(.32),1);
 assert(interval.articulationClosureAt(.34)<.01);
 assert(emission.articulationClosureAt(.34)>.70);
 assert(emission.articulationClosureAt(.39)<.02);
 assert.equal(emission.articulationClosureAt(.40),0);
 const read=p=>{const out=createQueensSpeechPose();p.sampleInto(.50,out);return out;};
 assert.equal(read(emission).opening,read(interval).opening,'the later vowel retains its opening at the same time');
});

test('A short incoming French seal reuses the open hold without swallowing the intervening vowel',()=>{
 // Measured /p ɛ ʁ m ɛ t/ intervals from "permettent", relative to its word.
 const x=input([['p',480,800],['ɛ',1440,1760],['ʁ',2081,2721],['m',3361,3681],['ɛ',4002,4322],['t',5603,5923]],'fr',6083);
 const t=compilePhoneticLipTimeline({...x,phoneTiming:'emission'}).timeline;
 const p=presentation(t),track=t.articulationClosureTrack!;
 assert.equal(track.length,10);
 assert(track[5]!>=track[3]!, 'The preceding reopening finishes before the new attack');
 assert(track[5]!>=1600, 'Do not introduce closure before the intervening vowel centre');
 assert(track[6]!-track[5]!>=800, 'Available space gives the next attack at least50ms');
 assert.equal(p.articulationClosureAt(track[3]!/16000),0,'A fully open instant separates the two seals');
 // CTC emissions are anchors, not full gesture intervals: the existing first
 // release starts at721. Its plateau and both acoustic centres stay sealed.
 for(const at of [480,640,721,3361,3521,3681])assert.equal(p.articulationClosureAt(at/16000),1,'Existing seal preserved');
 for(let at=track[5]!;at<track[6]!;at+=80){
  const change=p.articulationClosureAt((at+256)/16000)-p.articulationClosureAt(at/16000);
  assert(change<.5,'No near-instantaneous closing over16ms');
 }
 assertFiniteLipTimeline(t);
});

test('French emission release crosses a brief glide without moving its measured seal',()=>{
 // Measured /m w a/ from the diction corpus "raconte-moi", relative to its word.
 const source=input([['t',5528,5849],['m',7131,7452],['w',7452,7772],['a',7772,8093]],'fr',8960);
 const t=compilePhoneticLipTimeline({...source,phoneTiming:'emission'}).timeline;
 const track=t.articulationClosureTrack!;
 assert.equal(track.length,5);
 assert(track[3]!-track[2]!>=960,'The glide must not squeeze reopening into 20ms');
 const p=presentation(t);
 assert.equal(p.articulationClosureAt(7291.5/16000),1);
 assert(p.articulationClosureAt(7850/16000)>0,'Release can continue into vowel support');
 assert.equal(p.articulationClosureAt(8959/16000),0);
 assertFiniteLipTimeline(t);
});

test('Repeated French emissions preserve complete contacts and a finite vowel release',()=>{
 const source=input([['p',4490,4811],['a',5131,5452],['p',7377,7697],['a',8018,8339]],'fr',8960);
 const t=compilePhoneticLipTimeline({...source,phoneTiming:'emission'}).timeline;
 const track=t.articulationClosureTrack!,p=presentation(t);
 assert.equal(track.length,10);
 assertContactRampMotion(t,0,'release',960);
 for(const[start,end]of [[4490,4811],[7377,7697]])for(let at=start!;at<=end!;at++)assert.equal(p.articulationClosureAt(at/16000),1);
 const centreClosure=p.articulationClosureAt(5291.5/16000);
 assert(centreClosure>=0&&centreClosure<1,'The sparse vowel centre permits reopening without prescribing a fixed half-release');
 let minimum=1;for(let at=4811;at<=7377;at++)minimum=Math.min(minimum,p.articulationClosureAt(at/16000));
 assert(minimum<.1,'The longer gap still permits a nearly complete reopening');
 assertFiniteLipTimeline(t);
});

test('French palatal nasal carries vowel width without inserting a glide smile or tongue-tip lift',()=>{
 const at=(vowel:string)=>{
  const t=compilePhoneticLipTimeline(input([[vowel,0,4400],['ɲ',4400,7600],[vowel,7600,12000]],'fr',12000)).timeline;
  const out=createQueensSpeechPose();presentation(t).sampleInto(.375,out);return out;
 };
 const rounded=at('u'),spread=at('i'),isolated=heldPose('ɲ');
 assert(rounded.width<-.25 && spread.width>.18,'The lips retain their vowel context');
 assert(isolated.width<.10 && isolated.cornerY<.12,'No fixed palatal-glide smile');
 assert.equal(rounded.tongueTip,0,'Palatal contact is not a tongue-tip lift');
 assert.equal(spread.tongueTip,0);
 assert.equal(rounded.opening,spread.opening);
 const blocked=input([['u',0,3200],['p',3200,4800],['ɲ',4800,12800]]);
 const out=createQueensSpeechPose();presentation(compilePhoneticLipTimeline(blocked).timeline).sampleInto(.55,out);
 assert.equal(out.width,isolated.width,'A bilabial seal stops borrowed lip context');
});

test('A compressed French closing ramp can use its surplus lead while preserving measured contact',()=>{
 // Measured /p r o m n a d/ in « promenade », translated on the same clock.
 const source=input([['p',896,1217],['ʁ',1538,1858],['o',2179,2500],['m',3141,3782],['n',4424,4744],['a',5065,5386],['d',6348,6668]],'fr',7200);
 const t=compilePhoneticLipTimeline({...source,phoneTiming:'emission'}).timeline;
 const p=presentation(t),track=t.articulationClosureTrack!;
 assert.equal(track.length,10);
 assertContactRampMotion(t,5,'attack',1120);
 assert.equal(track[6],3141,'Complete contact no later than the measured /m/ start');
 for(const at of [3141,3461.5,3782])assert.equal(p.articulationClosureAt(at/16000),1);
 const vowelClosure=p.articulationClosureAt(2339.5/16000);
 assert(vowelClosure>=0&&vowelClosure<.5,'The available bounded movement permits an opening at the vowel');
 for(let at=896;at<=1217;at++)assert.equal(p.articulationClosureAt(at/16000),1,'The preceding contact is preserved too');
 assert(track[5]!<track[6]! && track[6]!<=track[7]! && track[7]!<track[8]!,'Finite gestures preserve the complete contact, whether their ramps overlap or separate');
 assertFiniteLipTimeline(t);
});
