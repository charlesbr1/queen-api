# Generate an avatar from a photo

[Français](generation.fr.md) · [Project overview](../README.md)

Queen API builds a browser-readable, standalone `.queen` portrait from an original image and measured observations of the same subject. The input photo establishes identity and framing. A compatible native toolchain supplies the additional views and expressions, or the generator can requalify previously captured observations and their receipts. Read the file format and browser API documentation before distributing an output.

## What the pipeline does

| Stage | Work |
| --- | --- |
| Prepare | Decode the input, normalize framing and color, segment the subject, and measure facial landmarks. Tie the preparation to the input bytes with SHA-256. |
| Acquire | Produce or accept native photographs that cover head angles and expressions for the selected recipe. The manifest specifies the provider and the resource limits. |
| Qualify | Check the observed angles, eyelid and mouth state, and provenance. Failed observations can trigger a bounded retry. The pipeline stops if the requested coverage cannot be established. |
| Build | Fit the geometry and calibrate the face, lips, oral materials, and hair. Prepare the texture and motion data required by the browser renderer. A body foundation is an explicit extra input. |
| Package | Encode photographs and masks, verify the recipe's watermark requirement, write the flat `.queen` container, and decode it with the reader's format validator. The result records the artifact hash and the pipeline stages. |

The output initially has diagnostic status. Review its appearance with the target browser client before treating it as a finished avatar.

## Native runtime

The bundled recipe expects macOS with Apple Vision and a compatible Apple Silicon MLX/Metal image backend. Node 26.8.1 or a later 26.x release runs the CLI and HTTP queue. The browser reader can open an existing compatible artifact independently of the native toolchain.

The manifest also references Python environments for image processing and measurement, a face landmarker and segmentation models, the configured image-generation backend and weights, `cwebp`, and the TrustMark watermark environment. The exact set is recipe-dependent. The [watermark requirements](../tools/queen-generator/python/requirements-watermark.txt) and [eyelid measurement requirements](../tools/queen-generator/python/requirements-eyelids.txt) cover two of the Python environments. Install and verify the other executables and models separately.

The repository distributes code and synthetic verification fixtures. Provision external models, binaries, and provider access according to their individual terms. Keep source photos, model weights, local configuration, tokens, and generated `.queen` archives outside Git history.

The example recipe pins `AbstractFramework/flux.2-klein-4b-4bit` and its revision. The manifest declares executable paths in `runtime.executables`, source and dependency paths in `runtime.sources` and `runtime.dependencies`, and expected weight sizes and fingerprints in `runtime.weights`. It also records the command, environment, acquisition policy, and sandbox profile. Relative paths are resolved from the manifest file.

## Configure and run

1. Install the native executables and model files required by the selected recipe. The sources for the [Vision landmark helper](../tools/queen-generator/scripts/detect_face_landmarks.swift) and [person mask helper](../tools/queen-generator/scripts/generate_person_mask.swift) can be built with `swiftc` on macOS.
2. Copy the [example manifest](../tools/queen-generator/config/manifest.example.json) to `tools/queen-generator/config/manifest.local.json`. Keep it next to the example so relative paths resolve correctly.
3. Set `runtime.writeRoot` to an existing private workspace. Update the executable paths, source files, sandbox settings, and environment entries for your installation. Match model sizes and SHA-256 values to the documented recipe and verify those files before use. The template resources and landmarks are resolved from the manifest directory.
4. Select one PNG, JPEG, or WebP photo with one visible face. The input limit is 20 MiB and 40 megapixels. Use an output directory under `runtime.writeRoot`. The subject identifier can contain up to 64 lowercase letters, digits, and hyphens, starting with a letter or digit.

Run the preflight from the repository root. It checks the selected recipe, tooling, paths, and supplied evidence without acquiring new images or captions. A `ready` result confirms preflight completed. A blocked result exits with status 2. Pose and material qualification happen during generation.

```sh
npm run generate -- \
  --manifest tools/queen-generator/config/manifest.local.json \
  --photo /absolute/path/to/portrait.jpg \
  --subject portrait \
  --output-dir /absolute/path/to/work/jobs/portrait \
  --check
```

When the configured host, input, and destination are ready, repeat the command without `--check`. The generator writes progress to stderr and its result JSON to stdout. Use the result's output path to load the compiled archive in the browser client.

The `--resume` option revalidates a previous job. The CLI can also accept an authenticated native job and separately authenticated observation and oral material caches. The `--cached-only` mode requires complete evidence for the selected recipe and refuses fresh photo or caption acquisition. Use `--body-foundation` to supply an optional body recipe.

The [batch launcher](../tools/queen-generator/scripts/generate-production.mjs) accepts `--manifest`, `--batch`, and `--output-root`. Its input JSON has a `portraits` array with `subject`, `photo`, `photoSha256`, and `photoBytes` for each item. The launcher records progress, resumes existing work, and can wait for a review receipt after the first portrait before starting the rest.

## Local HTTP jobs

The same full portrait pipeline is available through `npm run serve`. The HTTP service binds to `127.0.0.1`. Create a private token file readable only by its owner, with 32 to 256 non-whitespace ASCII characters.

```sh
npm run serve -- \
  --manifest tools/queen-generator/config/manifest.local.json \
  --token-file /absolute/path/to/private-token \
  --port 8787
```

Authenticated requests use `Authorization: Bearer TOKEN`. `POST /jobs` accepts JSON with the absolute path to a photo **on the API host**. Poll `GET /jobs/ID` for progress and download `GET /jobs/ID/queen` after validation. The queue processes jobs sequentially and keeps their public status in memory for the server session. For browser use, set `--allowed-origin` to the exact origin. [HTTP API reference](http-api.md)

## Verification

```sh
npm run generate -- --help
npm run serve -- --help
npm run test:generator
python3 -B tools/queen-generator/python/tests/test_expression_measurements.py
```

The generator tests use synthetic inputs and exercise the job queue, authorization, progression, cancellation, and archive integrity, along with offline pipeline and compiler checks. Run them after `npm ci` with `python3` on your path. The HTTP tests open temporary loopback ports. Native image generation and visual acceptance require verification with the external runtime and an input you are authorized to use.
