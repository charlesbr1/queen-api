export type BinarySource = ArrayBuffer | ArrayBufferView;

export const QUEEN_CONTAINER_V2_MAGIC = Uint8Array.of(
  0x51, 0x55, 0x45, 0x45, 0x4e, 0x00, 0x0d, 0x0a,
);
export const QUEEN_CONTAINER_V2_VERSION_MAJOR = 2 as const;
export const QUEEN_CONTAINER_V2_VERSION_MINOR = 0 as const;
export const QUEEN_CONTAINER_V2_HEADER_BYTES = 128 as const;
export const QUEEN_CONTAINER_V2_ENTRY_BYTES = 80 as const;
export const QUEEN_CONTAINER_V2_ALIGNMENT = 16 as const;

export const QUEEN_V2_CHUNK_KIND = Object.freeze({
  manifest: 0,
  webp: 7,
  png: 2,
  layerGeometry: 3,
  mediaBank: 4,
  binary: 5,
  visualMotion: 6,
} as const);

export const QUEEN_V2_CHUNK_CODEC = Object.freeze({
  raw: 0,
  gzip: 1,
} as const);

/** Reserved for a later post-compression storage transform. Not decoded yet. */
export const QUEEN_V2_CHUNK_FLAG_OBFUSCATED = 1 as const;
export const QUEEN_V2_STORAGE_TRANSFORM_ORDER = Object.freeze([
  "logical-encode",
  "compress",
  "obfuscate",
] as const);

export type QueenV2ChunkKind =
  (typeof QUEEN_V2_CHUNK_KIND)[keyof typeof QUEEN_V2_CHUNK_KIND];
export type QueenV2ChunkCodec =
  (typeof QUEEN_V2_CHUNK_CODEC)[keyof typeof QUEEN_V2_CHUNK_CODEC];

export interface QueenContainerChunkV2 {
  readonly id: number;
  readonly kind: QueenV2ChunkKind;
  readonly codec: QueenV2ChunkCodec;
  readonly flags: number;
  readonly alignment: number;
  readonly offset: number;
  readonly storedByteLength: number;
  readonly logicalByteLength: number;
  /** SHA-256 of bytes after deobfuscation and decompression. */
  readonly logicalSha256: Uint8Array;
  /** Zero-copy view of the stored representation. */
  readonly storedBytes: Uint8Array;
}

export interface QueenContainerV2 {
  readonly version: Readonly<{ major: 2; minor: 0 }>;
  readonly source: Uint8Array;
  readonly byteLength: number;
  readonly dataOffset: number;
  readonly totalLogicalByteLength: number;
  readonly expectedDirectorySha256: Uint8Array;
  readonly chunks: readonly QueenContainerChunkV2[];
}

export type QueenContainerV2ErrorCode =
  | "INVALID_SOURCE"
  | "INVALID_MAGIC"
  | "UNSUPPORTED_VERSION"
  | "INVALID_HEADER"
  | "INVALID_DIRECTORY"
  | "INVALID_CHUNK"
  | "UNSAFE_INTEGER"
  | "RESOURCE_LIMIT"
  | "UNSUPPORTED_TRANSFORM"
  | "DECOMPRESSION_FAILED"
  | "INTEGRITY_MISMATCH";

export class QueenContainerV2Error extends Error {
  readonly code: QueenContainerV2ErrorCode;
  readonly offset: number;

  constructor(code: QueenContainerV2ErrorCode, offset: number, message: string) {
    super(`Queen container v2 at byte ${offset}: ${message}`);
    this.name = "QueenContainerV2Error";
    this.code = code;
    this.offset = offset;
  }
}

const HEADER = Object.freeze({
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
  reserved: 96,
});

const ENTRY = Object.freeze({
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
  logicalHash: 48,
});

const HASH_BYTES = 32;
const MAX_SAFE_UINT64 = BigInt(Number.MAX_SAFE_INTEGER);
const VALID_KINDS = new Set<number>(Object.values(QUEEN_V2_CHUNK_KIND));
const VALID_CODECS = new Set<number>(Object.values(QUEEN_V2_CHUNK_CODEC));

/** Deliberately conservative web-runtime limits, checked before allocation. */
export const QUEEN_CONTAINER_V2_LIMITS = Object.freeze({
  maxFileBytes: 128 * 1024 * 1024,
  maxChunks: 4_096,
  maxStoredChunkBytes: 128 * 1024 * 1024,
  maxLogicalChunkBytes: 128 * 1024 * 1024,
  maxTotalLogicalBytes: 256 * 1024 * 1024,
  maxCompressionRatio: 128,
});

/** Parses the fixed directory without decompressing or copying payloads. */
export function parseQueenContainerV2(source: BinarySource): QueenContainerV2 {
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
  if (
    major !== QUEEN_CONTAINER_V2_VERSION_MAJOR ||
    minor !== QUEEN_CONTAINER_V2_VERSION_MINOR
  ) {
    fail("UNSUPPORTED_VERSION", HEADER.major, `received ${major}.${minor}`);
  }
  if (
    view.getUint32(HEADER.bytes, true) !== QUEEN_CONTAINER_V2_HEADER_BYTES ||
    view.getUint32(HEADER.flags, true) !== 0 ||
    view.getUint32(HEADER.entryBytes, true) !== QUEEN_CONTAINER_V2_ENTRY_BYTES
  ) {
    fail("INVALID_HEADER", HEADER.bytes, "non-canonical fixed header fields");
  }
  requireZero(bytes, HEADER.reserved, QUEEN_CONTAINER_V2_HEADER_BYTES, "reserved header");

  const chunkCount = view.getUint32(HEADER.chunkCount, true);
  if (
    chunkCount < 1 ||
    chunkCount > QUEEN_CONTAINER_V2_LIMITS.maxChunks ||
    view.getUint32(HEADER.manifestId, true) !== 0
  ) {
    fail("INVALID_DIRECTORY", HEADER.chunkCount, "invalid chunk count or manifest id");
  }
  const tocOffset = uint64(view, HEADER.tocOffset, "TOC offset");
  const dataOffset = uint64(view, HEADER.dataOffset, "data offset");
  const fileBytes = uint64(view, HEADER.fileBytes, "file length");
  const totalLogicalByteLength = uint64(
    view,
    HEADER.totalLogicalBytes,
    "total logical length",
  );
  const tocBytes = checkedMultiply(
    chunkCount,
    QUEEN_CONTAINER_V2_ENTRY_BYTES,
    HEADER.chunkCount,
  );
  const tocEnd = checkedAdd(tocOffset, tocBytes, HEADER.tocOffset);
  if (
    fileBytes !== bytes.byteLength ||
    tocOffset !== QUEEN_CONTAINER_V2_HEADER_BYTES ||
    dataOffset !== alignUp(tocEnd, QUEEN_CONTAINER_V2_ALIGNMENT) ||
    dataOffset > fileBytes
  ) {
    fail("INVALID_DIRECTORY", HEADER.tocOffset, "non-canonical directory ranges");
  }
  if (totalLogicalByteLength > QUEEN_CONTAINER_V2_LIMITS.maxTotalLogicalBytes) {
    fail("RESOURCE_LIMIT", HEADER.totalLogicalBytes, "logical archive size exceeds limit");
  }

  const chunks: QueenContainerChunkV2[] = [];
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
    if (
      id !== index ||
      !VALID_KINDS.has(kind) ||
      !VALID_CODECS.has(codec) ||
      (flags & ~QUEEN_V2_CHUNK_FLAG_OBFUSCATED) !== 0 ||
      semanticTag !== 0 ||
      reserved !== 0 ||
      !isAlignment(alignment)
    ) {
      fail("INVALID_CHUNK", entryOffset, `invalid descriptor for chunk ${index}`);
    }

    const offset = uint64(view, entryOffset + ENTRY.dataOffset, "chunk offset");
    const storedByteLength = uint64(
      view,
      entryOffset + ENTRY.storedBytes,
      "stored chunk length",
    );
    const logicalByteLength = uint64(
      view,
      entryOffset + ENTRY.logicalBytes,
      "logical chunk length",
    );
    if (
      storedByteLength < 1 ||
      logicalByteLength < 1 ||
      storedByteLength > QUEEN_CONTAINER_V2_LIMITS.maxStoredChunkBytes ||
      logicalByteLength > QUEEN_CONTAINER_V2_LIMITS.maxLogicalChunkBytes
    ) {
      fail("RESOURCE_LIMIT", entryOffset + ENTRY.storedBytes, "chunk length exceeds limits");
    }
    if (codec === QUEEN_V2_CHUNK_CODEC.raw && storedByteLength !== logicalByteLength) {
      fail("INVALID_CHUNK", entryOffset + ENTRY.storedBytes, "raw chunk sizes differ");
    }
    if (
      codec === QUEEN_V2_CHUNK_CODEC.gzip &&
      logicalByteLength > storedByteLength * QUEEN_CONTAINER_V2_LIMITS.maxCompressionRatio
    ) {
      fail("RESOURCE_LIMIT", entryOffset + ENTRY.logicalBytes, "compression ratio exceeds limit");
    }
    const end = checkedAdd(offset, storedByteLength, entryOffset + ENTRY.dataOffset);
    const canonicalOffset = alignUp(previousEnd, alignment);
    if (
      offset < dataOffset ||
      offset % alignment !== 0 ||
      offset !== canonicalOffset ||
      end > fileBytes
    ) {
      fail("INVALID_CHUNK", entryOffset + ENTRY.dataOffset, "payload range is invalid");
    }
    requireZero(bytes, previousEnd, offset, `chunk ${index} alignment padding`);
    computedLogicalBytes = checkedAdd(
      computedLogicalBytes,
      logicalByteLength,
      entryOffset + ENTRY.logicalBytes,
    );
    if (computedLogicalBytes > QUEEN_CONTAINER_V2_LIMITS.maxTotalLogicalBytes) {
      fail("RESOURCE_LIMIT", entryOffset + ENTRY.logicalBytes, "logical archive total exceeds limit");
    }
    chunks.push(Object.freeze({
      id,
      kind: kind as QueenV2ChunkKind,
      codec: codec as QueenV2ChunkCodec,
      flags,
      alignment,
      offset,
      storedByteLength,
      logicalByteLength,
      logicalSha256: bytes.subarray(
        entryOffset + ENTRY.logicalHash,
        entryOffset + ENTRY.logicalHash + HASH_BYTES,
      ),
      storedBytes: bytes.subarray(offset, end),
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
    version: Object.freeze({ major: 2 as const, minor: 0 as const }),
    source: bytes,
    byteLength: bytes.byteLength,
    dataOffset,
    totalLogicalByteLength,
    expectedDirectorySha256: bytes.subarray(
      HEADER.directoryHash,
      HEADER.directoryHash + HASH_BYTES,
    ),
    chunks: Object.freeze(chunks),
  });
}

/** Verifies the header and TOC before any payload is trusted. */
export async function verifyQueenContainerDirectoryV2(
  container: QueenContainerV2,
  signal?: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  const directory = Uint8Array.from(container.source.subarray(0, container.dataOffset));
  directory.fill(0, HEADER.directoryHash, HEADER.directoryHash + HASH_BYTES);
  const actual = await sha256(directory, signal);
  if (!equalBytes(actual, container.expectedDirectorySha256)) {
    fail("INTEGRITY_MISMATCH", HEADER.directoryHash, "directory SHA-256 does not match");
  }
}

/**
 * Decodes one chunk with a streaming output bound, then verifies its logical
 * SHA-256. Raw chunks remain zero-copy.
 */
export async function decodeQueenContainerChunkV2(
  chunk: QueenContainerChunkV2,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  validateDecodeLimits(chunk);
  if ((chunk.flags & QUEEN_V2_CHUNK_FLAG_OBFUSCATED) !== 0) {
    fail("UNSUPPORTED_TRANSFORM", chunk.offset, "obfuscation transform is not implemented");
  }
  let logical: Uint8Array;
  if (chunk.codec === QUEEN_V2_CHUNK_CODEC.raw) {
    logical = chunk.storedBytes;
  } else if (chunk.codec === QUEEN_V2_CHUNK_CODEC.gzip) {
    logical = await gunzipBounded(chunk, signal);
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

function validateDecodeLimits(chunk: QueenContainerChunkV2): void {
  if (
    (chunk.flags & ~QUEEN_V2_CHUNK_FLAG_OBFUSCATED) !== 0 ||
    chunk.storedByteLength !== chunk.storedBytes.byteLength ||
    chunk.storedByteLength < 1 ||
    chunk.logicalByteLength < 1 ||
    chunk.storedByteLength > QUEEN_CONTAINER_V2_LIMITS.maxStoredChunkBytes ||
    chunk.logicalByteLength > QUEEN_CONTAINER_V2_LIMITS.maxLogicalChunkBytes
  ) {
    fail("RESOURCE_LIMIT", chunk.offset, "chunk descriptor exceeds decode limits");
  }
  if (
    chunk.codec === QUEEN_V2_CHUNK_CODEC.raw &&
    chunk.logicalByteLength !== chunk.storedByteLength
  ) {
    fail("INVALID_CHUNK", chunk.offset, "raw chunk sizes differ");
  }
  if (
    chunk.codec === QUEEN_V2_CHUNK_CODEC.gzip &&
    chunk.logicalByteLength >
      chunk.storedByteLength * QUEEN_CONTAINER_V2_LIMITS.maxCompressionRatio
  ) {
    fail("RESOURCE_LIMIT", chunk.offset, "compression ratio exceeds decode limit");
  }
}

async function gunzipBounded(
  chunk: QueenContainerChunkV2,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  if (typeof DecompressionStream !== "function") {
    fail("DECOMPRESSION_FAILED", chunk.offset, "native gzip decompression is unavailable");
  }
  try {
    const compressedBytes = arrayBufferBacked(chunk.storedBytes);
    const compressedStream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        controller.enqueue(compressedBytes);
        controller.close();
      },
    });
    const stream = compressedStream.pipeThrough(new DecompressionStream("gzip"));
    const reader = stream.getReader();
    const abort = (): void => {
      void reader.cancel(abortReason(signal)).catch(() => undefined);
    };
    signal?.addEventListener("abort", abort, { once: true });
    const output = new Uint8Array(chunk.logicalByteLength);
    let cursor = 0;
    try {
      for (;;) {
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
      cause instanceof Error ? cause.message : "gzip decompression failed",
    );
  }
}

async function sha256(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  const implementation = globalThis.crypto?.subtle;
  if (!implementation) fail("INVALID_SOURCE", 0, "Web Crypto SHA-256 is unavailable");
  const digest = new Uint8Array(
    await implementation.digest("SHA-256", arrayBufferBacked(bytes)),
  );
  throwIfAborted(signal);
  return digest;
}

function abortReason(signal: AbortSignal | undefined): unknown {
  return signal?.reason ?? new DOMException("Queen decoding was aborted", "AbortError");
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

/** Web Crypto accepts this view directly and snapshots it internally. */
function arrayBufferBacked(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  // SharedArrayBuffer is not a Web Crypto BufferSource. This is the only copy.
  return Uint8Array.from(bytes);
}

function byteView(source: BinarySource): Uint8Array {
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }
  fail("INVALID_SOURCE", 0, "source must be an ArrayBuffer or view");
}

function uint64(view: DataView, offset: number, label: string): number {
  const value = view.getBigUint64(offset, true);
  if (value > MAX_SAFE_UINT64) fail("UNSAFE_INTEGER", offset, `${label} is unsafe`);
  return Number(value);
}

function checkedAdd(left: number, right: number, offset: number): number {
  const result = left + right;
  if (!Number.isSafeInteger(result)) fail("UNSAFE_INTEGER", offset, "addition overflow");
  return result;
}

function checkedMultiply(left: number, right: number, offset: number): number {
  const result = left * right;
  if (!Number.isSafeInteger(result)) fail("UNSAFE_INTEGER", offset, "multiplication overflow");
  return result;
}

function alignUp(value: number, alignment: number): number {
  return Math.ceil(value / alignment) * alignment;
}

function isAlignment(value: number): boolean {
  return value >= 1 && value <= 16 && (value & (value - 1)) === 0;
}

function requireZero(bytes: Uint8Array, start: number, end: number, label: string): void {
  for (let index = start; index < end; index += 1) {
    if (bytes[index] !== 0) fail("INVALID_HEADER", index, `${label} must be zero`);
  }
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let mismatch = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    mismatch |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return mismatch === 0;
}

function fail(code: QueenContainerV2ErrorCode, offset: number, message: string): never {
  throw new QueenContainerV2Error(code, offset, message);
}
