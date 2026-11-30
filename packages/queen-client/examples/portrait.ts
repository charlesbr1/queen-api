import { QueensPortraitPlayer, createPresenceController, type PreparedSpeechAudioInput, type QueensPortraitSource } from '@cercle/queen-client';
import { decodeQueensSpeechContract } from '@cercle/queen-commons/speech';

/** The host owns its canvas, URL authorization and visibility policy. */
export async function mountQueen(canvas: HTMLCanvasElement, source: QueensPortraitSource, signal?: AbortSignal) {
  const player = await QueensPortraitPlayer.load(canvas, source, {
    ...(signal === undefined ? {} : { signal }), framesPerSecond: 30,
    onFault: error => console.error('Reload the portrait after disposal:', error),
  });
  const attitude = new Float64Array(19), motion = new Float64Array(19);
  attitude[6] = .2; // brows
  attitude[8] = .1; // mouth width
  attitude[9] = .15; // gentle smile, retained during speech
  const presence = createPresenceController({ element: canvas, onMotion(offset) {
    for (let i = 0; i < motion.length; i++) motion[i] = attitude[i]! + offset[i]!;
    if (player.playerState !== 'faulted') player.setHeadMotionState(motion);
  } });
  player.setHeadMotionState(attitude);
  return {
    player,
    async speak(audio: PreparedSpeechAudioInput, wireContract: unknown, signal?: AbortSignal) {
      const contract = decodeQueensSpeechContract(wireContract);
      const options = signal === undefined ? {} : { signal };
      const prepared = await player.prepareSpeech(audio, { ...contract, ...options });
      const playback = await player.playSpeech(prepared, options);
      return playback.finished;
    },
    async dispose() { presence.destroy(); await player.dispose(); },
  };
}
