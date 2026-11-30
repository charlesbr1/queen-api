const RIFF_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const PCM_FORMAT = 1;
const PCM_BITS_PER_SAMPLE = 16;

function chunkName(bytes, offset) {
  return bytes.toString("ascii", offset, offset + 4);
}

/**
 * Ensure that a PCM16 WAV ends with enough near-silence for the Queens
 * renderer to retire one autonomous speech segment before the next begins.
 */
export function ensurePcm16WavTerminalSilence(
  input,
  {
    minimumSilenceMilliseconds = 550,
    silenceThreshold = 20,
  } = {},
) {
  if (!Number.isFinite(minimumSilenceMilliseconds) || minimumSilenceMilliseconds < 0) {
    throw new RangeError("WAV terminal silence must be finite and non-negative");
  }
  if (!Number.isSafeInteger(silenceThreshold) || silenceThreshold < 0 || silenceThreshold > 32_767) {
    throw new RangeError("WAV silence threshold must be a PCM16 magnitude");
  }

  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (
    bytes.length < RIFF_HEADER_BYTES ||
    chunkName(bytes, 0) !== "RIFF" ||
    chunkName(bytes, 8) !== "WAVE"
  ) {
    throw new TypeError("TTS output is not a RIFF/WAVE file");
  }
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) {
    throw new TypeError("TTS WAV has an inconsistent RIFF length");
  }

  let format = null;
  let data = null;
  let offset = RIFF_HEADER_BYTES;
  while (offset < bytes.length) {
    if (offset + CHUNK_HEADER_BYTES > bytes.length) {
      throw new TypeError("TTS WAV has a truncated chunk header");
    }
    const name = chunkName(bytes, offset);
    const size = bytes.readUInt32LE(offset + 4);
    const payloadOffset = offset + CHUNK_HEADER_BYTES;
    const payloadEnd = payloadOffset + size;
    const paddedEnd = payloadEnd + (size & 1);
    if (payloadEnd > bytes.length || paddedEnd > bytes.length) {
      throw new TypeError(`TTS WAV chunk ${name} is truncated`);
    }
    if (name === "fmt ") {
      if (format !== null || size < 16) {
        throw new TypeError("TTS WAV has an invalid fmt chunk");
      }
      format = {
        encoding: bytes.readUInt16LE(payloadOffset),
        channels: bytes.readUInt16LE(payloadOffset + 2),
        sampleRate: bytes.readUInt32LE(payloadOffset + 4),
        byteRate: bytes.readUInt32LE(payloadOffset + 8),
        blockAlign: bytes.readUInt16LE(payloadOffset + 12),
        bitsPerSample: bytes.readUInt16LE(payloadOffset + 14),
      };
    } else if (name === "data") {
      if (data !== null) {
        throw new TypeError("TTS WAV has more than one data chunk");
      }
      data = { headerOffset: offset, payloadOffset, payloadEnd, size };
    }
    offset = paddedEnd;
  }

  if (format === null || data === null) {
    throw new TypeError("TTS WAV is missing fmt or data");
  }
  const expectedBlockAlign = format.channels * (PCM_BITS_PER_SAMPLE / 8);
  if (
    format.encoding !== PCM_FORMAT ||
    format.channels < 1 ||
    format.sampleRate < 1 ||
    format.bitsPerSample !== PCM_BITS_PER_SAMPLE ||
    format.blockAlign !== expectedBlockAlign ||
    format.byteRate !== format.sampleRate * expectedBlockAlign ||
    data.size === 0 ||
    data.size % expectedBlockAlign !== 0
  ) {
    throw new TypeError("TTS WAV must contain non-empty interleaved PCM16 audio");
  }

  let silentFrames = 0;
  frameLoop: for (
    let frameOffset = data.payloadEnd - expectedBlockAlign;
    frameOffset >= data.payloadOffset;
    frameOffset -= expectedBlockAlign
  ) {
    for (let channel = 0; channel < format.channels; channel += 1) {
      if (
        Math.abs(bytes.readInt16LE(frameOffset + channel * 2)) > silenceThreshold
      ) {
        break frameLoop;
      }
    }
    silentFrames += 1;
  }

  const requiredSilentFrames = Math.ceil(
    format.sampleRate * minimumSilenceMilliseconds / 1_000,
  );
  const missingFrames = Math.max(0, requiredSilentFrames - silentFrames);
  if (missingFrames === 0) return bytes;

  const insertedBytes = missingFrames * expectedBlockAlign;
  const output = Buffer.alloc(bytes.length + insertedBytes);
  bytes.copy(output, 0, 0, data.payloadEnd);
  bytes.copy(output, data.payloadEnd + insertedBytes, data.payloadEnd);
  output.writeUInt32LE(data.size + insertedBytes, data.headerOffset + 4);
  output.writeUInt32LE(output.length - 8, 4);
  return output;
}
