import { createHash } from "node:crypto";
import { constants, gzipSync } from "node:zlib";
import { HAIR_MASK_PIXELS, HAIR_MASK_WIDTH, QUEEN_CONTAINER_V2_ALIGNMENT, QUEEN_CONTAINER_V2_ENTRY_BYTES, QUEEN_CONTAINER_V2_HEADER_BYTES, QUEEN_CONTAINER_V2_MAGIC, QUEEN_CONTAINER_V2_VERSION_MAJOR, QUEEN_CONTAINER_V2_VERSION_MINOR, QUEEN_V2_CHUNK_CODEC, QUEEN_V2_CHUNK_KIND } from "./container-v2.mjs";

function predictHairMask({kind, logicalBytes: pixels}) {
  const channels = pixels.length / HAIR_MASK_PIXELS;
  if (kind !== QUEEN_V2_CHUNK_KIND.binary || (channels !== 1 && channels !== 2)) {
    throw new RangeError("Invalid predictive hair mask");
  }
  const planes = new Uint8Array(pixels.length);
  for (let channel = 0; channel < channels; channel += 1) {
    const plane = channel * HAIR_MASK_PIXELS;
    for (let i = 0; i < HAIR_MASK_PIXELS; i += 1) {
      const pixel = i * channels + channel;
      const above = i >= HAIR_MASK_WIDTH ? pixels[pixel - HAIR_MASK_WIDTH * channels] : 0;
      planes[plane + i] = pixels[pixel] - above;
    }
  }
  return planes;
}

function storeChunk(chunk) {
  const {raw, gzip, gzipHairMask} = QUEEN_V2_CHUNK_CODEC;
  if (chunk.codec === raw) return chunk.logicalBytes;
  if (chunk.codec !== gzip && chunk.codec !== gzipHairMask) throw new RangeError("Unsupported codec");
  const input = chunk.codec === gzipHairMask ? predictHairMask(chunk) : chunk.logicalBytes;
  let stored = gzipSync(input, {level: 9});
  if (chunk.optimizeGzip) {
    for (const memLevel of [7, 8, 9]) {
      for (const strategy of [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED]) {
        if (memLevel === 8 && strategy === constants.Z_DEFAULT_STRATEGY) continue;
        const candidate = gzipSync(input, {level: 9, memLevel, strategy});
        if (candidate.length < stored.length) stored = candidate;
      }
    }
  }
  return stored;
}
function encodeContainer(chunks) {
  if (chunks.length < 1 || chunks.length > 4096) throw new RangeError("invalid chunk count");
  const dataOffset = alignUp(
    QUEEN_CONTAINER_V2_HEADER_BYTES + chunks.length * QUEEN_CONTAINER_V2_ENTRY_BYTES,
    QUEEN_CONTAINER_V2_ALIGNMENT
  );
  let cursor = dataOffset;
  const stored = chunks.map((chunk, id) => {
    cursor = alignUp(cursor, chunk.alignment);
    const offset = cursor;
    const storedBytes = storeChunk(chunk);
    cursor += storedBytes.byteLength;
    return Object.freeze({
      ...chunk,
      id,
      flags: 0,
      storedBytes,
      logicalSha256: sha256(chunk.logicalBytes),
      offset
    });
  });
  const bytes = new Uint8Array(cursor);
  const view = new DataView(bytes.buffer);
  bytes.set(QUEEN_CONTAINER_V2_MAGIC, 0);
  view.setUint16(8, QUEEN_CONTAINER_V2_VERSION_MAJOR, true);
  view.setUint16(10, QUEEN_CONTAINER_V2_VERSION_MINOR, true);
  view.setUint32(12, QUEEN_CONTAINER_V2_HEADER_BYTES, true);
  view.setUint32(16, 0, true);
  view.setUint32(20, QUEEN_CONTAINER_V2_ENTRY_BYTES, true);
  view.setUint32(24, chunks.length, true);
  view.setUint32(28, 0, true);
  setUint64(view, 32, QUEEN_CONTAINER_V2_HEADER_BYTES);
  setUint64(view, 40, dataOffset);
  setUint64(view, 48, bytes.byteLength);
  setUint64(
    view,
    56,
    chunks.reduce((sum, chunk) => sum + chunk.logicalBytes.byteLength, 0)
  );
  stored.forEach((chunk) => {
    const entry = QUEEN_CONTAINER_V2_HEADER_BYTES + chunk.id * QUEEN_CONTAINER_V2_ENTRY_BYTES;
    view.setUint32(entry, chunk.id, true);
    view.setUint16(entry + 4, chunk.kind, true);
    view.setUint16(entry + 6, chunk.codec, true);
    view.setUint32(entry + 8, chunk.flags, true);
    view.setUint32(entry + 12, chunk.alignment, true);
    view.setUint32(entry + 16, 0, true);
    view.setUint32(entry + 20, 0, true);
    setUint64(view, entry + 24, chunk.offset);
    setUint64(view, entry + 32, chunk.storedBytes.byteLength);
    setUint64(view, entry + 40, chunk.logicalBytes.byteLength);
    bytes.set(chunk.logicalSha256, entry + 48);
    bytes.set(chunk.storedBytes, chunk.offset);
  });
  const directory = Uint8Array.from(bytes.subarray(0, dataOffset));
  directory.fill(0, 64, 96);
  bytes.set(sha256(directory), 64);
  return bytes;
}
function setUint64(view, offset, value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("unsafe uint64");
  view.setBigUint64(offset, BigInt(value), true);
}
function alignUp(value, alignment) {
  return Math.ceil(value / alignment) * alignment;
}
function sha256(bytes) {
  return Uint8Array.from(createHash("sha256").update(bytes).digest());
}
export {
  encodeContainer
};
