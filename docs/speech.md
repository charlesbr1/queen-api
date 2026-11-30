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

Word and phoneme spans use a canonical 16 kHz sample clock. Input audio can be encoded at another sample rate. With `phoneTiming: 'interval'`, measured spans describe the duration of phonemes. With `phoneTiming: 'emission'`, the input specifies CTC emission positions. The application supplies matching audio, text and timing data, and starts playback after a browser user gesture.

## Compose the face

- `QueensPortraitPlayer` coordinates rendering and speech playback.
- `QueensStablePortrait` lets the application drive rendering frame by frame.
- `setHeadMotionState` combines pose, gaze, blink and expression with the speech pose. An application can supply those controls directly or use the provided presence controller.
- `packages/queen-server` provides Node audio helpers and a configurable local Python alignment service. The speech renderer also accepts timing data prepared by the application.

See the [typed client example](../packages/queen-client/examples/portrait.ts) for loading, speaking, and disposal. For the photo-to-portrait workflow, see the [generation guide](generation.md).
