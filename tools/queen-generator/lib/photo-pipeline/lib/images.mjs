import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord, sha, noPack} from './files.mjs';
import {requireThat} from './errors.mjs';

// Header validation is bounded and allocation-free. Actual decoding remains the
// responsibility of the supplied Pillow/native stages; this is not a decoder.
export function dimensions(bytes, extension) {
  let width, height;
  if (extension === '.png') {
    requireThat(bytes.length >= 33 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString('ascii',12,16) === 'IHDR' && bytes.readUInt32BE(8) === 13, 'IMAGE', 'Invalid PNG header');
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
  } else if (['.jpg','.jpeg'].includes(extension)) {
    requireThat(bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216, 'IMAGE', 'Invalid JPEG header');
    let offset = 2;
    while (offset + 3 < bytes.length) {
      requireThat(bytes[offset++] === 255, 'IMAGE', 'Invalid JPEG marker');
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = bytes.readUInt16BE(offset);
      requireThat(length >= 2 && offset + length <= bytes.length, 'IMAGE', 'Truncated JPEG header');
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        requireThat(length >= 8, 'IMAGE', 'Invalid JPEG dimensions');
        height = bytes.readUInt16BE(offset+3); width = bytes.readUInt16BE(offset+5); break;
      }
      offset += length;
    }
  } else if (extension === '.webp') {
    requireThat(bytes.length >= 30 && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP' && bytes.readUInt32LE(4)+8 === bytes.length, 'IMAGE', 'Invalid WebP header');
    const kind = bytes.toString('ascii',12,16);
    if (kind === 'VP8X') { width=1+bytes.readUIntLE(24,3); height=1+bytes.readUIntLE(27,3); }
    else if (kind === 'VP8L' && bytes[20] === 0x2f) { const bits=bytes.readUInt32LE(21); width=1+(bits&0x3fff);height=1+((bits>>>14)&0x3fff); }
    else if (kind === 'VP8 ' && bytes.subarray(23,26).equals(Buffer.from([0x9d,1,0x2a]))) {width=bytes.readUInt16LE(26)&0x3fff;height=bytes.readUInt16LE(28)&0x3fff;}
  }
  requireThat(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width*height <= 40_000_000,
    'IMAGE_LIMIT', 'Unsupported image or dimensions exceed 40 megapixels');
  return {width,height};
}
export async function imageRecord(file, {size, expected, photo = false} = {}) {
  noPack(file);
  const extension = path.extname(file).toLowerCase();
  requireThat((photo ? ['.png','.jpg','.jpeg','.webp'] : ['.png']).includes(extension), 'IMAGE', 'Expected a supported photo or lossless PNG master');
  const record = await fileRecord(file, {limit:20*1024*1024, expected});
  const bytes = await fs.readFile(file);
  requireThat(sha(bytes) === record.sha256, 'CHANGED', 'Image changed while being checked');
  const d = dimensions(bytes,extension);
  if (size) requireThat(d.width === size && d.height === size, 'IMAGE', 'Unexpected native image dimensions');
  return record;
}
