# The `.queen` portrait format

**English** · [Français](format.fr.md)

A `.queen` portrait is a binary rendering asset. It stores images, geometry, calibration, and the data the client needs to animate the face. Voice audio and its spoken-word timing are separate inputs to the player.

## Container and validation

| Field | Contract |
| --- | --- |
| Header | Little-endian binary envelope, current version 2.0, beginning with `QUEEN\0\r\n`. |
| Index | A bounded block directory records offsets, stored and logical lengths, block types, and digests. The first block is a UTF-8 JSON manifest. |
| Payload | The manifest references geometry, images, masks, and portrait-specific calibration. Runtime images use WebP blocks. |
| Integrity | The reader checks lengths, alignment, manifest constraints, and SHA-256 before using content. The application establishes the trust of the asset source. |
| Reader limits | The portrait loader applies a 96 MiB maximum and enforces image, geometry, and decoded-size limits. |

The executable definitions are the [container reader](../packages/queen-commons/src/buddy/assets/queen-container-v2.ts) and [runtime portrait decoder](../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs). A generator-produced standalone archive can be supplied as `{ standalone: archiveBytes }` to `QueensPortraitPlayer.load` or `QueensStablePortrait.load`.

A portrait may also be supplied as distinct `.queen`, `.makeup`, and optional `.hair` files. Companion packs must match the base they are made for. Use the SDK’s public loader to apply them and use a compatible client build for archives bound to a renderer identity.

[Browser example](../examples/browser/) · [Speech](speech.md) · [Generation](generation.md)
