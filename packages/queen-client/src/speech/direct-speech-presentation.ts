import { QueensLipPresentation } from '../buddy/speech/queens-lip-presentation.js';
import type { PreparedSpeechLipSyncRuntime } from '../engine/speech/prepared-speech.js';

/** In-process ownership handshake for the same reviewed finite speech timeline.
 * No renderer Worker, archive runtime or timing conversion is involved.
 */
export class DirectSpeechPresentation implements PreparedSpeechLipSyncRuntime {
  readonly readyPromise = Promise.resolve();
  readonly #presentation: QueensLipPresentation;
  readonly #alive: () => void;
  #generation = 0;
  constructor(presentation: QueensLipPresentation, alive: () => void) {
    this.#presentation = presentation; this.#alive = alive;
  }
  stageTimeline: PreparedSpeechLipSyncRuntime['stageTimeline'] = async (timeline, options = {}) => {
    this.#alive(); options.signal?.throwIfAborted();
    const stage = { stageId: `queen-speech-${++this.#generation}`, speechGeneration: this.#generation };
    if (!this.#presentation.stageCompactTimeline(stage.stageId, stage.speechGeneration, timeline)) {
      throw new Error('Queen speech presentation is full or stale');
    }
    return stage;
  };
  activateTimeline: PreparedSpeechLipSyncRuntime['activateTimeline'] = async (stage, anchor, options = {}) => {
    this.#alive(); options.signal?.throwIfAborted();
    const result = this.#presentation.activateCompactTimeline(stage.stageId, stage.speechGeneration, anchor);
    if (result === false) throw new Error('Queen speech stage is absent or stale');
    return result;
  };
  cancelTimeline: PreparedSpeechLipSyncRuntime['cancelTimeline'] = async (stage) => {
    // Cancellation is still valid while a player is stopping or disposed.
    return this.#presentation.cancelCompactTimeline(stage.stageId, stage.speechGeneration);
  };
}
