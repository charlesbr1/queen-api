import {
  decodeQueenContainerChunkV2, parseQueenContainerV2, readEncodedImageDimensions,
  verifyQueenContainerDirectoryV2, QUEEN_V2_CHUNK_CODEC as C, QUEEN_V2_CHUNK_KIND as K,
} from '../head/nodal2d/container-v2.mjs';
import {decodeNodalMedia} from '../head/nodal2d/media.mjs';

const decoder = new TextDecoder('utf-8', {fatal: true});
const prepared = new WeakMap();
const requireDiadem = (valid, detail) => {
  if (!valid) throw new RangeError('Diadem .jewel: ' + detail);
};

function validateMount(mount, split) {
  requireDiadem(mount && typeof mount.portraitSha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(mount.portraitSha256), 'invalid portrait binding');
  const {frame, curvature, returnDepth, fit} = mount;
  requireDiadem(Array.isArray(frame) && frame.length === 4 && frame.every(Number.isFinite) &&
    frame[0] >= 0 && frame[1] >= 0 && frame[2] > 0 && frame[3] > 0 &&
    frame[0] + frame[2] <= 768 && frame[1] + frame[3] <= 768 &&
    Number.isFinite(curvature) && curvature > 0 && curvature <= frame[2] / 2 &&
    Number.isFinite(returnDepth) && returnDepth >= 0 && returnDepth <= frame[2] / 2,
  'invalid mounting geometry');
  if (fit !== undefined) {
    requireDiadem(fit && Number.isFinite(fit.templeDrop) && fit.templeDrop >= 0 &&
      fit.templeDrop <= frame[3] && frame[1] + frame[3] + fit.templeDrop <= 768 &&
      Number.isFinite(fit.stoneV) && fit.stoneV > .5 && fit.stoneV < 1 &&
      Array.isArray(fit.temple) && fit.temple.length === 2 &&
      Number.isFinite(fit.temple[0]) && fit.temple[0] > 0 && fit.temple[0] < .2 &&
      Number.isFinite(fit.temple[1]) && fit.temple[1] > .5 && fit.temple[1] < 1,
    'invalid forehead or temple fit');
  }
  return {frame, curvature, returnDepth, split, fit};
}

export async function decodeDiademJewel(input, {signal} = {}) {
  requireDiadem((input instanceof ArrayBuffer || ArrayBuffer.isView(input)) &&
    input.byteLength <= 256 * 1024, 'invalid file size');
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input.slice(0)) :
    new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
  const container = parseQueenContainerV2(bytes);
  const [header, texture] = container.chunks;
  requireDiadem(container.chunks.length === 2 && header.kind === K.manifest &&
    header.logicalByteLength <= 24 * 1024 && texture.kind === K.webp && texture.codec === C.raw,
  'expected a manifest and one WebP');
  await verifyQueenContainerDirectoryV2(container, signal);
  const manifest = JSON.parse(decoder.decode(await decodeQueenContainerChunkV2(header, signal)));
  requireDiadem(manifest?.schema === 'queen.appearance.diadem' && [1, 2].includes(manifest.version) &&
    typeof manifest.id === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(manifest.id) &&
    typeof manifest.name === 'string' && manifest.name.trim() && manifest.name.length <= 120,
  'invalid identity');
  const {split} = manifest;
  requireDiadem(Array.isArray(split) && split.length === 5 && split.every(n => Number.isFinite(n) && n > 0 && n < 1) &&
    split[0] < split[1] && split[1] < split[2] && split[2] < .5 && split[3] > split[4],
  'invalid band separation');
  const entries = manifest.version === 1 ? [manifest] : manifest.mounts;
  requireDiadem(Array.isArray(entries) && entries.length >= 1 && entries.length <= 64, 'invalid mounting directory');
  const mounts = new Map();
  for (const entry of entries) {
    const mount = validateMount(entry, split);
    requireDiadem(!mounts.has(entry.portraitSha256), 'duplicate portrait binding');
    mounts.set(entry.portraitSha256, mount);
  }
  const image = await decodeQueenContainerChunkV2(texture, signal);
  const {width, height} = readEncodedImageDimensions(image, 'image/webp');
  requireDiadem(width <= 1024 && height <= 512 && decoder.decode(image.subarray(12, 16)) === 'VP8X' &&
    (image[20] & 0x12) === 0x10, 'expected a still WebP with alpha');
  return {manifest, mounts, image, width, height};
}

/** An authenticated CPU texture reusable across portrait renderers.
 * @param {ArrayBuffer | ArrayBufferView} input
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<Readonly<{id: string, name: string}>>}
 */
export async function prepareDiademJewel(input, {signal} = {}) {
  const {manifest, mounts, image, width, height} = await decodeDiademJewel(input, {signal});
  const [pixels] = await decodeNodalMedia({manifest: {size: [width, height]}, media: [{image}]}, {signal});
  const jewel = Object.freeze({id: manifest.id, name: manifest.name});
  prepared.set(jewel, {mounts, width, height, pixels});
  return jewel;
}

export function readPreparedDiadem(jewel, portraitSha256) {
  const data = prepared.get(jewel);
  if (!data) throw new TypeError('Expected a diadem from prepareDiademJewel');
  const manifest = data.mounts.get(portraitSha256);
  if (!manifest) throw new RangeError('Diadem belongs to another portrait or haircut');
  const {width, height, pixels} = data;
  return {manifest, width, height, pixels};
}
