var QUEEN_CONTAINER_V2_MAGIC = Uint8Array.of(
  81,
  85,
  69,
  69,
  78,
  0,
  13,
  10
);
var QUEEN_CONTAINER_V2_VERSION_MAJOR = 2;
var QUEEN_CONTAINER_V2_VERSION_MINOR = 0;
var QUEEN_CONTAINER_V2_HEADER_BYTES = 128;
var QUEEN_CONTAINER_V2_ENTRY_BYTES = 80;
var QUEEN_CONTAINER_V2_ALIGNMENT = 16;
var QUEEN_V2_CHUNK_KIND = Object.freeze({
  manifest: 0,
  webp: 7,
  binary: 5,
  visualMotion: 6
});
var QUEEN_V2_CHUNK_CODEC = Object.freeze({
  raw: 0,
  gzip: 1,
  gzipHairMask: 2
});
const HAIR_MASK_WIDTH = 768;
const HAIR_MASK_PIXELS = HAIR_MASK_WIDTH ** 2;
var QueenContainerV2Error = class extends Error {
  code;
  offset;
  constructor(code, offset, message) {
    super(`Queen container v2 at byte ${offset}: ${message}`);
    this.name = "QueenContainerV2Error";
    this.code = code;
    this.offset = offset;
  }
};
var HEADER = Object.freeze({
  major: 8,
  minor: 10,
  bytes: 12,
  flags: 16,
  entryBytes: 20,
  chunkCount: 24,
  manifestId: 28,
  tocOffset: 32,
  dataOffset: 40,
  fileBytes: 48,
  totalLogicalBytes: 56,
  directoryHash: 64,
  reserved: 96
});
var ENTRY = Object.freeze({
  id: 0,
  kind: 4,
  codec: 6,
  flags: 8,
  alignment: 12,
  semanticTag: 16,
  reserved: 20,
  dataOffset: 24,
  storedBytes: 32,
  logicalBytes: 40,
  logicalHash: 48
});
var HASH_BYTES = 32;
var MAX_SAFE_UINT64 = BigInt(Number.MAX_SAFE_INTEGER);
var VALID_KINDS = new Set(Object.values(QUEEN_V2_CHUNK_KIND));
var VALID_CODECS = new Set(Object.values(QUEEN_V2_CHUNK_CODEC));
var QUEEN_CONTAINER_V2_LIMITS = Object.freeze({
  maxFileBytes: 128 * 1024 * 1024,
  maxChunks: 4096,
  maxStoredChunkBytes: 128 * 1024 * 1024,
  maxLogicalChunkBytes: 128 * 1024 * 1024,
  maxTotalLogicalBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 128,
  // A 128² int16 flow is always exactly 128 KiB logical, so even an almost
  // zero field can safely use its natural gzip ratio without a large decode.
  maxPoseFlowCompressionRatio: 1024
});
function allowedCompressionRatio(kind, logicalBytes) {
  return kind === QUEEN_V2_CHUNK_KIND.binary && logicalBytes === 128 * 128 * 2 * 2 * 2 ? QUEEN_CONTAINER_V2_LIMITS.maxPoseFlowCompressionRatio : QUEEN_CONTAINER_V2_LIMITS.maxCompressionRatio;
}
function compressionRatio(codec, kind, length, offset) {
  if (codec !== QUEEN_V2_CHUNK_CODEC.gzipHairMask) return allowedCompressionRatio(kind, length);
  if (kind !== QUEEN_V2_CHUNK_KIND.binary || (length !== HAIR_MASK_PIXELS && length !== 2 * HAIR_MASK_PIXELS)) {
    fail("INVALID_CHUNK", offset, "invalid predictive hair mask");
  }
  // Only a fixed one- or two-channel chart can use the higher limit.
  return 1024;
}
function parseQueenContainerV2(source) {
  const bytes = byteView(source);
  if (bytes.byteLength < QUEEN_CONTAINER_V2_HEADER_BYTES) {
    fail("INVALID_HEADER", bytes.byteLength, "source is shorter than the fixed header");
  }
  if (bytes.byteLength > QUEEN_CONTAINER_V2_LIMITS.maxFileBytes) {
    fail("RESOURCE_LIMIT", 0, "archive exceeds the configured file limit");
  }
  if (!equalBytes(bytes.subarray(0, 8), QUEEN_CONTAINER_V2_MAGIC)) {
    fail("INVALID_MAGIC", 0, "magic is not QUEEN\\0\\r\\n");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = view.getUint16(HEADER.major, true);
  const minor = view.getUint16(HEADER.minor, true);
  if (major !== QUEEN_CONTAINER_V2_VERSION_MAJOR || minor !== QUEEN_CONTAINER_V2_VERSION_MINOR) {
    fail("UNSUPPORTED_VERSION", HEADER.major, `received ${major}.${minor}`);
  }
  if (view.getUint32(HEADER.bytes, true) !== QUEEN_CONTAINER_V2_HEADER_BYTES || view.getUint32(HEADER.flags, true) !== 0 || view.getUint32(HEADER.entryBytes, true) !== QUEEN_CONTAINER_V2_ENTRY_BYTES) {
    fail("INVALID_HEADER", HEADER.bytes, "non-canonical fixed header fields");
  }
  requireZero(bytes, HEADER.reserved, QUEEN_CONTAINER_V2_HEADER_BYTES, "reserved header");
  const chunkCount = view.getUint32(HEADER.chunkCount, true);
  if (chunkCount < 1 || chunkCount > QUEEN_CONTAINER_V2_LIMITS.maxChunks || view.getUint32(HEADER.manifestId, true) !== 0) {
    fail("INVALID_DIRECTORY", HEADER.chunkCount, "invalid chunk count or manifest id");
  }
  const tocOffset = uint64(view, HEADER.tocOffset, "TOC offset");
  const dataOffset = uint64(view, HEADER.dataOffset, "data offset");
  const fileBytes = uint64(view, HEADER.fileBytes, "file length");
  const totalLogicalByteLength = uint64(
    view,
    HEADER.totalLogicalBytes,
    "total logical length"
  );
  const tocBytes = checkedMultiply(
    chunkCount,
    QUEEN_CONTAINER_V2_ENTRY_BYTES,
    HEADER.chunkCount
  );
  const tocEnd = checkedAdd(tocOffset, tocBytes, HEADER.tocOffset);
  if (fileBytes !== bytes.byteLength || tocOffset !== QUEEN_CONTAINER_V2_HEADER_BYTES || dataOffset !== alignUp(tocEnd, QUEEN_CONTAINER_V2_ALIGNMENT) || dataOffset > fileBytes) {
    fail("INVALID_DIRECTORY", HEADER.tocOffset, "non-canonical directory ranges");
  }
  if (totalLogicalByteLength > QUEEN_CONTAINER_V2_LIMITS.maxTotalLogicalBytes) {
    fail("RESOURCE_LIMIT", HEADER.totalLogicalBytes, "logical archive size exceeds limit");
  }
  const chunks = [];
  let previousEnd = dataOffset;
  let computedLogicalBytes = 0;
  for (let index = 0; index < chunkCount; index += 1) {
    const entryOffset = tocOffset + index * QUEEN_CONTAINER_V2_ENTRY_BYTES;
    const id = view.getUint32(entryOffset + ENTRY.id, true);
    const kind = view.getUint16(entryOffset + ENTRY.kind, true);
    const codec = view.getUint16(entryOffset + ENTRY.codec, true);
    const flags = view.getUint32(entryOffset + ENTRY.flags, true);
    const alignment = view.getUint32(entryOffset + ENTRY.alignment, true);
    const semanticTag = view.getUint32(entryOffset + ENTRY.semanticTag, true);
    const reserved = view.getUint32(entryOffset + ENTRY.reserved, true);
    if (id !== index || !VALID_KINDS.has(kind) || !VALID_CODECS.has(codec) || flags !== 0 || semanticTag !== 0 || reserved !== 0 || !isAlignment(alignment)) {
      fail("INVALID_CHUNK", entryOffset, `invalid descriptor for chunk ${index}`);
    }
    const offset = uint64(view, entryOffset + ENTRY.dataOffset, "chunk offset");
    const storedByteLength = uint64(
      view,
      entryOffset + ENTRY.storedBytes,
      "stored chunk length"
    );
    const logicalByteLength = uint64(
      view,
      entryOffset + ENTRY.logicalBytes,
      "logical chunk length"
    );
    if (storedByteLength < 1 || logicalByteLength < 1 || storedByteLength > QUEEN_CONTAINER_V2_LIMITS.maxStoredChunkBytes || logicalByteLength > QUEEN_CONTAINER_V2_LIMITS.maxLogicalChunkBytes) {
      fail("RESOURCE_LIMIT", entryOffset + ENTRY.storedBytes, "chunk length exceeds limits");
    }
    if (codec === QUEEN_V2_CHUNK_CODEC.raw && storedByteLength !== logicalByteLength) {
      fail("INVALID_CHUNK", entryOffset + ENTRY.storedBytes, "raw chunk sizes differ");
    }
    if (codec !== QUEEN_V2_CHUNK_CODEC.raw && logicalByteLength > storedByteLength * compressionRatio(codec, kind, logicalByteLength, entryOffset)) {
      fail("RESOURCE_LIMIT", entryOffset + ENTRY.logicalBytes, "compression ratio exceeds limit");
    }
    const end = checkedAdd(offset, storedByteLength, entryOffset + ENTRY.dataOffset);
    const canonicalOffset = alignUp(previousEnd, alignment);
    if (offset < dataOffset || offset % alignment !== 0 || offset !== canonicalOffset || end > fileBytes) {
      fail("INVALID_CHUNK", entryOffset + ENTRY.dataOffset, "payload range is invalid");
    }
    requireZero(bytes, previousEnd, offset, `chunk ${index} alignment padding`);
    computedLogicalBytes = checkedAdd(
      computedLogicalBytes,
      logicalByteLength,
      entryOffset + ENTRY.logicalBytes
    );
    if (computedLogicalBytes > QUEEN_CONTAINER_V2_LIMITS.maxTotalLogicalBytes) {
      fail("RESOURCE_LIMIT", entryOffset + ENTRY.logicalBytes, "logical archive total exceeds limit");
    }
    chunks.push(Object.freeze({
      id,
      kind,
      codec,
      flags,
      alignment,
      offset,
      storedByteLength,
      logicalByteLength,
      logicalSha256: bytes.subarray(
        entryOffset + ENTRY.logicalHash,
        entryOffset + ENTRY.logicalHash + HASH_BYTES
      ),
      storedBytes: bytes.subarray(offset, end)
    }));
    previousEnd = end;
  }
  if (previousEnd !== fileBytes) {
    fail("INVALID_DIRECTORY", HEADER.fileBytes, "archive has trailing unclaimed bytes");
  }
  if (computedLogicalBytes !== totalLogicalByteLength) {
    fail("INVALID_DIRECTORY", HEADER.totalLogicalBytes, "logical byte total does not match TOC");
  }
  if (chunks[0]?.kind !== QUEEN_V2_CHUNK_KIND.manifest) {
    fail("INVALID_DIRECTORY", tocOffset, "chunk zero is not the manifest");
  }
  return Object.freeze({
    version: Object.freeze({ major: 2, minor: 0 }),
    source: bytes,
    byteLength: bytes.byteLength,
    dataOffset,
    totalLogicalByteLength,
    expectedDirectorySha256: bytes.subarray(
      HEADER.directoryHash,
      HEADER.directoryHash + HASH_BYTES
    ),
    chunks: Object.freeze(chunks)
  });
}
async function verifyQueenContainerDirectoryV2(container, signal) {
  throwIfAborted(signal);
  const directory = Uint8Array.from(container.source.subarray(0, container.dataOffset));
  directory.fill(0, HEADER.directoryHash, HEADER.directoryHash + HASH_BYTES);
  const actual = await sha256(directory, signal);
  if (!equalBytes(actual, container.expectedDirectorySha256)) {
    fail("INTEGRITY_MISMATCH", HEADER.directoryHash, "directory SHA-256 does not match");
  }
}
async function decodeQueenContainerChunkV2(chunk, signal) {
  throwIfAborted(signal);
  validateDecodeLimits(chunk);
  let logical;
  if (chunk.codec === QUEEN_V2_CHUNK_CODEC.raw) {
    logical = chunk.storedBytes;
  } else if (chunk.codec === QUEEN_V2_CHUNK_CODEC.gzip) {
    logical = await gunzipBounded(chunk, signal);
  } else if (chunk.codec === QUEEN_V2_CHUNK_CODEC.gzipHairMask) {
    logical = restoreHairMask(await gunzipBounded(chunk, signal));
  } else {
    fail("INVALID_CHUNK", chunk.offset, `unsupported codec ${chunk.codec}`);
  }
  throwIfAborted(signal);
  const actual = await sha256(logical, signal);
  if (!equalBytes(actual, chunk.logicalSha256)) {
    fail("INTEGRITY_MISMATCH", chunk.offset, `chunk ${chunk.id} logical SHA-256 does not match`);
  }
  return logical;
}
function validateDecodeLimits(chunk) {
  if (chunk.flags !== 0 || chunk.storedByteLength !== chunk.storedBytes.byteLength || chunk.storedByteLength < 1 || chunk.logicalByteLength < 1 || chunk.storedByteLength > QUEEN_CONTAINER_V2_LIMITS.maxStoredChunkBytes || chunk.logicalByteLength > QUEEN_CONTAINER_V2_LIMITS.maxLogicalChunkBytes) {
    fail("RESOURCE_LIMIT", chunk.offset, "chunk descriptor exceeds decode limits");
  }
  if (chunk.codec === QUEEN_V2_CHUNK_CODEC.raw && chunk.logicalByteLength !== chunk.storedByteLength) {
    fail("INVALID_CHUNK", chunk.offset, "raw chunk sizes differ");
  }
  if (chunk.codec !== QUEEN_V2_CHUNK_CODEC.raw && chunk.logicalByteLength > chunk.storedByteLength * compressionRatio(chunk.codec, chunk.kind, chunk.logicalByteLength, chunk.offset)) {
    fail("RESOURCE_LIMIT", chunk.offset, "compression ratio exceeds decode limit");
  }
}
function restoreHairMask(planes) {
  const channels = planes.length / HAIR_MASK_PIXELS;
  const pixels = new Uint8Array(planes.length);
  for (let channel = 0; channel < channels; channel += 1) {
    const plane = channel * HAIR_MASK_PIXELS;
    for (let i = 0; i < HAIR_MASK_PIXELS; i += 1) {
      const pixel = i * channels + channel;
      const above = i >= HAIR_MASK_WIDTH ? pixels[pixel - HAIR_MASK_WIDTH * channels] : 0;
      pixels[pixel] = planes[plane + i] + above;
    }
  }
  return pixels;
}
async function gunzipBounded(chunk, signal) {
  throwIfAborted(signal);
  if (typeof DecompressionStream !== "function") {
    fail("DECOMPRESSION_FAILED", chunk.offset, "native gzip decompression is unavailable");
  }
  try {
    const compressedBytes = arrayBufferBacked(chunk.storedBytes);
    const compressedStream = new ReadableStream({
      start(controller) {
        controller.enqueue(compressedBytes);
        controller.close();
      }
    });
    const stream = compressedStream.pipeThrough(new DecompressionStream("gzip"));
    const reader = stream.getReader();
    const abort = () => {
      void reader.cancel(abortReason(signal)).catch(() => void 0);
    };
    signal?.addEventListener("abort", abort, { once: true });
    const output = new Uint8Array(chunk.logicalByteLength);
    let cursor = 0;
    try {
      for (; ; ) {
        throwIfAborted(signal);
        const { value, done } = await reader.read();
        throwIfAborted(signal);
        if (done) break;
        if (cursor + value.byteLength > output.byteLength) {
          await reader.cancel("decompressed output exceeds declared size");
          fail("RESOURCE_LIMIT", chunk.offset, "decompressed output exceeds declared size");
        }
        output.set(value, cursor);
        cursor += value.byteLength;
      }
    } finally {
      signal?.removeEventListener("abort", abort);
    }
    if (cursor !== output.byteLength) {
      fail("DECOMPRESSION_FAILED", chunk.offset, "decompressed length does not match descriptor");
    }
    return output;
  } catch (cause) {
    if (signal?.aborted) throw abortReason(signal);
    if (cause instanceof QueenContainerV2Error) throw cause;
    throw new QueenContainerV2Error(
      "DECOMPRESSION_FAILED",
      chunk.offset,
      cause instanceof Error ? cause.message : "gzip decompression failed"
    );
  }
}
async function sha256(bytes, signal) {
  throwIfAborted(signal);
  const implementation = globalThis.crypto?.subtle;
  if (!implementation) fail("INVALID_SOURCE", 0, "Web Crypto SHA-256 is unavailable");
  const digest = new Uint8Array(
    await implementation.digest("SHA-256", arrayBufferBacked(bytes))
  );
  throwIfAborted(signal);
  return digest;
}
function abortReason(signal) {
  return signal?.reason ?? new DOMException("Queen decoding was aborted", "AbortError");
}
function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}
function arrayBufferBacked(bytes) {
  if (bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return Uint8Array.from(bytes);
}
function byteView(source) {
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }
  fail("INVALID_SOURCE", 0, "source must be an ArrayBuffer or view");
}
function uint64(view, offset, label) {
  const value = view.getBigUint64(offset, true);
  if (value > MAX_SAFE_UINT64) fail("UNSAFE_INTEGER", offset, `${label} is unsafe`);
  return Number(value);
}
function checkedAdd(left, right, offset) {
  const result = left + right;
  if (!Number.isSafeInteger(result)) fail("UNSAFE_INTEGER", offset, "addition overflow");
  return result;
}
function checkedMultiply(left, right, offset) {
  const result = left * right;
  if (!Number.isSafeInteger(result)) fail("UNSAFE_INTEGER", offset, "multiplication overflow");
  return result;
}
function alignUp(value, alignment) {
  return Math.ceil(value / alignment) * alignment;
}
function isAlignment(value) {
  return value >= 1 && value <= 16 && (value & value - 1) === 0;
}
function requireZero(bytes, start, end, label) {
  for (let index = start; index < end; index += 1) {
    if (bytes[index] !== 0) fail("INVALID_HEADER", index, `${label} must be zero`);
  }
}
function equalBytes(left, right) {
  if (left.byteLength !== right.byteLength) return false;
  let mismatch = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    mismatch |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return mismatch === 0;
}
function fail(code, offset, message) {
  throw new QueenContainerV2Error(code, offset, message);
}

var EncodedImageDimensionsError = class extends Error {
  code;
  mimeType;
  offset;
  constructor(code, mimeType, offset, reason) {
    super(`${mimeType || "encoded image"} at byte ${offset}: ${reason}`);
    this.name = "EncodedImageDimensionsError";
    this.code = code;
    this.mimeType = mimeType;
    this.offset = offset;
  }
};
var PNG_SIGNATURE = Uint8Array.of(
  137,
  80,
  78,
  71,
  13,
  10,
  26,
  10
);
var PNG_IHDR_DATA_BYTES = 13;
var PNG_IHDR_TOTAL_BYTES = 12 + PNG_IHDR_DATA_BYTES;
var PNG_MAX_DIMENSION = 2147483647;
var JPEG_SOI = 216;
var JPEG_EOI = 217;
var JPEG_SOS = 218;
var JPEG_TEM = 1;
var JPEG_START_OF_FRAME_MARKERS = /* @__PURE__ */ new Set([
  192,
  193,
  194,
  195,
  197,
  198,
  199,
  201,
  202,
  203,
  205,
  206,
  207
]);
function readEncodedImageDimensions(bytes, mimeType) {
  const normalizedMimeType = normalizeMimeType(mimeType);
  if (!(bytes instanceof Uint8Array)) {
    fail2("INVALID", normalizedMimeType, 0, "bytes must be a Uint8Array");
  }
  switch (normalizedMimeType) {
    case "image/webp":
      return readWebpDimensions(bytes, normalizedMimeType);
    case "image/png":
      return readPngDimensions(bytes, normalizedMimeType);
    case "image/jpeg":
    case "image/jpg":
      return readJpegDimensions(bytes, normalizedMimeType);
    default:
      return fail2(
        "UNSUPPORTED",
        normalizedMimeType,
        0,
        `unsupported MIME type ${JSON.stringify(mimeType)}`
      );
  }
}
function readPngDimensions(bytes, mimeType) {
  const signatureBytes = Math.min(bytes.byteLength, PNG_SIGNATURE.byteLength);
  for (let index = 0; index < signatureBytes; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) {
      return fail2("INVALID", mimeType, index, "invalid PNG signature");
    }
  }
  if (bytes.byteLength < PNG_SIGNATURE.byteLength) {
    return fail2(
      "TRUNCATED",
      mimeType,
      bytes.byteLength,
      "truncated PNG signature"
    );
  }
  const ihdrHeaderEnd = PNG_SIGNATURE.byteLength + 8;
  if (bytes.byteLength < ihdrHeaderEnd) {
    return fail2(
      "TRUNCATED",
      mimeType,
      bytes.byteLength,
      "truncated PNG IHDR header"
    );
  }
  const ihdrLength = readUint32Be(bytes, PNG_SIGNATURE.byteLength);
  if (bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) {
    return fail2("INVALID", mimeType, 12, "IHDR must be the first PNG chunk");
  }
  if (ihdrLength !== PNG_IHDR_DATA_BYTES) {
    return fail2(
      "INVALID",
      mimeType,
      PNG_SIGNATURE.byteLength,
      `PNG IHDR length is ${ihdrLength}; expected ${PNG_IHDR_DATA_BYTES}`
    );
  }
  const ihdrEnd = PNG_SIGNATURE.byteLength + PNG_IHDR_TOTAL_BYTES;
  if (bytes.byteLength < ihdrEnd) {
    return fail2(
      "TRUNCATED",
      mimeType,
      bytes.byteLength,
      "truncated PNG IHDR data or CRC"
    );
  }
  const width = readUint32Be(bytes, 16);
  const height = readUint32Be(bytes, 20);
  if (width === 0 || height === 0 || width > PNG_MAX_DIMENSION || height > PNG_MAX_DIMENSION) {
    return fail2(
      "INVALID",
      mimeType,
      16,
      `invalid PNG dimensions ${width}x${height}`
    );
  }
  return { width, height };
}
function readJpegDimensions(bytes, mimeType) {
  if (bytes.byteLength === 0) {
    return fail2("TRUNCATED", mimeType, 0, "missing JPEG SOI marker");
  }
  if (bytes[0] !== 255) {
    return fail2("INVALID", mimeType, 0, "invalid JPEG SOI marker");
  }
  if (bytes.byteLength === 1) {
    return fail2("TRUNCATED", mimeType, 1, "truncated JPEG SOI marker");
  }
  if (bytes[1] !== JPEG_SOI) {
    return fail2("INVALID", mimeType, 1, "invalid JPEG SOI marker");
  }
  let offset = 2;
  for (; ; ) {
    if (offset >= bytes.byteLength) {
      return fail2(
        "TRUNCATED",
        mimeType,
        offset,
        "JPEG ended before a start-of-frame marker"
      );
    }
    if (bytes[offset] !== 255) {
      return fail2(
        "INVALID",
        mimeType,
        offset,
        "expected a JPEG marker prefix"
      );
    }
    const markerOffset = offset;
    while (offset < bytes.byteLength && bytes[offset] === 255) offset += 1;
    if (offset >= bytes.byteLength) {
      return fail2(
        "TRUNCATED",
        mimeType,
        offset,
        "truncated JPEG marker after fill bytes"
      );
    }
    const marker = bytes[offset++];
    if (marker === 0) {
      return fail2(
        "INVALID",
        mimeType,
        markerOffset,
        "unexpected JPEG byte-stuffing outside scan data"
      );
    }
    if (marker === JPEG_SOI) {
      return fail2("INVALID", mimeType, markerOffset, "duplicate JPEG SOI marker");
    }
    if (marker === JPEG_EOI) {
      return fail2(
        "INVALID",
        mimeType,
        markerOffset,
        "JPEG EOI appeared before a start-of-frame marker"
      );
    }
    if (marker === JPEG_SOS) {
      return fail2(
        "INVALID",
        mimeType,
        markerOffset,
        "JPEG SOS appeared before a start-of-frame marker"
      );
    }
    if (marker === JPEG_TEM || marker >= 208 && marker <= 215) {
      continue;
    }
    if (marker < 192) {
      return fail2(
        "UNSUPPORTED",
        mimeType,
        markerOffset,
        `unsupported reserved JPEG marker 0x${marker.toString(16)}`
      );
    }
    if (offset + 2 > bytes.byteLength) {
      return fail2(
        "TRUNCATED",
        mimeType,
        bytes.byteLength,
        "truncated JPEG segment length"
      );
    }
    const segmentLength = readUint16Be(bytes, offset);
    if (segmentLength < 2) {
      return fail2(
        "INVALID",
        mimeType,
        offset,
        `invalid JPEG segment length ${segmentLength}`
      );
    }
    const segmentEnd = offset + segmentLength;
    if (segmentEnd > bytes.byteLength) {
      return fail2(
        "TRUNCATED",
        mimeType,
        bytes.byteLength,
        `JPEG segment at byte ${markerOffset} extends past the input`
      );
    }
    if (JPEG_START_OF_FRAME_MARKERS.has(marker)) {
      return readJpegStartOfFrame(
        bytes,
        mimeType,
        markerOffset,
        offset,
        segmentLength
      );
    }
    offset = segmentEnd;
  }
}
function readJpegStartOfFrame(bytes, mimeType, markerOffset, lengthOffset, segmentLength) {
  if (segmentLength < 8) {
    return fail2(
      "INVALID",
      mimeType,
      lengthOffset,
      `JPEG SOF segment length ${segmentLength} is smaller than 8`
    );
  }
  const payloadOffset = lengthOffset + 2;
  const precision = bytes[payloadOffset];
  const height = readUint16Be(bytes, payloadOffset + 1);
  const width = readUint16Be(bytes, payloadOffset + 3);
  const componentCount = bytes[payloadOffset + 5];
  const expectedLength = 8 + 3 * componentCount;
  if (componentCount === 0 || segmentLength !== expectedLength) {
    return fail2(
      "INVALID",
      mimeType,
      markerOffset,
      `JPEG SOF length ${segmentLength} does not match ${componentCount} components`
    );
  }
  if (precision === 0) {
    return fail2("INVALID", mimeType, payloadOffset, "JPEG precision is zero");
  }
  if (width === 0 || height === 0) {
    return fail2(
      "INVALID",
      mimeType,
      payloadOffset + 1,
      `invalid JPEG dimensions ${width}x${height}`
    );
  }
  return { width, height };
}
function readUint16Be(bytes, offset) {
  return bytes[offset] * 256 + bytes[offset + 1];
}
function readUint32Be(bytes, offset) {
  return bytes[offset] * 16777216 + bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
}
function normalizeMimeType(mimeType) {
  if (typeof mimeType !== "string") return "";
  return (mimeType.split(";", 1)[0] ?? "").trim().toLowerCase();
}
function fail2(code, mimeType, offset, reason) {
  throw new EncodedImageDimensionsError(code, mimeType, offset, reason);
}
function readWebpDimensions(bytes, mimeType) {
  if (bytes.byteLength < 26) {
    return fail2("TRUNCATED", mimeType, bytes.byteLength, "truncated WebP header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fourCC = (offset, value) => {
    for (let index = 0; index < value.length; index++) {
      if (bytes[offset + index] !== value.charCodeAt(index)) return false;
    }
    return true;
  };
  if (!fourCC(0, "RIFF") || !fourCC(8, "WEBP")) {
    return fail2("INVALID", mimeType, 0, "invalid WebP signature");
  }
  if (view.getUint32(4, true) + 8 !== bytes.byteLength) {
    return fail2("INVALID", mimeType, 4, "WebP RIFF size mismatch");
  }
  if (fourCC(12, "VP8X")) {
    if (bytes.length < 48 || view.getUint32(16, true) !== 10 || bytes[20] !== 16 || bytes[21] !== 0 || bytes[22] !== 0 || bytes[23] !== 0) return fail2("UNSUPPORTED", mimeType, 12, "unsupported extended WebP");
    const u24 = (at) => bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16;
    const width2 = u24(24) + 1, height2 = u24(27) + 1;
    if (!fourCC(30, "ALPH")) return fail2("INVALID", mimeType, 30, "missing alpha plane");
    const alphaLength = view.getUint32(34, true), next = 38 + alphaLength + (alphaLength & 1);
    if (alphaLength < 1 || next + 18 > bytes.length || alphaLength & 1 && bytes[next - 1] !== 0 || !fourCC(next, "VP8 ")) return fail2("INVALID", mimeType, 34, "invalid alpha chunk");
    const payload2 = view.getUint32(next + 4, true), start = next + 8;
    if (payload2 < 10 || start + payload2 + (payload2 & 1) !== bytes.length || payload2 & 1 && bytes[bytes.length - 1] !== 0) return fail2("INVALID", mimeType, next, "invalid color chunk");
    const tag2 = bytes[start] | bytes[start + 1] << 8 | bytes[start + 2] << 16;
    if ((tag2 & 1) !== 0 || (tag2 >>> 1 & 7) > 3 || (tag2 & 16) === 0 || tag2 >>> 5 > payload2 - 10 || bytes[start + 3] !== 157 || bytes[start + 4] !== 1 || bytes[start + 5] !== 42 || view.getUint16(start + 6, true) !== width2 || view.getUint16(start + 8, true) !== height2) return fail2("INVALID", mimeType, start, "invalid VP8 key frame or canvas dimensions");
    return Object.freeze({ width: width2, height: height2 });
  }
  if (fourCC(12, "VP8L")) {
    const payload2 = view.getUint32(16, true);
    if (payload2 < 5 || 20 + payload2 + (payload2 & 1) !== bytes.byteLength || bytes[20] !== 47 || payload2 & 1 && bytes[bytes.length - 1] !== 0) {
      return fail2("INVALID", mimeType, 16, "invalid VP8L chunk");
    }
    const bits = view.getUint32(21, true);
    if (bits >>> 29 !== 0) return fail2("UNSUPPORTED", mimeType, 21, "unsupported VP8L version");
    return Object.freeze({ width: (bits & 16383) + 1, height: (bits >>> 14 & 16383) + 1 });
  }
  if (bytes.byteLength < 30) return fail2("TRUNCATED", mimeType, bytes.byteLength, "truncated VP8 header");
  if (!fourCC(12, "VP8 ")) {
    return fail2("UNSUPPORTED", mimeType, 12, "expected a single opaque VP8 frame");
  }
  const payload = view.getUint32(16, true);
  if (payload < 10 || 20 + payload + (payload & 1) !== bytes.byteLength) {
    return fail2("INVALID", mimeType, 16, "invalid VP8 chunk size");
  }
  if (payload & 1 && bytes[bytes.byteLength - 1] !== 0) {
    return fail2("INVALID", mimeType, bytes.byteLength - 1, "invalid WebP padding");
  }
  const tag = bytes[20] | bytes[21] << 8 | bytes[22] << 16;
  if ((tag & 1) !== 0 || (tag >>> 1 & 7) > 3 || (tag & 16) === 0 || tag >>> 5 > payload - 10 || bytes[23] !== 157 || bytes[24] !== 1 || bytes[25] !== 42) {
    return fail2("INVALID", mimeType, 20, "invalid VP8 key frame");
  }
  const width = view.getUint16(26, true);
  const height = view.getUint16(28, true);
  if (width < 1 || height < 1 || width > 16383 || height > 16383) {
    return fail2("INVALID", mimeType, 26, "invalid or scaled VP8 dimensions");
  }
  return Object.freeze({ width, height });
}
export {
  HAIR_MASK_WIDTH,
  HAIR_MASK_PIXELS,
  QUEEN_CONTAINER_V2_ALIGNMENT,
  QUEEN_CONTAINER_V2_ENTRY_BYTES,
  QUEEN_CONTAINER_V2_HEADER_BYTES,
  QUEEN_CONTAINER_V2_LIMITS,
  QUEEN_CONTAINER_V2_MAGIC,
  QUEEN_CONTAINER_V2_VERSION_MAJOR,
  QUEEN_CONTAINER_V2_VERSION_MINOR,
  QUEEN_V2_CHUNK_CODEC,
  QUEEN_V2_CHUNK_KIND,
  QueenContainerV2Error,
  decodeQueenContainerChunkV2,
  parseQueenContainerV2,
  readEncodedImageDimensions,
  verifyQueenContainerDirectoryV2
};
