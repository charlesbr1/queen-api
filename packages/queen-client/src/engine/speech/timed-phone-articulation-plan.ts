import type { QueensWordAlignment } from "@cercle/queen-commons/internal/buddy/speech/word-alignment";
import type { SpeechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import type { PhoneticArticulationPlan } from "./phonetic-articulation-plan.js";
import { VISUAL_CLASS } from "@cercle/queen-commons/internal/engine/speech/visual-pronunciation";
import type { IpaVisualPhone } from "@cercle/queen-commons/internal/engine/speech/ipa-visual-phone";
import { alignmentTextIdentity } from "./alignment-text-identity.js";

export interface TimedPhonePronunciation {
  readonly name: string;
  readonly alignmentKey: (text: string) => string;
  readonly resolvePhone: (symbol: string) => IpaVisualPhone;
}

/** Measured IPA only: no spelling rules or proportional fallback. */
export function createTimedPhoneArticulationPlan(
  transcript: string,
  endSample: SpeechSampleTime,
  alignment: QueensWordAlignment | undefined,
  pronunciation: TimedPhonePronunciation,
): PhoneticArticulationPlan {
  const key = pronunciation.alignmentKey(transcript);
  if (!key && !alignmentTextIdentity(transcript)) throw new TypeError(pronunciation.name + " speech requires a pronounceable transcript");
  if (!alignment?.length || alignment.some(word => !word.phones?.length)) {
    throw new TypeError(pronunciation.name + " speech requires complete timed IPA phones for every word");
  }
  const alignedText = alignment.map(word => word.text).join(" ");
  if (key !== pronunciation.alignmentKey(alignedText) &&
      alignmentTextIdentity(transcript) !== alignmentTextIdentity(alignedText)) {
    throw new RangeError(pronunciation.name + " phone alignment does not match the transcript");
  }
  const classes: number[] = [], starts: number[] = [], ends: number[] = [], weights: number[] = [], anchors: number[] = [];
  const approximatedPhones = new Set<string>();
  const acousticStarts: number[] = [], acousticEnds: number[] = [];
  for (const word of alignment) {
    const phones = word.phones!;
    let boundary: number = word.startSample;
    for (let index = 0; index < phones.length; index++) {
      const phone = phones[index]!, next = phones[index + 1];
      const end = next === undefined ? word.endSample : Math.round((phone.endSample + next.startSample) / 2);
      const resolved = pronunciation.resolvePhone(phone.symbol);
      const shapes = resolved.classes;
      if (resolved.approximated) approximatedPhones.add(phone.symbol);
      // Keep the audible glide, including rhotic endings. Coarticulation
      // integrates short phases without forcing each isolated mouth target.
      const affricate = shapes.length > 1 && shapes.includes(VISUAL_CLASS.BILABIAL_CLOSE);
      const parts = Math.min(shapes.length, end - boundary, affricate ? phone.endSample - phone.startSample : Infinity);
      for (let part = 0; part < parts; part++) {
        const acousticStart = affricate ? Math.round(phone.startSample + (phone.endSample - phone.startSample) * part / parts) : phone.startSample;
        const acousticEnd = affricate ? Math.round(phone.startSample + (phone.endSample - phone.startSample) * (part + 1) / parts) : phone.endSample;
        // Word padding must not shift the stop/fricative transition outside
        // the actual sound. Only the outer edges may use coarticulation space.
        const start = affricate ? (part === 0 ? boundary : acousticStart) : Math.round(boundary + (end - boundary) * part / parts);
        const stop = affricate ? (part === parts - 1 ? end : acousticEnd) : Math.round(boundary + (end - boundary) * (part + 1) / parts);
        const classId = shapes[part]!;
        classes.push(classId); starts.push(start); ends.push(stop);
        weights.push(classId === VISUAL_CLASS.BILABIAL_CLOSE ? 1 : 0.94);
        // A stop + fricative affricate needs its own closure and release.
        // Vowel glides keep the single measured centre to avoid early releases.
        acousticStarts.push(acousticStart); acousticEnds.push(acousticEnd);
        anchors.push(affricate ? Math.min(acousticEnd - 1, Math.round((acousticStart + acousticEnd) / 2)) : Math.round((acousticStart + acousticEnd) / 2));
      }
      boundary = end;
    }
  }
  return Object.freeze({
    classIds: new Uint8Array(classes), startSamples: new Uint32Array(starts), endSamples: new Uint32Array(ends),
    weights: new Float32Array(weights), acousticAnchorSamples: new Uint32Array(anchors),
    acousticStartSamples: new Uint32Array(acousticStarts), acousticEndSamples: new Uint32Array(acousticEnds),
    segmentCount: classes.length, endSample, timing: "phone-aligned", source: "aligned-ipa",
    ...(approximatedPhones.size ? { approximatedPhones: Object.freeze([...approximatedPhones]) } : {}),
  });
}
