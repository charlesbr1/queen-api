# Browser client API

**English** · [Français](client-api.fr.md)

The browser package exports `QueensPortraitPlayer` for timed playback and `QueensStablePortrait` for manual rendering. A host can use `QueensPortraitHost` to retain a canvas and share one player between successive views. The caller controls asset access and the lifecycle of its canvas.

## Load a portrait

```ts
import { QueensPortraitPlayer } from '@cercle/queen-client';

const player = await QueensPortraitPlayer.load(canvas, { standalone: archiveBytes }, {
  framesPerSecond: 30,
  onFault(error) { console.error(error); },
});
player.resize(720, 720);

// Call when the view is destroyed.
await player.dispose();
```

`archiveBytes` can be supplied by an application file picker or by a trusted API response. Use `{ queen, makeup, hair }` for separately supplied parts. The `hair` field is optional when the base portrait supports its own appearance. The loader validates compatible parts and applicable limits. WebGL2, `createImageBitmap`, and `OffscreenCanvas` are required by the portrait renderer. [Archive format](format.md)

## Operate the view

| Need | Public API |
| --- | --- |
| Run the renderer and schedule speech | `QueensPortraitPlayer.load`, `prepareSpeech`, `playSpeech` |
| Render under your application’s own clock | `QueensStablePortrait.load`, `setSpeechPose`, `render` |
| Keep one player between consecutive views | `QueensPortraitHost.acquire` and `lease.release()` |
| Resize or pause a live view | `resize`, `setRenderingActive`, `renderNow` |
| Compose pose, gaze, and expression | `setHeadMotionState` and `createPresenceController` |
| Change or warm up a portrait | `replacePortrait` and `preloadPortrait` |

The controller and host lease have their own lifetimes. Release a lease when its view ends, dispose any presence controller, and await `dispose()` when the final owner is done. The player reports faults through `onFault`. A renderer that lost its graphics context can be disposed before loading the portrait on a usable canvas.

[Typed browser integration](../packages/queen-client/examples/portrait.ts) · [Speech synchronization](speech.md) · [HTTP API](http-api.md)
