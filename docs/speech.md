# Speech and face animation

**English** · [Français](speech.fr.md)

The SDK prepares facial articulation from the supplied audio, transcript, and optional alignments. It maps timed phonemes to speech poses, smooths transitions between neighboring sounds, and presents the poses on the audio playback clock. Speech can change lip opening and width, rounding, jaw opening, and supported contacts. The materials and observed poses inside the portrait determine what is visible.

## Prepare and play a voice

```ts
import { QueensPortraitPlayer } from '@cercle/queen-client';
import { decodeQueensSpeechContract } from '@cercle/queen-commons/speech';

const player = await QueensPortraitPlayer.load(canvas, { standalone: archiveBytes });
const contract = decodeQueensSpeechContract(speechContractJson);
const prepared = await player.prepareSpeech(audioFile, contract);
const playback = await player.playSpeech(prepared);
await playback.finished;
await player.dispose();
```

`archiveBytes` is an existing avatar supplied by the application. `audioFile` can be a `Blob`, an `ArrayBuffer`, a byte view, or an `AudioBuffer`. `prepareSpeech` uses the supplied transcript. The French fallback estimates timing without measured phoneme alignment. English, German, Italian, Brazilian Portuguese, and Latin American Spanish use supplied phoneme alignment. A matching measured alignment is especially useful for close-up playback.

For measured synchronization, have your application supply the audio, its transcript, and matching word and phoneme timings from an external alignment or speech synthesis tool. Pass the timing as `wordAlignment` to `prepareSpeech`, or use the shared speech contract as shown above. Timing uses a canonical 16 kHz sample clock even when the input audio uses another sample rate. Use `phoneTiming: 'interval'` for measured phoneme spans and `phoneTiming: 'emission'` for CTC emission positions. Start playback after a browser user gesture.

## Compose the face

- `QueensPortraitPlayer` coordinates rendering and speech playback.
- `QueensStablePortrait` lets the application drive rendering frame by frame.
- `setHeadMotionState` combines pose, gaze, blink and expression with the speech pose. An application can supply those controls directly or use the provided presence controller.

See the [typed client example](../packages/queen-client/examples/portrait.ts) for loading, speaking, and disposal. For the photo-to-portrait workflow, see the [generation guide](generation.md).
