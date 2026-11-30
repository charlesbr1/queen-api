# Queen API

**English** · [Français](README.fr.md)

Queen API is a local avatar generation toolkit and TypeScript browser SDK. The generator builds a renderable `.queen` portrait from a reference photo, subject to its generation models and quality checks. The browser SDK animates the portrait’s face and aligns lip articulation with a supplied voice recording. Pose, gaze, blinking, and expression can also be controlled by the application.

[Generation guide](docs/generation.md) · [HTTP API](docs/http-api.md) · [Format](docs/format.md) · [Client API](docs/client-api.md) · [Speech and animation](docs/speech.md) · [Browser example](examples/browser/)

## Vesper

| Reference portrait | Queen SDK render |
| --- | --- |
| <img src="docs/media/vesper-reference.png" alt="Vesper reference portrait, facing the camera" width="360"> | <img src="docs/media/vesper-speaking.gif" alt="Vesper’s face animated by Queen with synchronized lip motion, a blink, and a head turn" width="360"> |

The still is the frontal reference selected to build Vesper’s avatar. The silent GIF was rendered locally with the Queen browser SDK. Its lip motion is driven by a recorded voice and its timing data. The head pose and blink are application controls.

## How Queen works

![Queen API architecture. A photo enters the local generator, which prepares measured views and expressions and writes a validated Queen archive. The browser renderer combines the archive with a voice-driven mouth timeline and application pose controls.](docs/media/architecture.en.svg)

| Component | Responsibility |
| --- | --- |
| Photo generator | Prepare the reference, acquire and measure views and expressions, calibrate materials and geometry, then encode and validate the avatar archive. |
| Local HTTP API | Queue photo-to-avatar jobs, report status, cancel work, and let the client retrieve a validated result with a byte length and SHA-256 digest. |
| Browser SDK | Render a `.queen` portrait with WebGL2, control face motion, and present lip and jaw movement on the voice playback clock. |

Generation and playback run in separate environments. The native photo pipeline uses a configured macOS toolchain and external model files. Playback uses a browser with WebGL2, `createImageBitmap`, and `OffscreenCanvas` support. The generator can preserve intermediate checkpoints and resume a job with matching inputs. A validated archive is ready to load, and its appearance and articulation can then be reviewed in the renderer. [Pipeline details](docs/generation.md)

## Quick start

Use Node.js 26.8.1 and npm. The demo runs on loopback and accepts an avatar you supply.

```sh
git clone https://github.com/charlesbr1/queen-api.git
cd queen-api
npm ci
npm run build
npm run demo
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/) and select a local `.queen` archive. The demo supports standalone portraits and separately supplied makeup and hair parts. The portrait controls let you inspect head pose before integrating the renderer into an application. [Browser example](examples/browser/)

## Generate an avatar

Prepare a local manifest and install the tools and weights required by its recipe. Supply an authorized PNG, JPEG, or WebP portrait and choose an output directory under the manifest’s configured write root.

```sh
npm run generate -- --manifest /path/to/manifest.local.json \
  --photo /absolute/path/to/portrait.jpg --subject portrait \
  --output-dir /path/to/write-root/portrait
```

The HTTP entry point uses the same pipeline. It accepts an absolute photo path on the machine where the API runs. The [generation guide](docs/generation.md) covers tool provisioning and preflight. The [HTTP contract](docs/http-api.md) covers job creation, authorization, polling, and download.

## Animate a voice

The SDK prepares articulation from audio, its transcript, and optional word or phoneme alignment. Time-aligned phonemes produce speech poses along the playback clock. The renderer combines the poses with the mouth materials and the application’s face controls. A French fallback can prepare timing without an external measured alignment. Measured phoneme intervals use the canonical 16 kHz sample clock. [Speech contract and example](docs/speech.md)

## Source and checks

- [`packages/queen-client`](packages/queen-client/) contains the renderer and player.
- [`packages/queen-commons`](packages/queen-commons/) contains shared archive and speech contracts.
- [`tools/queen-generator`](tools/queen-generator/) contains the generator and local API.
- Run `npm test` to build the packages and run the portable suites.

GitHub’s language summary focuses on SDK integration and the shared contracts. The facial rendering backends use JavaScript, and the generation pipeline uses JavaScript and Python.

## License

Queen API source code is distributed under the [MIT License](LICENSE). External models and tools retain their own terms. The [Vesper media](docs/media/README.md) illustrate the presentation. Generated `.queen` archives stay in the local workflow.
