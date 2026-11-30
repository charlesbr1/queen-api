import {
  assertFiniteLipTimelinePreparationId,
  QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE,
  QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP,
  QUEENS_FINITE_LIP_TIMELINE_CHANNELS,
  QUEENS_FINITE_LIP_ARTICULATOR_CHANNELS,
  QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES,
  QUEENS_FINITE_LIP_TIMELINE_SAMPLE_RATE_HZ,
  QUEENS_LIP_TIMELINE_RELEASE_SAMPLES,
  type FiniteLipTimeline,
} from "../../buddy/speech/finite-lip-timeline.js";
import { QUEENS_SPEECH_REST_MORPHOLOGY } from "../../buddy/speech/speech-pose.js";
import {
  speechSampleTime,
  type SpeechSampleTime,
} from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import type { QueensWordAlignment } from
  "@cercle/queen-commons/internal/buddy/speech/word-alignment";
import {
  packQueensVisemeCueMetadata,
  QUEENS_VISEME_CUE_CLASS,
  QUEENS_VISEME_CUE_STRIDE,
  type QueensVisemeCueTrack,
} from "../../buddy/speech/viseme-cue-track.js";
import {
  VISUAL_CLASS,
  type VisualClass,
} from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import { resolveQueensSpeechLanguage, type QueensSpeechLanguage } from "@cercle/queen-commons/internal/engine/speech/speech-language";
import { createDurationCoarticulationSupport, writeDurationCoarticulatedPose, withRoundedGlideRelease } from "./duration-coarticulation.js";
import { compileSpeechJawValues } from "./speech-jaw-timeline.js";
import { FRENCH_EMISSION_LIP_SHAPES, prepareFrenchSpeechArticulation, refineStopReleases } from "./french-emission.js";
import {
  PHONETIC_ARTICULATION_TIMING,
  createPhoneticArticulationPlan,
  samplePhoneticArticulationInto,
  type MutablePhoneticArticulationSample,
  type PhoneticArticulationPlan,
  type PhoneticArticulationSource,
  type PhoneticArticulationTiming,
} from "./phonetic-articulation-plan.js";

const FINAL_SILENT_WINDOW_COUNT = 8;
const MAXIMUM_SPEECH_RMS = 0.18;
const MINIMUM_ACTIVE_RMS = 0.0015;
const ENERGY_ATTACK = 0.72;
const ENERGY_RELEASE = 0.42;
const TRANSITION_LIMIT_SAMPLES = 560;
const GAP_TRANSITION_LIMIT_SAMPLES = 960;
const CONNECTED_SPEECH_GAP_LIMIT_SAMPLES = 1_920;
// Begin the visible closing motion 125 ms before the acoustic anchor, reach a
// complete seal 35 ms before it, and keep that seal for 35 ms afterwards. The
// 70 ms plateau guarantees a fully closed rendered frame on both sides of the
// anchor at 30 fps, independently of the display phase. The release then ends
// 105 ms after the anchor unless a neighbouring phone shortens the envelope.
const BILABIAL_ENVELOPE_ATTACK_SAMPLES = 1_440;
const BILABIAL_SEAL_LEAD_SAMPLES = 560;
const BILABIAL_SEAL_TRAIL_SAMPLES = 560;
const BILABIAL_ENVELOPE_RELEASE_SAMPLES = 1_120;
// Prefer 75 ms of reopening when the measured acoustic interval permits it.
// This is a display interpolation budget, not a universal physiological rate.
// Acoustic seal/next-phone anchors always bound it, in every language.
const BILABIAL_MINIMUM_RELEASE_SAMPLES = 1_200; // 75 ms
// For an immediately following emission (within 20 ms), a 60 ms release
// exposes the short gesture sooner than the ordinary 75 ms envelope. Acoustic
// anchors and measured contact stay fixed; other contexts keep their budget.
const FRENCH_SHORT_RELEASE_SAMPLES = 960;
const FRENCH_SHORT_EMISSION_GAP_SAMPLES = 320;
const FRENCH_BRIEF_VOWEL_ATTACK_SAMPLES = 640; // 40 ms
const FRENCH_BILABIAL_MINIMUM_ATTACK_SAMPLES = 1_120; // 70 ms, if space permits
const INTERVENING_PHONE_OPEN_SAMPLES = 280;
// A forced word/phone boundary and the energy-based endpoint do not measure
// the same thing. Allow a 100 ms terminal uncertainty (the visual release
// duration), never beyond the decoded audio. This does not extend playback,
// move any phone, or change the measured return-to-neutral edge.
export const PHONETIC_ALIGNMENT_ENDPOINT_TOLERANCE_SAMPLES = 1_600;

const POSE_WIDEN = 0;
const POSE_CORNER = 1;
const POSE_INWARD = 2;
const POSE_STRETCH = 3;
const POSE_MORPHOLOGY_CHANNEL_COUNT = 4;
const POSE_CHANNEL_COUNT = 6; // Four morphology channels plus two explicit articulators.
const FRENCH_COARTICULATION_RADIUS_SAMPLES = 960; // 60 ms; exact seals remain separate.
// Morphology alone can use up to 12 ms less support around short emission
// gestures. Contact/tongue cues and measured closure timing retain 60 ms.
const FRENCH_BRIEF_GESTURE_RADIUS_SAMPLES = 768;

/**
 * Calibrated articulation targets, with the third coordinate pointing inward.
 * Energy modulates these targets, but never
 * chooses them: the complete pronunciation plan owns the mouth shape.
 */
const ARTICULATION_POSES = new Float32Array([
  0, 0, 0.1, 0, // neutral
  -0.1, -0.04, 0, 0.02, // p / b / m
  0.04, 0.1, -0.58, 0.07, // a / aa
  0.28, 0.3, -0.62, 0.06, // e / i
  -0.12, 0.12, -0.62, 0.1, // o / u
  0.02, 0.08, -0.16, 0.02, // unknown consonant
  0.18, 0.28, -0.5, 0.09, // f / v
  0.1, 0.12, -0.5, 0.1, // t / d / n / l
  0.02, 0.32, -0.15, 0.17, // ch / j
  0.32, 0.48, -0.28, 0.26, // k / g / ng
  0.32, 0.4, -0.46, 0.1, // s / z
  0.08, 0.18, -0.36, 0.07, // French r
  0.3, 0.22, -0.44, 0.03, // y glide / palatal
  -0.24, 0.05, -0.1, 0.1, // w glide
  0.22, 0.3, -0.38, 0.1, // open-mid vowels
  0.06, 0.25, -0.3, 0.14, // front-rounded vowels / hw glide
  0.12, 0.18, -0.18, 0.05, // schwa
  -0.1, 0.18, -0.26, 0.08, // English rhotic: rounded, smaller opening
  -0.08, 0.01, -0.07, 0.02, // bilabial approximant: narrow, never a sealed stop
]);

// French-only refinements retain height/rounding contrasts lost by broad
// shared visual classes. The third coordinate points inward as above.
// These conservative articulation targets require portrait-level render review.
const FRENCH_PHONE_POSES: Readonly<Record<string, Float32Array>> = Object.freeze({
  i: new Float32Array([0.24, 0.08, -0.26, 0.025]),
  e: new Float32Array([0.19, 0.10, -0.34, 0.04]),
  u: new Float32Array([-0.34, 0.025, -0.30, 0.07]),
  o: new Float32Array([-0.25, 0.06, -0.39, 0.07]),
  ɔ: new Float32Array([-0.18, 0.07, -0.46, 0.08]),
  y: new Float32Array([-0.27, 0.04, -0.27, 0.06]),
  ø: new Float32Array([-0.24, 0.07, -0.38, 0.065]),
  œ: new Float32Array([-0.18, 0.08, -0.44, 0.075]),
  ɥ: new Float32Array([-0.30, 0.035, -0.26, 0.055]),
});
const FRENCH_SIBILANT_POSE = new Float32Array([0.18, 0.10, -0.19, 0.03]);
const FRENCH_POSTALVEOLAR_POSE = new Float32Array([-0.13, 0.06, -0.30, 0.045]);
const FRENCH_LABIODENTAL_POSE = new Float32Array([0.12, 0.08, -0.38, 0.035]);
const FRENCH_TONGUE_TIP_POSE = new Float32Array([0.08, 0.10, -0.38, 0.045]);
const FRENCH_VELAR_POSE = new Float32Array([0, 0.04, -0.28, 0.03]);
const CONSONANT_CONTEXT_SAMPLES = 3_840; // 240 ms on the canonical audio clock.

function frenchVowelTarget(plan: PhoneticArticulationPlan, index: number): Float32Array | undefined {
  const phone = (plan.phoneSymbols?.[index] ?? "").normalize("NFC").replace(/[ˈˌːˑ]/gu, "");
  const detailed = FRENCH_PHONE_POSES[phone] ??
    (phone === "ɔ̃" ? FRENCH_PHONE_POSES.ɔ : phone === "œ̃" ? FRENCH_PHONE_POSES.œ : undefined);
  if (detailed) return detailed;
  const id = plan.classIds[index]!;
  if (![VISUAL_CLASS.OPEN_A, VISUAL_CLASS.WIDE_EI, VISUAL_CLASS.ROUND_OU,
    VISUAL_CLASS.OPEN_MID, VISUAL_CLASS.ROUND_FRONT, VISUAL_CLASS.SCHWA].some(value => value === id)) return;
  return ARTICULATION_POSES.subarray(id * 4, id * 4 + 4);
}

/** Internal consonants need not insert a fixed lip-spreading gesture between
 * rounded vowels. Velars retain their existing contextual width/corner/stretch;
 * rhotics and tongue-tip consonants borrow width only, preserving their own
 * opening, vertical lip gesture and explicit tongue contact.
 * Silence and lip closures delimit the context; this never borrows a shape
 * from the other side of a pause or a bilabial seal. */
function frenchConsonantTarget(
  plan: PhoneticArticulationPlan, index: number,
  base: Float32Array, widthOnly = false,
): Float32Array {
  const target = base.slice();
  const anchorAt = (i: number): number => plan.acousticStartSamples !== undefined
    ? plan.acousticAnchorSamples[i]!
    : (plan.startSamples[i]! + plan.endSamples[i]!) / 2;
  const center = anchorAt(index);
  let total = 0, width = 0, corner = 0, stretch = 0;
  for (const direction of [-1, 1]) {
    for (let next = index + direction; next >= 0 && next < plan.segmentCount; next += direction) {
      const left = Math.min(next, next - direction), right = left + 1;
      if (plan.startSamples[right]! > plan.endSamples[left]! ||
          plan.classIds[next] === VISUAL_CLASS.NEUTRAL ||
          plan.classIds[next] === VISUAL_CLASS.BILABIAL_CLOSE) break;
      const anchor = anchorAt(next);
      const distance = Math.abs(anchor - center);
      if (distance > CONSONANT_CONTEXT_SAMPLES) break;
      const vowel = frenchVowelTarget(plan, next);
      if (!vowel) continue;
      const weight = 1 / Math.max(320, distance);
      total += weight; width += vowel[0]! * weight;
      corner += vowel[1]! * weight; stretch += vowel[3]! * weight;
      break;
    }
  }
  if (total > 0) {
    target[0] = width / total;
    if (!widthOnly) { target[1] = corner / total; target[3] = stretch / total; }
  }
  return target;
}

export interface PhoneticLipTimelineInput {
  readonly preparationId: string;
  readonly transcript: string;
  readonly language?: QueensSpeechLanguage;
  readonly pcm16k: Float32Array;
  readonly relevantSpeechEndSample: SpeechSampleTime;
  readonly wordAlignment?: QueensWordAlignment;
  /** CTC emissions locate acoustic events; they are not complete gesture durations. */
  readonly phoneTiming?: "interval" | "emission";
  readonly signal?: AbortSignal;
}

export const PHONETIC_LIP_TIMELINE_REASON = Object.freeze({
  PHONE_ALIGNMENT: "phone-alignment",
  WORD_ALIGNMENT: "word-alignment",
  ALIGNMENT_UNAVAILABLE: "alignment-unavailable",
  ALIGNMENT_MISMATCH: "alignment-mismatch",
  ALIGNMENT_OUT_OF_BOUNDS: "alignment-out-of-bounds",
  EMPTY_AUDIO: "empty-audio",
} as const);

export type PhoneticLipTimelineReason =
  (typeof PHONETIC_LIP_TIMELINE_REASON)[keyof typeof PHONETIC_LIP_TIMELINE_REASON];

export type PhoneticLipTimelineTiming = PhoneticArticulationTiming;

export type PhoneticLipTimelineSource = PhoneticArticulationSource;

export interface PhoneticLipTimelineMetadata {
  readonly timing: PhoneticLipTimelineTiming;
  readonly source: PhoneticLipTimelineSource;
  /** Duration-weighted confidence of the timing-bearing alignment, if supplied. */
  readonly alignmentConfidence: number | null;
  readonly approximatedPhones?: readonly string[];
  readonly visualPhoneAliases?: readonly { readonly index: number; readonly measured: string; readonly visual: string }[];
  readonly reason: PhoneticLipTimelineReason;
}

export interface PhoneticLipTimelineCompilation {
  readonly timeline: FiniteLipTimeline;
  readonly metadata: Readonly<PhoneticLipTimelineMetadata>;
}

/**
 * Compile text, server timing and PCM prosody into one finite mouth timeline.
 *
 * Text determines every articulation, including consonants and closures.
 * Word timestamps place those articulations on the audio clock. PCM energy is
 * intentionally only a mild prosody control; it cannot keep the mouth open or
 * erase a text-confirmed bilabial closure.
 */
export function createPhoneticLipTimeline(
  input: PhoneticLipTimelineInput,
): FiniteLipTimeline {
  return compilePhoneticLipTimeline(input).timeline;
}

/** Compile one timeline together with the exact path that produced it. */
export function compilePhoneticLipTimeline({
  preparationId,
  transcript,
  pcm16k,
  relevantSpeechEndSample,
  wordAlignment,
  signal,
  language,
  phoneTiming = "interval",
}: PhoneticLipTimelineInput): PhoneticLipTimelineCompilation {
  if(phoneTiming!=="interval"&&phoneTiming!=="emission")throw new RangeError("Unknown phone timing semantics");
  const selectedLanguage = resolveQueensSpeechLanguage(language);
  assertFiniteLipTimelinePreparationId(preparationId);
  signal?.throwIfAborted();
  assertPcm(pcm16k);
  if (typeof transcript !== "string") {
    throw new TypeError("phonetic lip timeline transcript must be a string");
  }
  if (transcript.trim().length === 0) {
    throw new TypeError(
      "phonetic lip timeline transcript must be a non-empty string",
    );
  }
  const relevantEnd = speechSampleTime(relevantSpeechEndSample);
  if (relevantEnd > pcm16k.length) {
    throw new RangeError("phonetic speech end exceeds its PCM input");
  }

  // Allow a small terminal boundary disagreement so exact word phones remain
  // usable within the PCM duration. Digital silence gets no extension.
  const maximumAlignmentEnd = Math.min(
    pcm16k.length,
    relevantEnd === 0 ? 0
      : relevantEnd + PHONETIC_ALIGNMENT_ENDPOINT_TOLERANCE_SAMPLES,
  );
  const alignmentOutOfBounds = wordAlignmentExtendsPast(
    wordAlignment,
    maximumAlignmentEnd,
  );
  const selectedWordAlignment = alignmentOutOfBounds
    ? undefined
    : wordAlignment;
  const articulationEnd = selectedWordAlignment === undefined
    ? relevantEnd
    : Math.max(relevantEnd, wordAlignmentEnd(selectedWordAlignment));
  const measuredArticulation = createPhoneticArticulationPlan({
    transcript,
    language: selectedLanguage,
    endSample: speechSampleTime(articulationEnd),
    ...(selectedWordAlignment === undefined
      ? {}
      : { wordAlignment: selectedWordAlignment }),
  });
  const frenchEmission = selectedLanguage === "fr" && phoneTiming === "emission";
  const french = frenchEmission && selectedWordAlignment !== undefined &&
    measuredArticulation.timing === PHONETIC_ARTICULATION_TIMING.PHONE_ALIGNED
    ? prepareFrenchSpeechArticulation(pcm16k, selectedWordAlignment, relevantEnd)
    : undefined;
  const visualAlignment = french?.words ?? selectedWordAlignment;
  const visualArticulation = visualAlignment !== selectedWordAlignment
    ? createPhoneticArticulationPlan({
        transcript, language: selectedLanguage, endSample: speechSampleTime(articulationEnd),
        wordAlignment: visualAlignment!,
      })
    : measuredArticulation;
  const visualPhoneAliases: { index: number; measured: string; visual: string }[] = [];
  // The emission recognizer spells a brief /ɥ i/ gesture as y+i. Restrict
  // this visual interpretation to short, nearby phones inside the same word.
  // Long /y/, word boundaries, interval alignments and measured IPA stay exact.
  const visualSymbols = visualArticulation.phoneSymbols?.slice();
  if (frenchEmission && visualSymbols &&
      visualAlignment?.every(word => word.phones?.length)) {
    for (const word of visualAlignment) {
      const phones = word.phones!;
      for (let i = 0; i + 1 < phones.length; i++) {
        const current = phones[i]!, next = phones[i + 1]!;
        if (current.symbol === "y" && next.symbol === "i" &&
            current.endSample - current.startSample <= 640 &&
            next.startSample - current.endSample <= 960) {
          // Punctuation inserts neutral plan segments; source phone offsets
          // therefore are not plan offsets. Bind both measured spans exactly.
          const index = visualSymbols.findIndex((symbol, j) => symbol === "y" &&
            visualArticulation.acousticStartSamples?.[j] === current.startSample &&
            visualArticulation.acousticEndSamples?.[j] === current.endSample &&
            visualSymbols[j + 1] === "i" &&
            visualArticulation.acousticStartSamples?.[j + 1] === next.startSample &&
            visualArticulation.acousticEndSamples?.[j + 1] === next.endSample);
          if (index >= 0) {
            visualSymbols[index] = "ɥ";
            visualPhoneAliases.push({ index, measured: "y", visual: "ɥ" });
          }
        }
      }
    }
  }
  const articulation = visualPhoneAliases.length
    ? Object.freeze({ ...visualArticulation, visualPhoneSymbols: Object.freeze(visualSymbols!) })
    : visualArticulation;
  if (!hasPronounceableArticulation(articulation)) {
    throw new TypeError(
      "phonetic lip timeline transcript must contain a pronounceable token",
    );
  }
  const sourceWindowCount = Math.ceil(
    pcm16k.length / QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP,
  );
  const frameCount = sourceWindowCount + FINAL_SILENT_WINDOW_COUNT - 1;
  const values = new Float32Array(
    frameCount * QUEENS_FINITE_LIP_TIMELINE_CHANNELS,
  );
  const activity = new Uint8Array(frameCount).fill(1);
  const articulatorValues = selectedLanguage === "fr"
    ? new Float32Array(frameCount * QUEENS_FINITE_LIP_ARTICULATOR_CHANNELS)
    : undefined;
  const peakRms = measuredPeakRms(pcm16k, relevantEnd);
  const articulationSample: MutablePhoneticArticulationSample = {
    classId: VISUAL_CLASS.NEUTRAL,
    weight: 0,
    segmentIndex: -1,
    startSample: 0,
    endSample: 0,
  };
  const pose = new Float32Array(POSE_CHANNEL_COUNT);
  const neighborPose = new Float32Array(POSE_CHANNEL_COUNT);
  const durationSupport = selectedLanguage !== "fr" || articulation.timing === PHONETIC_ARTICULATION_TIMING.PHONE_ALIGNED
    ? createDurationCoarticulationSupport(
        articulation, CONNECTED_SPEECH_GAP_LIMIT_SAMPLES,
        selectedLanguage === "fr" ? FRENCH_COARTICULATION_RADIUS_SAMPLES : undefined,
        selectedLanguage === "fr" && phoneTiming === "emission" ? FRENCH_BRIEF_GESTURE_RADIUS_SAMPLES : undefined,
      )
    : null;
  const articulationSupport = durationSupport && selectedLanguage === "fr" && phoneTiming === "emission"
    ? withRoundedGlideRelease(articulation, durationSupport) : durationSupport;
  const writeDurationTarget = (classId: VisualClass, weight: number, energy: number, target: Float32Array, index?: number): void => {
    if (index === undefined) writeClassPose(classId, weight, energy, target);
    else writeSegmentPose(articulation, index, energy, target, frenchEmission);
  };
  let smoothedEnergy = 0;

  for (let frame = 0; frame < sourceWindowCount; frame += 1) {
    if ((frame & 127) === 0) signal?.throwIfAborted();
    const center =
      QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE +
      frame * QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP;
    const outputOffset = frame * QUEENS_FINITE_LIP_TIMELINE_CHANNELS;
    const output = values.subarray(
      outputOffset,
      outputOffset + QUEENS_FINITE_LIP_TIMELINE_CHANNELS,
    );
    if (center >= relevantEnd) {
      const previousOffset = outputOffset - QUEENS_FINITE_LIP_TIMELINE_CHANNELS;
      if (
        center < relevantEnd + QUEENS_LIP_TIMELINE_RELEASE_SAMPLES &&
        previousOffset >= 0 &&
        activity[frame - 1] === 0
      ) {
        output.set(values.subarray(
          previousOffset,
          previousOffset + QUEENS_FINITE_LIP_TIMELINE_CHANNELS,
        ));
        activity[frame] = 0;
        if (articulatorValues !== undefined) {
          articulatorValues[frame * 2] = articulatorValues[(frame - 1) * 2]!;
          articulatorValues[frame * 2 + 1] = articulatorValues[(frame - 1) * 2 + 1]!;
        }
      } else {
        output.set(QUEENS_SPEECH_REST_MORPHOLOGY);
      }
      smoothedEnergy *= ENERGY_RELEASE;
      continue;
    }

    const rawEnergy = normalizedWindowEnergy(pcm16k, center, peakRms);
    const smoothing = rawEnergy >= smoothedEnergy ? ENERGY_ATTACK : ENERGY_RELEASE;
    smoothedEnergy += (rawEnergy - smoothedEnergy) * smoothing;
    const silentPose = articulationSupport !== null
      ? writeDurationCoarticulatedPose(
          articulation, articulationSupport, center, smoothedEnergy,
          writeDurationTarget, pose, neighborPose,
        )
      : writeArticulationPose(
          articulation,
          speechSampleTime(center),
          smoothedEnergy,
          articulationSample,
          pose,
          neighborPose,
        );
    if (silentPose) {
      output.set(QUEENS_SPEECH_REST_MORPHOLOGY);
      continue;
    }

    output[0] = pose[POSE_WIDEN]!;
    output[1] = pose[POSE_CORNER]!;
    output[2] = -pose[POSE_INWARD]!;
    output[3] = pose[POSE_STRETCH]!;
    if (articulatorValues !== undefined) {
      articulatorValues[frame * 2] = pose[4]!;
      articulatorValues[frame * 2 + 1] = pose[5]!;
    }
    activity[frame] = 0;
  }

  for (let frame = sourceWindowCount; frame < frameCount; frame += 1) {
    values.set(
      QUEENS_SPEECH_REST_MORPHOLOGY,
      frame * QUEENS_FINITE_LIP_TIMELINE_CHANNELS,
    );
  }
  signal?.throwIfAborted();

  const remainder =
    pcm16k.length % QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP;
  const articulationClosureTrack = createBilabialCueTrack(
    articulation,
    relevantEnd,
    phoneTiming,
    selectedLanguage === "fr" && phoneTiming === "emission",
  );
  if (selectedLanguage === "fr" && phoneTiming === "emission" &&
      articulation.acousticStartSamples !== undefined && articulation.phoneSymbols !== undefined) {
    shortenConnectedVocalicReleases(articulation, articulationClosureTrack);
    scaleConnectedBilabialRamps(articulation, articulationClosureTrack, values);
    if (french) refineStopReleases(articulationClosureTrack, french.releases);
  }
  const timeline: FiniteLipTimeline = {
    preparationId,
    values,
    ...(articulatorValues === undefined ? {} : { articulatorValues }),
    ...(selectedLanguage === "fr" ? { jawValues: compileSpeechJawValues(values) } : {}),
    ...(selectedLanguage === "fr" && phoneTiming === "emission"
      ? { preserveLabialRounding: true as const } : {}),
    activity,
    frameCount,
    channelCount: QUEENS_FINITE_LIP_TIMELINE_CHANNELS,
    firstCenterSample: QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE,
    sampleStep: QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP,
    sampleRateHz: QUEENS_FINITE_LIP_TIMELINE_SAMPLE_RATE_HZ,
    processingSize: 2,
    presentationLeadSamples:
      QUEENS_FINITE_LIP_TIMELINE_FIRST_CENTER_SAMPLE,
    ...(articulationClosureTrack.length === 0
      ? {}
      : { articulationClosureTrack }),
    sourceSampleCount: pcm16k.length,
    paddedSamples: remainder === 0
      ? 0
      : QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP - remainder,
    zeroWindows: FINAL_SILENT_WINDOW_COUNT,
    endReason: "silence",
  };
  const metadata = phoneticTimelineMetadata(
    measuredArticulation,
    relevantEnd,
    wordAlignment,
    selectedWordAlignment,
    alignmentOutOfBounds,
  );
  return Object.freeze({ timeline, metadata: visualPhoneAliases.length
    ? Object.freeze({ ...metadata, visualPhoneAliases: Object.freeze(visualPhoneAliases.map(alias => Object.freeze(alias))) })
    : metadata });
}

function hasPronounceableArticulation(
  articulation: PhoneticArticulationPlan,
): boolean {
  for (const classId of articulation.classIds) {
    if (classId !== VISUAL_CLASS.NEUTRAL) return true;
  }
  return false;
}

function wordAlignmentExtendsPast(
  alignment: QueensWordAlignment | undefined,
  maximumEnd: number,
): boolean {
  if (!Array.isArray(alignment)) return false;
  return alignment.some((item) =>
    typeof item === "object" &&
    item !== null &&
    Number.isSafeInteger(Number(item.endSample)) &&
    Number(item.endSample) > maximumEnd
  );
}

function wordAlignmentEnd(alignment: QueensWordAlignment): number {
  let end = 0;
  for (const item of alignment) end = Math.max(end, Number(item.endSample));
  return end;
}

function phoneticTimelineMetadata(
  articulation: PhoneticArticulationPlan,
  relevantEnd: number,
  requestedAlignment: QueensWordAlignment | undefined,
  selectedAlignment: QueensWordAlignment | undefined,
  alignmentOutOfBounds: boolean,
): Readonly<PhoneticLipTimelineMetadata> {
  let reason: PhoneticLipTimelineReason;
  if (relevantEnd === 0) {
    reason = PHONETIC_LIP_TIMELINE_REASON.EMPTY_AUDIO;
  } else if (alignmentOutOfBounds) {
    reason = PHONETIC_LIP_TIMELINE_REASON.ALIGNMENT_OUT_OF_BOUNDS;
  } else if (
    articulation.timing === PHONETIC_ARTICULATION_TIMING.PHONE_ALIGNED
  ) {
    reason = PHONETIC_LIP_TIMELINE_REASON.PHONE_ALIGNMENT;
  } else if (
    articulation.timing === PHONETIC_ARTICULATION_TIMING.WORD_ALIGNED
  ) {
    reason = PHONETIC_LIP_TIMELINE_REASON.WORD_ALIGNMENT;
  } else {
    reason = requestedAlignment === undefined
      ? PHONETIC_LIP_TIMELINE_REASON.ALIGNMENT_UNAVAILABLE
      : PHONETIC_LIP_TIMELINE_REASON.ALIGNMENT_MISMATCH;
  }

  return Object.freeze({
    timing: articulation.timing,
    source: articulation.source,
    alignmentConfidence: alignmentConfidence(
      selectedAlignment,
      articulation.timing,
    ),
    reason,
    ...(articulation.approximatedPhones ? { approximatedPhones: articulation.approximatedPhones } : {}),
  });
}

function alignmentConfidence(
  alignment: QueensWordAlignment | undefined,
  timing: PhoneticArticulationTiming,
): number | null {
  if (
    alignment === undefined ||
    timing === PHONETIC_ARTICULATION_TIMING.PROPORTIONAL
  ) {
    return null;
  }
  let weightedConfidence = 0;
  let measuredDuration = 0;
  const add = (
    confidence: number | undefined,
    start: number,
    end: number,
  ): void => {
    if (confidence === undefined) return;
    const duration = Math.max(1, end - start);
    weightedConfidence += confidence * duration;
    measuredDuration += duration;
  };
  if (timing === PHONETIC_ARTICULATION_TIMING.PHONE_ALIGNED) {
    for (const word of alignment) {
      for (const phone of word.phones ?? []) {
        add(phone.confidence, phone.startSample, phone.endSample);
      }
    }
  } else {
    for (const word of alignment) {
      add(word.confidence, word.startSample, word.endSample);
    }
  }
  return measuredDuration === 0
    ? null
    : weightedConfidence / measuredDuration;
}

interface BilabialInterval {
  start: number;
  attackEnd: number;
  releaseStart: number;
  end: number;
  center: number;
  segmentIndex: number;
  measuredStart: number;
  measuredEnd: number;
  measuredCoarticulation: boolean;
  measuredReleaseSamples: number;
  maximumEndSample: number;
}

function createBilabialCueTrack(
  plan: PhoneticArticulationPlan,
  endSample: SpeechSampleTime,
  phoneTiming: "interval" | "emission" = "interval",
  measuredCoarticulation = false,
): QueensVisemeCueTrack {
  const minimumReleaseSamples = BILABIAL_MINIMUM_RELEASE_SAMPLES;
  const intervals: BilabialInterval[] = [];
  for (let index = 0; index < plan.segmentCount; index += 1) {
    if (plan.classIds[index] !== VISUAL_CLASS.BILABIAL_CLOSE) continue;
    const segmentStart = plan.startSamples[index]!;
    const segmentEnd = plan.endSamples[index]!;
    if (segmentEnd <= segmentStart) continue;
    const center = Math.min(
      endSample - 1,
      Math.max(
        segmentStart,
        plan.acousticStartSamples !== undefined
          ? plan.acousticAnchorSamples[index]!
          : plan.acousticAnchorSamples[index] || Math.round((segmentStart + segmentEnd) / 2),
      ),
    );
    const measuredStart = plan.acousticStartSamples?.[index] ?? center;
    const measuredEnd = plan.acousticEndSamples?.[index] ?? center;
    let attackEnd = Math.max(
      0,
      Math.min(measuredStart, center - BILABIAL_SEAL_LEAD_SAMPLES),
    );
    let releaseStart = Math.min(
      endSample - 1,
      Math.max(measuredEnd, center + BILABIAL_SEAL_TRAIL_SAMPLES),
    );
    const start = Math.max(0, Math.min(
      segmentStart,
      attackEnd - BILABIAL_ENVELOPE_ATTACK_SAMPLES,
    ));
    const nominalEnd = Math.min(endSample, Math.max(
      segmentEnd,
      releaseStart + BILABIAL_ENVELOPE_RELEASE_SAMPLES,
    ));
    // An emission centre immediately after a stop is not a deadline for a
    // fully open vowel. Keep its acoustic time, but permit a bounded release
    // into that vowel's supported gesture. Reliable intervals keep the measured
    // centre constraint. Later bilabial seals are separated below as before.
    let followingAnchor = nextNonBilabialAnchor(plan, index);
    if(phoneTiming==="emission"&&followingAnchor>center){
      const next=Array.from(plan.classIds).findIndex((id,j)=>j>index&&id!==VISUAL_CLASS.BILABIAL_CLOSE);
      if(next>=0){
        const releaseBudget=plan.phoneSymbols!==undefined&&followingAnchor-measuredEnd<=FRENCH_SHORT_EMISSION_GAP_SAMPLES
          ? FRENCH_SHORT_RELEASE_SAMPLES : minimumReleaseSamples;
        const desiredEnd=measuredEnd+releaseBudget;
        let supportedEnd=plan.endSamples[next]!;
        // A short glide is not a deadline for a completely reopened mouth
        // (e.g. /m w a/). Use the connected, non-bilabial gesture support up
        // to the release budget. A pause or the next lip seal stops the scan.
        for(let following=next+1; plan.phoneSymbols!==undefined&&plan.classIds[next]!==VISUAL_CLASS.NEUTRAL&&supportedEnd<desiredEnd&&following<plan.segmentCount;following++){
          if(plan.startSamples[following]!>supportedEnd||
             plan.classIds[following]===VISUAL_CLASS.NEUTRAL||
             plan.classIds[following]===VISUAL_CLASS.BILABIAL_CLOSE)break;
          supportedEnd=plan.endSamples[following]!;
        }
        followingAnchor=Math.min(supportedEnd,Math.max(followingAnchor,desiredEnd));
      }
    }
    const end = followingAnchor > center
      ? Math.min(nominalEnd, followingAnchor)
      : nominalEnd;
    if (end <= start) continue;
    const latestSmoothRelease = Math.min(
      end - 1,
      // In fast connected speech shorten the post-seal hold first. Keep the
      // measured seal and following phone fixed, but leave time to reopen.
      Math.max(center, measuredEnd, end - minimumReleaseSamples),
    );
    releaseStart = Math.max(
      attackEnd,
      Math.min(releaseStart, latestSmoothRelease),
    );
    attackEnd = Math.max(start, Math.min(attackEnd, releaseStart));
    const current: BilabialInterval = {
      start,
      attackEnd,
      releaseStart,
      end,
      center,
      segmentIndex: index,
      measuredStart,
      measuredEnd,
      measuredCoarticulation,
      measuredReleaseSamples: connectedVocalicReleaseSamples(plan, index) ?? minimumReleaseSamples,
      maximumEndSample: endSample,
    };
    const previous = intervals.at(-1);
    if (
      previous !== undefined &&
      current.start <= previous.end &&
      index === previous.segmentIndex + 1
    ) {
      previous.releaseStart = Math.max(
        previous.releaseStart,
        current.releaseStart,
      );
      previous.end = Math.max(previous.end, current.end);
      previous.center = center;
      previous.segmentIndex = index;
      previous.measuredEnd = Math.max(previous.measuredEnd, measuredEnd);
      previous.measuredReleaseSamples = current.measuredReleaseSamples;
    } else {
      if (previous !== undefined && current.start < previous.end) {
        separateBilabialIntervals(
          previous,
          current,
          interveningPhoneAnchor(plan, previous.segmentIndex, index),
          minimumReleaseSamples,
          plan.phoneSymbols === undefined ? 0 : FRENCH_BILABIAL_MINIMUM_ATTACK_SAMPLES,
          lastInterveningVowelAnchor(plan, previous.segmentIndex, index),
          phoneTiming === "emission" && plan.phoneSymbols !== undefined,
        );
        // Separation can consume the closing ramp while leaving an early
        // full-seal plateau (e.g. /o m/ in « promenade »). In emission mode
        // spend that surplus lead on the movement, but still seal by the
        // measured consonant start. Neither acoustic contact nor release moves.
        if (phoneTiming === "emission" && plan.phoneSymbols !== undefined) {
          current.attackEnd = Math.max(current.attackEnd, Math.min(
            measuredStart, current.center, current.releaseStart,
            current.start + FRENCH_BILABIAL_MINIMUM_ATTACK_SAMPLES,
          ));
        }
      }
      // A sparse emission immediately before this stop can otherwise be hidden
      // by the fixed early seal lead, even when there is no preceding bilabial
      // envelope to separate. Spend that surplus lead on the same 90 ms closing
      // movement, bounded by the preceding gesture and this measured contact.
      // Neutral segments and real word gaps retain their existing preparation.
      if (phoneTiming === "emission" && plan.phoneSymbols !== undefined && index > 0 &&
          plan.classIds[index - 1] !== VISUAL_CLASS.NEUTRAL &&
          plan.classIds[index - 1] !== VISUAL_CLASS.BILABIAL_CLOSE &&
          plan.startSamples[index]! <= plan.endSamples[index - 1]!) {
        const previousAnchor = plan.acousticAnchorSamples[index - 1]!;
        if (previousAnchor > 0 && previousAnchor < measuredStart) {
          current.start = Math.max(current.start, Math.min(previousAnchor,
            measuredStart - BILABIAL_ENVELOPE_ATTACK_SAMPLES));
          current.attackEnd = Math.max(current.attackEnd, Math.min(
            measuredStart, current.center, current.releaseStart,
            current.start + BILABIAL_ENVELOPE_ATTACK_SAMPLES));
          const previousEnd = plan.acousticEndSamples?.[index - 1];
          const previousStart = plan.acousticStartSamples?.[index - 1];
          if (current.attackEnd === measuredStart &&
              previousEnd !== undefined && previousStart !== undefined &&
              previousEnd - previousStart <= FRENCH_BRIEF_VOWEL_ATTACK_SAMPLES &&
              measuredStart - previousEnd <= FRENCH_SHORT_EMISSION_GAP_SAMPLES &&
              frenchVowelTarget(plan, index - 1) !== undefined) {
            // A short vowel directly before /m b p/ needs time to read.
            // Shorten only the approach to the seal, with a 40 ms floor.
            const approach = Math.max(FRENCH_BRIEF_VOWEL_ATTACK_SAMPLES,
              2 * (measuredStart - previousAnchor));
            current.start = Math.max(current.start, measuredStart - approach);
          }
        }
      }
      if (current.end > current.start) intervals.push(current);
    }
  }

  const valid = intervals.filter((interval) => interval.end > interval.start);
  const track = new Uint32Array(valid.length * QUEENS_VISEME_CUE_STRIDE);
  for (let index = 0; index < valid.length; index += 1) {
    const interval = valid[index]!;
    const offset = index * QUEENS_VISEME_CUE_STRIDE;
    track[offset] = interval.start;
    track[offset + 1] = interval.attackEnd;
    track[offset + 2] = interval.releaseStart;
    track[offset + 3] = interval.end;
    track[offset + 4] = packQueensVisemeCueMetadata(
      QUEENS_VISEME_CUE_CLASS.BILABIAL_CLOSE,
      0xff,
      0xff,
    );
  }
  return track;
}

/** A sparse vowel emission anchors half of a bounded opening movement, not
 * its completion. Pauses and another lip contact stop the connected search. */
function connectedVocalicReleaseSamples(plan: PhoneticArticulationPlan, source: number): number | undefined {
  const measuredEnd = plan.acousticEndSamples?.[source];
  if (measuredEnd === undefined) return undefined;
  for (let next = source + 1; next < plan.segmentCount; next++) {
    if (plan.startSamples[next]! > plan.endSamples[next - 1]! ||
        plan.classIds[next] === VISUAL_CLASS.NEUTRAL ||
        plan.classIds[next] === VISUAL_CLASS.BILABIAL_CLOSE) break;
    if ([VISUAL_CLASS.OPEN_A, VISUAL_CLASS.WIDE_EI, VISUAL_CLASS.ROUND_OU,
      VISUAL_CLASS.OPEN_MID, VISUAL_CLASS.ROUND_FRONT, VISUAL_CLASS.SCHWA,
      VISUAL_CLASS.PALATAL_GLIDE, VISUAL_CLASS.LABIAL_GLIDE].some(id => id === plan.classIds[next])) {
      const peak = plan.acousticAnchorSamples[next]!;
      if (peak <= measuredEnd) return undefined;
      return Math.min(BILABIAL_MINIMUM_RELEASE_SAMPLES,
        Math.max(FRENCH_SHORT_RELEASE_SAMPLES, 2 * (peak - measuredEnd)));
    }
  }
  return undefined;
}

function shortenConnectedVocalicReleases(plan: PhoneticArticulationPlan, track: QueensVisemeCueTrack): void {
  for (let offset = 0; offset < track.length; offset += QUEENS_VISEME_CUE_STRIDE) {
    const releaseStart = track[offset + 2]!, oldEnd = track[offset + 3]!;
    let source = -1;
    for (let index = 0; index < plan.segmentCount; index++) {
      if (plan.classIds[index] === VISUAL_CLASS.BILABIAL_CLOSE &&
          plan.acousticStartSamples![index]! >= track[offset + 1]! &&
          plan.acousticEndSamples![index]! <= releaseStart &&
          plan.acousticAnchorSamples[index]! >= track[offset]! && plan.acousticAnchorSamples[index]! < oldEnd) source = index;
    }
    if (source < 0) continue;
    const duration = connectedVocalicReleaseSamples(plan, source);
    if (duration === undefined) continue;
    const end = Math.max(releaseStart + FRENCH_SHORT_RELEASE_SAMPLES, plan.acousticEndSamples![source]! + duration);
    if (end < oldEnd) track[offset + 3] = end;
  }
}

/**
 * Adapt competing gestures to their phonetic displacement without moving a
 * measured seal. The existing duration is the budget for the largest phonetic
 * stroke, not a minimum duration for every small vowel. A cubic ramp of distance
 * D and duration T has peak speed 1.5D/T and acceleration 6D/T²; scaling T by
 * sqrt(D/Dmax) retains those absolute bounds. These are control-space budgets,
 * not measured physiological limits. Very short bridges can still undershoot.
 *
 * @internal Compiler step; exported for contact and motion-invariant tests.
 */
export function scaleConnectedBilabialRamps(
  plan: PhoneticArticulationPlan,
  track: QueensVisemeCueTrack,
  values: Float32Array,
): void {
  const source = new Uint32Array(track);
  const target = new Float32Array(POSE_CHANNEL_COUNT);
  // Canonical contact displacement in composeStableSpeechArticulation.
  const contactOpening = -0.16;
  let maximumPhoneticOpening = 0;
  for (let channel = POSE_INWARD; channel < ARTICULATION_POSES.length; channel += POSE_MORPHOLOGY_CHANNEL_COUNT) {
    maximumPhoneticOpening = Math.max(maximumPhoneticOpening, -ARTICULATION_POSES[channel]!);
  }
  for (const pose of Object.values(FRENCH_PHONE_POSES)) {
    maximumPhoneticOpening = Math.max(maximumPhoneticOpening, -pose[POSE_INWARD]!);
  }
  const referenceStroke = maximumPhoneticOpening - contactOpening;

  for (let offset = QUEENS_VISEME_CUE_STRIDE; offset < source.length; offset += QUEENS_VISEME_CUE_STRIDE) {
    const before = offset - QUEENS_VISEME_CUE_STRIDE;
    const releaseStart = source[before + 2]!, attackEnd = source[offset + 1]!;
    if (source[offset]! >= source[before + 3]! || releaseStart >= attackEnd) continue;
    let maximumOpening = -Infinity, first = -1, last = -1;
    for (let index = 0; index < plan.segmentCount; index++) {
      const anchor = plan.acousticAnchorSamples[index]!;
      if (anchor <= releaseStart || anchor >= attackEnd) continue;
      if (plan.classIds[index] === VISUAL_CLASS.NEUTRAL ||
          plan.classIds[index] === VISUAL_CLASS.BILABIAL_CLOSE ||
          (index > 0 && plan.startSamples[index]! > plan.endSamples[index - 1]!)) {
        first = -1;
        break;
      }
      if (first < 0) first = index;
      last = index;
      writeSegmentPose(plan, index, 1, target);
      maximumOpening = Math.max(maximumOpening, Math.max(0, Math.min(1, -target[POSE_INWARD]!)));
    }
    if (first < 0 || last < first || !Number.isFinite(maximumOpening)) continue;
    if (last + 1 < plan.segmentCount && plan.startSamples[last + 1]! > plan.endSamples[last]!) continue;

    // Contextual morphology may exceed the intervening phone's own target.
    // Bound its complete original ramp span before accelerating either edge.
    maximumOpening = Math.max(maximumOpening, compiledOpeningMaximum(values,
      Math.min(releaseStart, source[offset]!),
      Math.max(source[before + 3]!, attackEnd)));
    if (maximumOpening > maximumPhoneticOpening) continue;
    const scale = Math.sqrt((maximumOpening - contactOpening) / referenceStroke);
    const release = Math.ceil((source[before + 3]! - releaseStart) * scale);
    const attack = Math.ceil((attackEnd - source[offset]!) * scale);
    track[before + 3] = releaseStart + release;
    // A third anticipated gesture may already have started. Preserve ordering
    // by lengthening this attack, never by accelerating the following gesture.
    track[offset] = Math.min(attackEnd - attack, source[offset + QUEENS_VISEME_CUE_STRIDE] ?? Infinity);
  }
}

function compiledOpeningMaximum(values: Float32Array, startSample: number, endSample: number): number {
  if (!(values instanceof Float32Array) || values.length === 0 ||
      values.length % QUEENS_FINITE_LIP_TIMELINE_CHANNELS !== 0) {
    throw new TypeError("Finite compiled morphology required");
  }
  const frames = values.length / QUEENS_FINITE_LIP_TIMELINE_CHANNELS;
  const step = QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP;
  // This compiler sets presentationLeadSamples=firstCenterSample: knot i is
  // presented at audio sample i*step. Linear interpolation is bounded by the
  // interval endpoints and interior knots; pause/release gates only attenuate.
  const knot = (index: number): number => {
    const value = values[Math.max(0, Math.min(frames - 1, index)) * QUEENS_FINITE_LIP_TIMELINE_CHANNELS + 2]!;
    if (!Number.isFinite(value)) throw new RangeError("Nonfinite compiled opening");
    return value;
  };
  const at = (sample: number): number => {
    const position = Math.max(0, Math.min(frames - 1, sample / step));
    const index = Math.floor(position);
    return knot(index) + (knot(Math.min(frames - 1, index + 1)) - knot(index)) * (position - index);
  };
  let maximum = Math.max(0, at(startSample), at(endSample));
  for (let index = Math.max(0, Math.ceil(startSample / step)); index <= Math.min(frames - 1, Math.floor(endSample / step)); index++) {
    maximum = Math.max(maximum, knot(index));
  }
  return maximum;
}

/**
 * A following measured articulation owns its acoustic centre. Finishing the
 * bilabial envelope no later than that sample prevents the release tail from
 * masking a close vowel such as /p ø/ in « peu ». Text-only plans carry zero
 * anchors and retain the conservative fixed envelope.
 */
function nextNonBilabialAnchor(
  plan: PhoneticArticulationPlan,
  bilabialIndex: number,
): number {
  for (let index = bilabialIndex + 1; index < plan.segmentCount; index += 1) {
    if (plan.classIds[index] === VISUAL_CLASS.BILABIAL_CLOSE) continue;
    const anchor = plan.acousticAnchorSamples[index]!;
    if (anchor > 0) return anchor;
  }
  return 0;
}

/**
 * Preserve both measured closures while carving out as much reopening time as
 * the acoustic centres allow. Even sub-frame /p a p/ spans remain monotone:
 * the two half-open envelopes may touch, but can never overlap or invert.
 */
function separateBilabialIntervals(
  previous: BilabialInterval,
  current: BilabialInterval,
  interveningAnchor: number,
  minimumReleaseSamples: number,
  minimumAttackSamples: number,
  protectedVowelAnchor: number,
  preserveEmissionRelease = false,
): void {
  if (current.center <= previous.center) {
    previous.releaseStart = Math.max(
      previous.releaseStart,
      current.releaseStart,
    );
    previous.end = Math.max(previous.end, current.end);
    previous.center = current.center;
    previous.segmentIndex = current.segmentIndex;
    current.start = previous.end;
    current.attackEnd = current.start;
    current.releaseStart = current.start;
    current.end = current.start;
    return;
  }

  const minimumLeftEnd = previous.center + 1;
  const maximumRightStart = current.center;
  const reopenAt = Math.max(
    minimumLeftEnd,
    Math.min(maximumRightStart, interveningAnchor),
  );
  const halfGap = Math.min(
    INTERVENING_PHONE_OPEN_SAMPLES,
    Math.floor((current.center - previous.center - 1) / 2),
  );
  // Preserve the vowel's fully open anchor, but in emission mode do not
  // spend scarce reopening time on a fixed hold before it. Reclaim only
  // that hold, never extend a seal across the intervening acoustic anchor.
  const releaseHold = preserveEmissionRelease
    ? Math.min(halfGap, Math.max(0, reopenAt - previous.releaseStart - minimumReleaseSamples))
    : halfGap;
  const leftEnd = Math.min(
    previous.end,
    Math.max(minimumLeftEnd, reopenAt - releaseHold),
  );
  const rightStart = Math.max(
    leftEnd,
    current.start,
    Math.min(maximumRightStart, reopenAt + halfGap),
  );

  previous.releaseStart = Math.max(
    previous.attackEnd,
    previous.center,
    Math.min(previous.releaseStart, leftEnd - minimumReleaseSamples),
  );
  previous.end = leftEnd;
  // A full-open hold can leave less than one displayed frame for the
  // next closure (e.g. /p ɛ ʁ m/). Reclaim that hold, not the measured seal or
  // the preceding release. Keep a fully open instant and do not begin closing
  // earlier over a vowel's acoustic centre. In tight sequences this budget is
  // best-effort; acoustic anchors and ordered, disjoint envelopes take priority.
  const attackEnd = Math.max(rightStart, current.attackEnd);
  current.start = Math.max(leftEnd, Math.min(rightStart, protectedVowelAnchor),
    Math.min(rightStart, attackEnd - minimumAttackSamples));
  current.attackEnd = attackEnd;
  if (previous.measuredCoarticulation && current.measuredCoarticulation &&
      previous.releaseStart < previous.measuredEnd) {
    // Separation must not consume the measured contact to force a fully open
    // CTC centre. Keep finite release and attack gestures; their overlap owns
    // partial reopening when the next contact arrives too soon for both.
    previous.releaseStart = previous.measuredEnd;
    previous.end = Math.min(previous.maximumEndSample,
      Math.max(previous.end, previous.measuredEnd + previous.measuredReleaseSamples));
    current.attackEnd = current.measuredStart;
    current.start = Math.max(0, Math.min(current.start,
      current.measuredStart - FRENCH_BILABIAL_MINIMUM_ATTACK_SAMPLES));
  }
}

function lastInterveningVowelAnchor(plan: PhoneticArticulationPlan, left: number, right: number): number {
  for (let index = right - 1; index > left; index--) {
    if ([VISUAL_CLASS.OPEN_A, VISUAL_CLASS.WIDE_EI, VISUAL_CLASS.ROUND_OU,
      VISUAL_CLASS.OPEN_MID, VISUAL_CLASS.ROUND_FRONT, VISUAL_CLASS.SCHWA].some(id => id === plan.classIds[index])) {
      return plan.acousticAnchorSamples[index] || Math.round((plan.startSamples[index]! + plan.endSamples[index]!) / 2);
    }
  }
  return 0;
}

function interveningPhoneAnchor(
  plan: PhoneticArticulationPlan,
  previousBilabial: number,
  nextBilabial: number,
): number {
  let selected = previousBilabial + 1;
  let selectedDistance = Number.POSITIVE_INFINITY;
  const midpoint = (
    (plan.acousticAnchorSamples[previousBilabial] ||
      (plan.startSamples[previousBilabial]! + plan.endSamples[previousBilabial]!) / 2) +
    (plan.acousticAnchorSamples[nextBilabial] ||
      (plan.startSamples[nextBilabial]! + plan.endSamples[nextBilabial]!) / 2)
  ) / 2;
  for (let index = previousBilabial + 1; index < nextBilabial; index += 1) {
    const anchor = plan.acousticAnchorSamples[index] ||
      Math.round((plan.startSamples[index]! + plan.endSamples[index]!) / 2);
    const distance = Math.abs(anchor - midpoint);
    if (distance < selectedDistance) {
      selected = index;
      selectedDistance = distance;
    }
  }
  return plan.acousticAnchorSamples[selected] ||
    Math.round((plan.startSamples[selected]! + plan.endSamples[selected]!) / 2);
}

function writeArticulationPose(
  plan: PhoneticArticulationPlan,
  atSample: SpeechSampleTime,
  energy: number,
  sample: MutablePhoneticArticulationSample,
  output: Float32Array,
  neighbor: Float32Array,
): boolean {
  samplePhoneticArticulationInto(plan, atSample, sample);
  if (sample.segmentIndex < 0 || sample.classId === VISUAL_CLASS.NEUTRAL) {
    return writeGapPose(plan, atSample, energy, output, neighbor);
  }

  const index = sample.segmentIndex;
  const start = sample.startSample;
  const end = sample.endSample;
  const duration = end - start;
  if (duration <= 0) return writeNeutralPose(output);

  writeSegmentPose(plan, index, energy, output);
  const transition = Math.min(TRANSITION_LIMIT_SAMPLES, duration * 0.3);
  if (transition <= 0) return false;

  if (atSample - start < transition) {
    if (writeNeighborPose(plan, index - 1, start, energy, neighbor)) {
      mixPoseInPlace(
        neighbor,
        output,
        0.5 + 0.5 * smoothstep((atSample - start) / transition),
        output,
      );
    }
  } else if (end - atSample < transition) {
    if (writeNeighborPose(plan, index + 1, end, energy, neighbor)) {
      mixPoseInPlace(
        output,
        neighbor,
        0.5 * smoothstep((atSample - (end - transition)) / transition),
        output,
      );
    }
  }
  return false;
}

function writeGapPose(
  plan: PhoneticArticulationPlan,
  atSample: number,
  energy: number,
  output: Float32Array,
  neighbor: Float32Array,
): boolean {
  const segment = segmentAtOrBefore(plan, atSample);
  let previous = segment;
  while (
    previous >= 0 &&
    plan.classIds[previous] === VISUAL_CLASS.NEUTRAL
  ) {
    previous -= 1;
  }
  let next = Math.max(0, segment + 1);
  while (
    next < plan.segmentCount &&
    plan.classIds[next] === VISUAL_CLASS.NEUTRAL
  ) {
    next += 1;
  }
  const previousEnd = previous >= 0 ? plan.endSamples[previous]! : 0;
  const nextStart = next < plan.segmentCount
    ? plan.startSamples[next]!
    : plan.endSample;
  const gapDuration = Math.max(0, nextStart - previousEnd);
  const transition = Math.min(
    GAP_TRANSITION_LIMIT_SAMPLES,
    gapDuration / 2,
  );
  const distanceAfter = atSample - previousEnd;
  const distanceBefore = nextStart - atSample;

  if (
    previous >= 0 &&
    next < plan.segmentCount &&
    gapDuration > 0 &&
    gapDuration <= CONNECTED_SPEECH_GAP_LIMIT_SAMPLES
  ) {
    writeSegmentPose(plan, previous, energy, output);
    writeSegmentPose(plan, next, energy, neighbor);
    mixPoseInPlace(
      output,
      neighbor,
      smoothstep(distanceAfter / gapDuration),
      output,
    );
    return false;
  }

  if (
    previous >= 0 &&
    distanceAfter >= 0 &&
    distanceAfter < transition &&
    plan.classIds[previous] !== VISUAL_CLASS.NEUTRAL
  ) {
    writeSegmentPose(plan, previous, energy, neighbor);
    writeNeutralPose(output);
    mixPoseInPlace(
      neighbor,
      output,
      smoothstep(distanceAfter / transition),
      output,
    );
    return false;
  }
  if (
    next < plan.segmentCount &&
    distanceBefore > 0 &&
    distanceBefore <= transition &&
    plan.classIds[next] !== VISUAL_CLASS.NEUTRAL
  ) {
    writeSegmentPose(plan, next, energy, neighbor);
    writeNeutralPose(output);
    mixPoseInPlace(
      output,
      neighbor,
      smoothstep(1 - distanceBefore / transition),
      output,
    );
    return false;
  }
  return writeNeutralPose(output);
}

function writeNeighborPose(
  plan: PhoneticArticulationPlan,
  index: number,
  boundary: number,
  energy: number,
  output: Float32Array,
): boolean {
  if (
    index < 0 ||
    index >= plan.segmentCount ||
    (
      plan.startSamples[index] !== boundary &&
      plan.endSamples[index] !== boundary
    ) ||
    plan.classIds[index] === VISUAL_CLASS.NEUTRAL
  ) {
    writeNeutralPose(output);
    return false;
  }
  writeSegmentPose(plan, index, energy, output);
  return true;
}

function writeSegmentPose(
  plan: PhoneticArticulationPlan,
  index: number,
  energy: number,
  output: Float32Array,
  frenchEmission = false,
): void {
  const classId = plan.classIds[index]! as VisualClass;
  const weight = plan.weights[index]!;
  writeClassPose(classId, weight, energy, output);
  // No phone detail is attached to non-French plans: their language-specific coefficients
  // and lack of articulator sidecar are preserved byte for byte.
  if (plan.phoneSymbols === undefined) return;
  const phone = (plan.visualPhoneSymbols?.[index] ?? plan.phoneSymbols[index] ?? "").normalize("NFC").replace(/[ˈˌːˑ]/gu, "");
  const vowel = FRENCH_PHONE_POSES[phone] ??
    (phone === "ɔ̃" ? FRENCH_PHONE_POSES.ɔ : phone === "œ̃" ? FRENCH_PHONE_POSES.œ : undefined);
  let target = vowel;
  // A following vowel or glide can prepare its width during the preceding seal.
  // Borrow width only; opening targets and acoustic anchors stay exact.
  if (frenchEmission && classId === VISUAL_CLASS.BILABIAL_CLOSE && index + 1 < plan.segmentCount) {
    const next = index + 1;
    const symbol = (plan.visualPhoneSymbols?.[next] ?? plan.phoneSymbols[next] ?? "").normalize("NFC").replace(/[ˈˌːˑ]/gu, "");
    const prepared = ["u", "y", "ɥ", "w", "i", "e"].includes(symbol);
    const gap = (plan.acousticStartSamples?.[next] ?? Infinity) - (plan.acousticEndSamples?.[index] ?? 0);
    if (prepared && gap >= 0 && gap <= 960 && plan.startSamples[next]! <= plan.endSamples[index]!) {
      const release = FRENCH_PHONE_POSES[symbol] ?? ARTICULATION_POSES.subarray(VISUAL_CLASS.LABIAL_GLIDE * 4, VISUAL_CLASS.LABIAL_GLIDE * 4 + 4);
      const releaseWidth = FRENCH_EMISSION_LIP_SHAPES[symbol]?.width ?? release[0]!;
      output[0] = output[0]! + .45 * (releaseWidth - ARTICULATION_POSES[classId * 4]!) * (0.78 + 0.18 * clamp01(energy)) * (0.78 + 0.22 * clamp01(weight));
      return;
    }
  }
  // French /j/ is a close front glide, not the broader shared palatal pose.
  // Keep consonant prosody and timing; do not add it to the vowel-context map.
  if (phone === "j") target = FRENCH_PHONE_POSES.i;
  // A palatal nasal is not a spread-lip glide. Its tongue contact is internal:
  // keep the neighbouring vowel's lip width without adding a tongue-tip lift.
  if (phone === "ɲ") {
    target = frenchConsonantTarget(plan, index, FRENCH_TONGUE_TIP_POSE, true);
  }
  if (classId === VISUAL_CLASS.VELAR_R && ["k", "g", "ɡ", "ŋ", ""].includes(phone)) {
    target = frenchConsonantTarget(plan, index, FRENCH_VELAR_POSE);
  }
  if (classId === VISUAL_CLASS.RHOTIC && ["r", "ʀ", "ʁ", "χ", ""].includes(phone)) {
    target = frenchConsonantTarget(plan, index,
      ARTICULATION_POSES.subarray(classId * 4, classId * 4 + 4), true);
  }
  let labiodental = 0, tongueTip = 0;
  if (classId === VISUAL_CLASS.SIBILANT_SZ) {
    const contextual = frenchConsonantTarget(plan, index, FRENCH_SIBILANT_POSE, true);
    // A rounded neighbour need not insert a spread-lip detour at /s z/.
    // Only width follows that context: the sibilant constriction keeps its
    // opening and vertical shape. Isolated and unrounded contexts stay exact.
    target = contextual[0]! < 0 ? contextual : FRENCH_SIBILANT_POSE;
  }
  if (["ʃ", "ʒ"].includes(phone)) target = FRENCH_POSTALVEOLAR_POSE;
  if (classId === VISUAL_CLASS.LABIODENTAL_FV && (!phone || ["f", "v", "ɱ"].includes(phone))) {
    target = FRENCH_LABIODENTAL_POSE;
    labiodental = 1;
  }
  if (classId === VISUAL_CLASS.DENTAL_ALVEOLAR && (!phone || ["t", "d", "n", "l", "t̪", "θ", "ð"].includes(phone))) {
    target = frenchConsonantTarget(plan, index, FRENCH_TONGUE_TIP_POSE, true);
    tongueTip = phone === "l" ? 0.65 : phone === "n" ? 0.30 : 0.40;
  }
  const lipShape = frenchEmission ? FRENCH_EMISSION_LIP_SHAPES[phone] : undefined;
  if (target === undefined && lipShape === undefined) return;
  const prosody = vowel !== undefined
    ? 0.72 + 0.28 * Math.sqrt(clamp01(energy))
    : 0.78 + 0.18 * clamp01(energy);
  const gain = Math.min(1, prosody * (0.78 + 0.22 * clamp01(weight)));
  if (target !== undefined) {
    for (let channel = 0; channel < POSE_MORPHOLOGY_CHANNEL_COUNT; channel++) {
      const neutral = ARTICULATION_POSES[channel]!;
      output[channel] = neutral + (target[channel]! - neutral) * gain;
    }
  }
  if (lipShape !== undefined) {
    // A front sibilant before a rounded vowel already borrows that vowel's
    // width. Keep the rounding through the constriction.
    if (classId !== VISUAL_CLASS.SIBILANT_SZ || output[POSE_WIDEN]! >= 0) {
      output[POSE_WIDEN] = lipShape.width * gain;
    }
    output[POSE_CORNER] = lipShape.cornerY * gain;
    output[POSE_STRETCH] = lipShape.stretchY * gain;
  }
  output[4] = labiodental * gain;
  output[5] = tongueTip * gain;
}

function writeClassPose(
  classId: VisualClass,
  weight: number,
  energy: number,
  output: Float32Array,
): void {
  const offset = classId * POSE_MORPHOLOGY_CHANNEL_COUNT;
  if (offset < 0 || offset + POSE_MORPHOLOGY_CHANNEL_COUNT > ARTICULATION_POSES.length) {
    writeNeutralPose(output);
    return;
  }
  const isVowel =
    classId === VISUAL_CLASS.OPEN_A ||
    classId === VISUAL_CLASS.WIDE_EI ||
    classId === VISUAL_CLASS.ROUND_OU ||
    classId === VISUAL_CLASS.OPEN_MID ||
    classId === VISUAL_CLASS.ROUND_FRONT ||
    classId === VISUAL_CLASS.SCHWA;
  const confidence = clamp01(weight);
  const prosody = isVowel
    ? 0.72 + 0.28 * Math.sqrt(clamp01(energy))
    : 0.78 + 0.18 * clamp01(energy);
  const gain = Math.min(1, prosody * (0.78 + 0.22 * confidence));
  for (let channel = 0; channel < POSE_MORPHOLOGY_CHANNEL_COUNT; channel += 1) {
    const neutral = ARTICULATION_POSES[channel]!;
    const target = ARTICULATION_POSES[offset + channel]!;
    output[channel] = neutral + (target - neutral) * gain;
  }
  output[4] = 0;
  output[5] = 0;
}

function writeNeutralPose(output: Float32Array): true {
  for (let channel = 0; channel < POSE_MORPHOLOGY_CHANNEL_COUNT; channel += 1) {
    output[channel] = ARTICULATION_POSES[channel]!;
  }
  output[4] = 0;
  output[5] = 0;
  return true;
}

function mixPoseInPlace(
  from: Float32Array,
  to: Float32Array,
  amount: number,
  output: Float32Array,
): void {
  const blend = clamp01(amount);
  for (let channel = 0; channel < POSE_CHANNEL_COUNT; channel += 1) {
    const start = from[channel]!;
    output[channel] = start + (to[channel]! - start) * blend;
  }
}

function segmentAtOrBefore(
  plan: PhoneticArticulationPlan,
  atSample: number,
): number {
  let low = 0;
  let high = plan.segmentCount - 1;
  let match = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (plan.startSamples[middle]! <= atSample) {
      match = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return match;
}

function measuredPeakRms(
  pcm: Float32Array,
  relevantEnd: number,
): number {
  let peak = 0;
  for (
    let start = 0;
    start < relevantEnd;
    start += QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP
  ) {
    peak = Math.max(
      peak,
      windowRms(
        pcm,
        start,
        Math.min(relevantEnd, start + QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP),
      ),
    );
  }
  return Math.max(MINIMUM_ACTIVE_RMS, Math.min(MAXIMUM_SPEECH_RMS, peak));
}

function normalizedWindowEnergy(
  pcm: Float32Array,
  center: number,
  peakRms: number,
): number {
  const halfWindow = QUEENS_FINITE_LIP_TIMELINE_SAMPLE_STEP / 2;
  const rms = windowRms(
    pcm,
    Math.max(0, center - halfWindow),
    Math.min(pcm.length, center + halfWindow),
  );
  if (rms < MINIMUM_ACTIVE_RMS) return 0;
  return clamp01((Math.sqrt(rms / peakRms) - 0.08) / 0.92);
}

function windowRms(pcm: Float32Array, start: number, end: number): number {
  if (start >= end) return 0;
  let squared = 0;
  for (let sample = start; sample < end; sample += 1) {
    const value = pcm[sample]!;
    squared += value * value;
  }
  return Math.sqrt(squared / (end - start));
}

function assertPcm(pcm: Float32Array): void {
  if (!(pcm instanceof Float32Array) || pcm.length === 0) {
    throw new TypeError("phonetic lip timeline requires non-empty Float32 PCM");
  }
  if (pcm.length > QUEENS_FINITE_LIP_TIMELINE_MAX_SOURCE_SAMPLES) {
    throw new RangeError("phonetic lip timeline PCM exceeds the finite limit");
  }
  for (let index = 0; index < pcm.length; index += 1) {
    if (!Number.isFinite(pcm[index])) {
      throw new TypeError("phonetic lip timeline PCM must be finite");
    }
  }
}

function smoothstep(value: number): number {
  const clamped = clamp01(value);
  return clamped * clamped * (3 - 2 * clamped);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
