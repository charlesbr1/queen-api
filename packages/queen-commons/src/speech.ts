import type { QueensWordAlignment } from "./buddy/speech/word-alignment.js";
import type { QueensSpeechLanguage } from "./engine/speech/speech-language.js";

export interface QueensSpeechContract {
  readonly transcript: string;
  readonly language: QueensSpeechLanguage;
  readonly wordAlignment: QueensWordAlignment;
}
export * from "./engine/speech/speech-language.js";
export * from "./buddy/speech/word-alignment.js";
export * from "./buddy/speech/speech-sample-time.js";
export * from "./word-alignment-wire.js";
export { hasPronounceableSpeechText, normalizeSpeechTextInput } from "./speech-text-contract.js";
export { segmentPronounceableTtsText } from "./tts-text-segmentation.js";
