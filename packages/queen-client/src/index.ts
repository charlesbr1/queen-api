export { QueensStablePortrait, type QueensPortraitAppearance, type QueensPortraitAppearanceOptions, type QueensPortraitHairSource, type QueensPortraitStyleSource, type QueensPortraitStyleSelection, type QueensEmbeddedPortraitStyleSelection, type QueensPortraitMakeupLook, type QueensPortraitStyleInfo, type QueensPreparedPortrait, type QueensPortraitParts, type QueensStandalonePortrait, type QueensPortraitSource, type QueensStablePortraitControls, type QueensStablePortraitOptions, type QueensStablePortraitDiagnostics } from './head/queens-stable-portrait.js';
export { QueensPortraitPlayer, type QueensPortraitPlayerOptions } from './portrait-player.js';
export { prepareQueensPortraitParts } from './head/queens-stable-portrait.js';
export type { QueensDiademJewel } from './head/queens-stable-portrait.js';
export { prepareDiademJewel } from './appearance/diadem-jewel.mjs';
export type { QueensFrontHairFrame, QueensFrontHairLayer, QueensNeckSkinContact, QueensPortraitComposition, QueensPortraitCompositionFrame, QueensPortraitCompositionFactory } from './portrait-composition.js';
export { QueensNeckBody, QueensBodyFoundation, type QueensBodyLoadOptions, type QueensNeckBodyOptions, type QueensNeckBodyBinding, type QueensNeckBodyPose } from './body/neck-body.js';
export { QueensPortraitHost, type QueensPortraitLease, type QueensPortraitAcquireOptions } from './portrait-host.js';
export { createQueensWebGPUStage, type QueensWebGPUStage, type QueensWebGPUStageOptions } from './head/webgpu/stage.js';
export { QUEENS_AUDIO_PAN_RAMP_SECONDS } from './audio/audio-pan.js';
export { QueensMediaAudioOutput, type QueensMediaAudioOutputOptions } from './audio/media-audio-output.js';
export { QUEENS_REST_SPEECH_POSE, blendQueensMouthTowardNeutral, copyQueensSpeechPose, createQueensSpeechPose, type QueensSpeechPose } from './buddy/speech/speech-pose.js';
export { QueensSpeechContinuity } from './buddy/speech/speech-continuity.js';
export { QueenLiveSpeechBreathing, QueenSpeechBreathing, type QueenBreathGap, type QueenBreathSample, type QueenBreathWord } from './buddy/speech/speech-breathing.js';
export { createPresenceController, type PresenceController, type PresenceControllerOptions } from './buddy/motion/presence-controller.js';
export {
  ProgressiveSpeechUnderrunError, ProgressiveSpeechBoundaryError,
  ProgressiveSpeechSourceCloseTimeoutError, PreparedSpeechAudioClockInterruptedError,
  type PreparedSpeech, type PreparedSpeechAudioInput, type PrepareSpeechOptions,
  type PreparedSpeechPlayback, type PreparedSpeechPlaybackResult, type PreparedSpeechLipSyncResult,
  type PlayPreparedSpeechOptions, type PreparedSpeechLipTimelineMetadata,
  type ProgressiveSpeechSegment, type ProgressiveSpeechSource, type PlayProgressiveSpeechOptions,
  type ProgressiveSpeechPlayback, type ProgressiveSpeechPlaybackResult,
} from './engine/speech/prepared-speech.js';
export type { QueensSpeechLanguage, QueensWordAlignment, QueensAlignedWord, QueensAlignedPhone } from '@cercle/queen-commons';
