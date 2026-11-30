import {
  decodeQueenContainerChunkV2, parseQueenContainerV2, readEncodedImageDimensions, verifyQueenContainerDirectoryV2,
  QUEEN_CONTAINER_V2_ALIGNMENT as ALIGNMENT, QUEEN_CONTAINER_V2_ENTRY_BYTES as ENTRY,
  QUEEN_CONTAINER_V2_HEADER_BYTES as HEADER, QUEEN_CONTAINER_V2_MAGIC as MAGIC,
  QUEEN_CONTAINER_V2_VERSION_MAJOR as MAJOR, QUEEN_CONTAINER_V2_VERSION_MINOR as MINOR,
  QUEEN_V2_CHUNK_KIND as K, QUEEN_V2_CHUNK_CODEC as C,
} from '../nodal2d/container-v2.mjs';
import {STYLE_LIMITS, validateStyleManifest} from '../../appearance/portrait-style.mjs';
import {readStableSource} from './source.mjs';
import {LIMITS} from './schema.mjs';
import {readRuntimeBodyFoundation} from './runtime-codec.mjs';
import {createNeckMesh} from '../../body/neck-mesh.mjs';
import {neckJawLandmarks} from '../../body/neck-turn.mjs';
import {validateNeckSkinContact} from '../../body/neck-skin-contact.mjs';
import {createSurfaceProjector} from './surface-projection.mjs';

const commonRoles = ['queen', 'makeup'];
const roles = [...commonRoles, 'hair'];
const preparedQueens = new WeakMap();
const chunkLimit = 187;
const decoder = new TextDecoder('utf-8', {fatal: true});
const encoder = new TextEncoder();
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isVariant = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,95}$/.test(value);
const sha = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
const need = (condition, message) => {
  if (!condition) throw new RangeError('Queen portrait parts: ' + message);
};

export function isPortraitParts(source) {
  return source !== null && typeof source === 'object' && commonRoles.every(role => Object.hasOwn(source, role));
}

export function partitionPortraitChunks(doc, count, splitHair = true) {
  need(doc.schema === 'queen.portrait.runtime' && (doc.version === 5 || (splitHair && doc.version === 7 && doc.headVersion >= 5)),
    splitHair ? 'expected a current portrait' : 'expected a standalone head portrait');
  need(!doc.observedHead?.photographs.patches.length, 'unsupported observed photographs');
  const images = doc.images;
  const front = images.expressions[0];
  const fullFront = front.size.every((n, i) => n === doc.portrait.size[i]);
  const ref = value => value.image ?? value;
  const hair = new Set(splitHair ? [
    images.portrait, ...images.face, ...images.hair, ...images.volume, ...(fullFront ? [front] : []),
    doc.geometry.fiber, doc.geometry.hairDepth, doc.masks.rim, doc.masks.fiber,
  ].map(ref) : []);
  const makeup = new Set([
    ...images.expressions, ...images.mouth, ...(images.commissural ?? []),
  ].map(ref).filter(index => !hair.has(index)));
  return {
    queen: Array.from({length: count}, (_, index) => index).filter(index => !hair.has(index) && !makeup.has(index)),
    makeup: [...makeup].sort((a, b) => a - b),
    hair: [...hair].sort((a, b) => a - b),
  };
}

function cutRotationChunks(head) {
  need(head?.kind === 'observed-head-corrections-v1' &&
    head.photographs?.kind === 'observed-head-no-photographs-v1' &&
    Array.isArray(head.photographs.patches) && !head.photographs.patches.length &&
    Array.isArray(head.fields?.nodes) && head.fields.nodes.length > 0 && head.fields.nodes.length <= 6,
  'invalid haircut rotation');
  const indices = new Set();
  for (const node of head.fields.nodes) {
    need(Array.isArray(node?.fields) && node.fields.length > 0 && node.fields.length <= 3, 'invalid rotation layers');
    for (const field of node.fields) {
      for (const ref of [field?.indices?.chunk, field?.xy?.chunk]) {
        need(Number.isInteger(ref) && ref > 0 && ref < chunkLimit, 'invalid rotation chunk');
        indices.add(ref);
      }
    }
  }
  return [...indices].sort((a, b) => a - b);
}

async function readPart(source, role, options) {
  const {signal} = options;
  signal.throwIfAborted();
  let bytes;
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    // Snapshot caller-owned data before the first await.
    options.consumeBytes(source.byteLength);
    bytes = source instanceof ArrayBuffer ? new Uint8Array(source.slice(0)) :
      Uint8Array.from(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
  } else {
    bytes = await readStableSource(source, options);
  }
  const container = parseQueenContainerV2(bytes);
  need(container.chunks.length > 1 && container.chunks.length <= chunkLimit + (role === 'hair' ? 5 : 2) &&
    container.totalLogicalByteLength <= LIMITS.archive &&
    container.chunks[0].logicalByteLength <= 4096, 'invalid part size');
  await verifyQueenContainerDirectoryV2(container, signal);
  const header = JSON.parse(decoder.decode(await decodeQueenContainerChunkV2(container.chunks[0], signal)));
  need(header?.schema === 'queen.portrait.part' && header.version === 1 &&
    header.role === role && isDigest(header.archiveSha256), 'invalid ' + role + ' manifest');
  const hasMakeup = Object.hasOwn(header, 'makeup');
  const locks = header.frontHair;
  need(locks === undefined ||
    (role === 'hair' && Array.isArray(locks) && locks.length >= 1 && locks.length <= 4),
  'invalid front hair directory');
  const hairCount = locks?.length ?? 0;
  need(Array.isArray(header.indices) && header.indices.length === container.chunks.length - 1 - hairCount - Number(hasMakeup) &&
    header.indices.every((n, i) => Number.isInteger(n) && n >= 0 && n < chunkLimit &&
      (!i || n > header.indices[i - 1])), 'invalid part directory');
  if (Object.hasOwn(header, 'cut')) {
    const cut = header.cut;
    need(role === 'hair' && cut && typeof cut.id === 'string' &&
      (cut.basis === null || Number.isInteger(cut.basis)) && isDigest(cut.assembledSha256) &&
      (cut.caps === null || Array.isArray(cut.caps)) && (cut.closure === null || cut.closure === true),
    'invalid independent haircut');
    if (Object.hasOwn(cut, 'neckSkinContact')) validateNeckSkinContact(cut.neckSkinContact);
    const expressions = cut.expressionChunks;
    need(expressions === undefined || (Array.isArray(expressions) && expressions.length > 0 &&
      expressions.length <= 2 && expressions.every((index, i) => Number.isInteger(index) &&
        index > 0 && index !== cut.basis && header.indices.includes(index) &&
        (!i || index > expressions[i - 1]))), 'invalid haircut expression directory');
  }
  const chunks = container.chunks.slice(1, header.indices.length + 1);
  const frontHair = locks ? await Promise.all(locks.map(async (lock, i) => {
    const image = container.chunks[header.indices.length + 1 + i];
    need(lock && Object.keys(lock).sort().join(',') === 'contact,id,rect' &&
      typeof lock.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(lock.id) &&
      Array.isArray(lock.rect) && lock.rect.length === 4 && lock.rect.every(Number.isSafeInteger) &&
      Array.isArray(lock.contact) && lock.contact.length === 2 && lock.contact.every(Number.isSafeInteger),
    'invalid front hair geometry');
    const [x, y, width, height] = lock.rect, [cx, cy] = lock.contact;
    // A photographed tip can naturally extend beyond the shoulder viewport.
    // Retain the full asset and clip only when the actual frame is drawn.
    need(x >= -256 && y >= 680 && y <= 720 && width > 0 && x + width <= 1024 && height > 0 &&
      y + height <= 1536 && cx >= Math.max(0, x) && cx <= Math.min(768, x + width) && cy >= 800 && cy < y + height &&
      image.kind === K.webp && image.codec === C.raw && image.logicalByteLength <= 512 * 1024,
    'front hair outside body chart or oversized');
    const bytes = await decodeQueenContainerChunkV2(image, signal);
    const size = readEncodedImageDimensions(bytes, 'image/webp');
    need(size.width === width && size.height === height && decoder.decode(bytes.subarray(12, 16)) === 'VP8X',
    'front hair must be a WebP photograph with alpha and matching dimensions');
    return {id: lock.id, rect: lock.rect, contact: lock.contact, bytes: bytes.slice()};
  })) : undefined;
  let makeup;
  if (hasMakeup) {
    const descriptor = header.makeup;
    const looks = descriptor?.looks;
    const chunk = container.chunks.at(-1);
    need(role === 'makeup' && isDigest(descriptor?.queenSha256) &&
      looks?.naturel === null && ['jour', 'soir'].every(id =>
        Array.isArray(looks[id]) && looks[id].length === 2 && looks[id].every(isVariant)) &&
      Object.keys(looks).length === 3 &&
      chunk.kind === K.binary && chunk.codec === C.raw && chunk.logicalByteLength <= STYLE_LIMITS.bytes,
    'invalid shared makeup');
    makeup = {descriptor, bytes: await decodeQueenContainerChunkV2(chunk, signal)};
  }
  return {header, chunks, bytes, makeup, frontHair};
}

async function verifyQueenPart(source, options) {
  const part = await readPart(source, 'queen', options);
  const manifest = part.chunks[0];
  const [digest, manifestBytes] = await Promise.all([
    sha(part.bytes),
    part.header.indices[0] === 0 && manifest?.kind === K.binary && manifest.logicalByteLength <= 8 * 1024 * 1024
      ? decodeQueenContainerChunkV2(manifest, options.signal)
      : undefined,
  ]);
  options.signal.throwIfAborted();
  return {...part, queenSha256: hex(digest), manifestBytes};
}

/** Own and verify the common part once for the portrait and body loaders. */
export function prepareQueensPortraitParts(parts, {signal, maxBytes = LIMITS.archive} = {}) {
  const expected = Object.hasOwn(parts ?? {}, 'hair') ? roles : commonRoles;
  need(isPortraitParts(parts) && Object.keys(parts).length === expected.length, 'expected split portrait parts');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > LIMITS.archive)
    throw new RangeError('Invalid archive byte limit');
  const prepared = Object.freeze({...parts});
  const current = signal ?? new AbortController().signal;
  current.throwIfAborted();
  const verifying = verifyQueenPart(prepared.queen, {signal: current, maxBytes, consumeBytes(length) {
    need(length <= maxBytes, 'download exceeds size limit');
  }});
  // A caller can abandon preparation before giving the parts to a loader.
  verifying.catch(() => {});
  preparedQueens.set(prepared, verifying);
  return prepared;
}

async function readQueenPart(parts, options) {
  const verifying = preparedQueens.get(parts);
  if (!verifying) return verifyQueenPart(parts.queen, options);
  options.signal.throwIfAborted();
  const part = await verifying;
  options.signal.throwIfAborted();
  options.consumeBytes(part.bytes.byteLength);
  return part;
}

/** Split wardrobes bind to the common .queen. Their data is wholly in it. */
export async function readSplitBodyFoundation(parts, {signal, maxBytes = LIMITS.archive} = {}) {
  need(isPortraitParts(parts) && Object.hasOwn(parts, 'hair') && Object.keys(parts).length === roles.length,
    'expected queen, makeup and hair');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > LIMITS.archive) {
    throw new RangeError('Invalid archive byte limit');
  }
  const current = signal ?? new AbortController().signal;
  const part = await readQueenPart(parts, {signal: current, maxBytes, consumeBytes(length) {
    need(length <= maxBytes, 'download exceeds size limit');
  }});
  need(part.manifestBytes, 'invalid common portrait manifest');
  const doc = JSON.parse(decoder.decode(part.manifestBytes));
  need(doc?.schema === 'queen.portrait.runtime' && doc.version === 7, 'expected a current body portrait');
  const chunks = new Map(part.header.indices.map((index, i) => [index, part.chunks[i]]));
  const read = async (index, kind, limit) => {
    const chunk = chunks.get(index);
    need(chunk?.kind === kind && chunk.logicalByteLength <= limit &&
      (kind !== K.webp || chunk.codec === C.raw), 'invalid common body resource');
    const bytes = await decodeQueenContainerChunkV2(chunk, current);
    // Encoded body photographs are returned to the caller; keep shared chunks private.
    return kind === K.webp && preparedQueens.has(parts) ? bytes.slice() : bytes;
  };
  const landmarkValues = 478 * 3;
  const [foundation, raw] = await Promise.all([
    readRuntimeBodyFoundation(doc, read),
    read(doc.geometry?.landmarks, K.binary, landmarkValues * 8),
  ]);
  need(raw.length === landmarkValues * 8, 'invalid jaw landmark data');
  // The common geometry chunk stores byte lanes of little-endian float64s.
  const value = new DataView(new ArrayBuffer(8));
  const jawline = neckJawLandmarks.map(index => [0, 1].map(axis => {
    for (let lane = 0; lane < 8; lane++) value.setUint8(lane, raw[lane * landmarkValues + index * 3 + axis]);
    const coordinate = value.getFloat64(0, true);
    need(Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1, 'invalid jaw landmark');
    return coordinate;
  }));
  current.throwIfAborted();
  return {foundation, jawline, queenSha256: part.queenSha256};
}

async function validateSharedMakeup({descriptor, bytes}, queenSha256, signal) {
  need(descriptor.queenSha256 === queenSha256, 'makeup belongs to another .queen');
  const container = parseQueenContainerV2(bytes);
  const manifest = container.chunks[0];
  need(container.chunks.length > 1 && container.chunks.length <= STYLE_LIMITS.packChunks + 1 &&
    manifest.logicalByteLength <= 256 * 1024, 'invalid shared makeup directory');
  await verifyQueenContainerDirectoryV2(container, signal);
  const pack = validateStyleManifest(JSON.parse(decoder.decode(await decodeQueenContainerChunkV2(manifest, signal))));
  need(pack.version === 2 && pack.baseSha256 === queenSha256, 'shared pigments belong to another .queen');
  const claimed = new Set(pack.variants.flatMap(variant => variant.patches.map(patch => patch.chunk)));
  need(claimed.size === container.chunks.length - 1 && [...claimed].every(index =>
    container.chunks[index]?.kind === K.webp && container.chunks[index].codec === C.raw &&
    container.chunks[index].logicalByteLength <= 4 * 1024 * 1024), 'invalid shared pigment chunks');
  const categories = new Map(pack.variants.map(variant => [variant.id, variant.category]));
  const {jour, soir} = descriptor.looks;
  need([jour, soir].every(([mouth, eyes]) => categories.get(mouth) === 'mouth' && categories.get(eyes) === 'eyes') &&
    jour.some((id, i) => id !== soir[i]), 'invalid shared makeup looks');
}

/** A cut can replace the photograph on a chart without changing its coordinates. */
function haircutChartDigests(doc, chunks, hairIndices) {
  const hair = new Set(hairIndices), digests = new Map();
  for (const group of ['portrait', 'expressions', 'face', 'volume']) {
    const entries = Array.isArray(doc.images[group]) ? doc.images[group] : [doc.images[group]];
    for (const [index, entry] of entries.entries()) {
      const ref = entry.image ?? entry;
      if (hair.has(ref)) digests.set(group + ':' + index, hex(chunks[ref].logicalSha256));
    }
  }
  return digests;
}

export function installCutManifest(doc, chunks, cut) {
  // The shared foundation describes the original photograph. This cut must
  // provide its own contact calibration before it can reveal borrowed skin.
  if (doc.body) delete doc.body.neckSkinContact;
  if (cut.neckSkinContact) {
    need(doc.body, 'haircut neck contact requires a body');
    doc.body.neckSkinContact = cut.neckSkinContact;
  }
  const volume = doc.portrait.hairVolume;
  for (const [key, value] of [['terminalCaps', cut.caps], ['upperCapClosure', cut.closure]]) {
    delete volume[key];
    if (value !== null) volume[key] = value;
  }
  for (const [key, group] of [['hairAppearance', 'hair'], ['faceAppearance', 'face'], ['hairVolume', 'volume']]) {
    for (const [i, view] of doc.portrait[key].views.entries()) {
      view.imageSha256 = hex(chunks[doc.images[group][i]].logicalSha256);
    }
  }
  volume.rimBlend.imageSha256 = hex(chunks[doc.masks.rim].logicalSha256);
  volume.fiberRegistration.imageSha256 = hex(chunks[doc.masks.fiber].logicalSha256);
  volume.fiberRegistration.fieldSha256 = hex(chunks[doc.geometry.fiber].logicalSha256);
}

function validateFrontHairContacts(locks, rig) {
  const {reference, indices} = createNeckMesh(rig);
  const normalized = reference.map(value => value / 768);
  const project = createSurfaceProjector({reference: normalized, target: normalized, indices}, reference.length / 2);
  const selection = {ids: [0, 0, 0], weights: [1, 0, 0]};
  for (const {contact} of locks) {
    try {
      project(contact, selection);
    } catch (cause) {
      throw new RangeError('Queen portrait parts: front hair contact outside shoulder mesh', {cause});
    }
  }
}

/** Preserve stored payloads so the original cut recreates the exact legacy archive.
 * Alternate manifests are stored raw in memory for a browser-independent digest. */
async function assemble(chunks, signal) {
  const align = (value, unit) => Math.ceil(value / unit) * unit;
  const dataOffset = align(HEADER + chunks.length * ENTRY, ALIGNMENT);
  let end = dataOffset, logical = 0;
  const offsets = chunks.map(chunk => {
    const offset = align(end, chunk.alignment);
    end = offset + chunk.storedBytes.length;
    logical += chunk.logicalByteLength;
    return offset;
  });
  need(end <= LIMITS.archive && logical <= LIMITS.archive, 'archive exceeds size limit');
  const result = new Uint8Array(end), view = new DataView(result.buffer);
  const u64 = (offset, value) => view.setBigUint64(offset, BigInt(value), true);
  result.set(MAGIC);
  view.setUint16(8, MAJOR, true);
  view.setUint16(10, MINOR, true);
  view.setUint32(12, HEADER, true);
  view.setUint32(20, ENTRY, true);
  view.setUint32(24, chunks.length, true);
  for (const [offset, value] of [[32, HEADER], [40, dataOffset], [48, end], [56, logical]]) u64(offset, value);
  chunks.forEach((chunk, i) => {
    const entry = HEADER + i * ENTRY, offset = offsets[i];
    view.setUint32(entry, i, true);
    view.setUint16(entry + 4, chunk.kind, true);
    view.setUint16(entry + 6, chunk.codec, true);
    view.setUint32(entry + 12, chunk.alignment, true);
    u64(entry + 24, offset);
    u64(entry + 32, chunk.storedBytes.length);
    u64(entry + 40, chunk.logicalByteLength);
    result.set(chunk.logicalSha256, entry + 48);
    result.set(chunk.storedBytes, offset);
  });
  result.set(await sha(result.subarray(0, dataOffset)), 64);
  signal.throwIfAborted();
  return result;
}

export async function readPortraitParts(parts, {signal, maxBytes = LIMITS.archive} = {}) {
  const splitHair = Object.hasOwn(parts ?? {}, 'hair');
  const selectedRoles = splitHair ? roles : commonRoles;
  need(isPortraitParts(parts) && Object.keys(parts).length === selectedRoles.length, 'expected queen and makeup, with optional hair');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > LIMITS.archive) throw new RangeError('Invalid archive byte limit');
  const controller = new AbortController();
  const current = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  let archiveBytes = 0;
  function consumeBytes(bytes) {
    current.throwIfAborted();
    archiveBytes += bytes;
    if (archiveBytes > maxBytes) {
      const error = new RangeError('Queen portrait parts: download exceeds size limit');
      controller.abort(error);
      throw error;
    }
  }
  try {
    const options = {signal: current, maxBytes, consumeBytes};
    const loaded = await Promise.all([readQueenPart(parts, options),
      ...selectedRoles.slice(1).map(role => readPart(parts[role], role, options))]);
    const [queen, natural, hair] = loaded;
    const baseSha256 = queen.header.archiveSha256, cut = hair?.header.cut;
    need(loaded.every(part => part.header.archiveSha256 === baseSha256), 'parts belong to different portraits');
    const {queenSha256} = queen;
    if (natural.makeup) await validateSharedMakeup(natural.makeup, queenSha256, current);
    const expressions = cut?.expressionChunks ?? [];
    const replacesShared = new Set([cut?.basis, ...expressions]);
    const chunks = [];
    for (const part of loaded) {
      for (const [i, index] of part.header.indices.entries()) {
        if (part === hair && replacesShared.has(index)) continue;
        need(!chunks[index], 'duplicate portrait chunk');
        const chunk = part.chunks[i];
        need(chunk.kind !== K.manifest && (index !== 0 || chunk.kind === K.binary), 'invalid portrait chunk');
        chunks[index] = index === 0 ? {...chunk, kind: K.manifest} : chunk;
      }
    }
    need(chunks[0] && Array.from(chunks).every(Boolean) && chunks[0].logicalByteLength <= 8 * 1024 * 1024,
      'missing portrait chunk or oversized manifest');
    const manifestBytes = queen.manifestBytes && chunks[0].storedBytes === queen.chunks[0].storedBytes
      ? queen.manifestBytes : await decodeQueenContainerChunkV2(chunks[0], current);
    const doc = JSON.parse(decoder.decode(manifestBytes));
    const frontHair = hair?.frontHair;
    if (frontHair) {
      need(doc.body?.version === 1 && Array.isArray(doc.body.size) &&
        new Set(frontHair.map(lock => lock.id)).size === frontHair.length &&
        frontHair.reduce((pixels, {rect}) => pixels + rect[2] * rect[3], 0) <= 512 * 1024 &&
        frontHair.every(({contact}) => contact[0] < doc.body.size[0] &&
          contact[1] < doc.body.size[1]), 'front hair incompatible with body foundation');
      validateFrontHairContacts(frontHair, doc.body.rig);
    }
    const rotation = cut?.observedHead;
    const extra = rotation === undefined ? [] : cutRotationChunks(rotation);
    const baseCount = chunks.length - extra.length;
    if (rotation !== undefined) {
      need(doc.headVersion === 5 && !doc.observedHead && extra.every((index, i) =>
        index === baseCount + i && chunks[index]?.kind === K.binary), 'rotation must extend a compatible haircut');
    }
    const expected = partitionPortraitChunks(doc, baseCount, splitHair);
    expected.hair.push(...extra);
    for (const part of loaded) {
      const indices = part.header.indices.filter(index => part !== hair || !replacesShared.has(index));
      const assigned = expected[part.header.role];
      need(indices.length === assigned.length && indices.every((n, i) => n === assigned[i]), 'chunk in wrong part');
    }
    if (cut) {
      if (cut.basis !== null) {
        const replacement = hair.chunks[hair.header.indices.indexOf(cut.basis)];
        need(cut.basis === doc.geometry.basis && replacement?.kind === K.binary, 'invalid cut surface');
        chunks[cut.basis] = replacement;
      }
      // A haircut may expose skin around an eyelid that the shared expression
      // photograph still covers with the old lock or its shadow.
      for (const index of expressions) {
        const chart = doc.images.expressions.find(entry => entry.image === index);
        const replacement = hair.chunks[hair.header.indices.indexOf(index)];
        need(chart && expected.makeup.includes(index) && replacement?.kind === K.webp &&
          replacement.codec === C.raw, 'invalid haircut expression replacement');
        const size = readEncodedImageDimensions(await decodeQueenContainerChunkV2(replacement, current), 'image/webp');
        need(size.width === chart.size[0] && size.height === chart.size[1], 'haircut expression dimensions differ');
        chunks[index] = replacement;
      }
      installCutManifest(doc, chunks, cut);
      if (rotation !== undefined) {
        doc.headVersion = 6;
        doc.observedHead = rotation;
      }
      const storedBytes = encoder.encode(JSON.stringify(doc));
      chunks[0] = {...chunks[0], codec: C.raw, storedBytes, logicalByteLength: storedBytes.length,
        logicalSha256: await sha(storedBytes)};
    }
    const bytes = await assemble(chunks, current);
    need(hex(await sha(bytes)) === (cut?.assembledSha256 ?? baseSha256), 'assembled archive digest mismatch');
    let makeup;
    if (natural.makeup) {
      const {descriptor, bytes} = natural.makeup;
      // The raw chunk is a view. Keep only the style pack after assembly, not
      // the complete natural part containing the already uploaded photographs.
      makeup = {bytes:bytes.byteLength===bytes.buffer.byteLength?bytes:bytes.slice(), queenSha256, naturalSha256:hex(await sha(natural.bytes)), looks: descriptor.looks,
        haircutDigests: cut ? haircutChartDigests(doc, chunks, [...expected.hair, ...expressions]) : new Map()};
    }
    current.throwIfAborted();
    return {bytes, queenSha256, archiveBytes, assembledSha256: cut?.assembledSha256 ?? baseSha256,
      independentCut: Boolean(cut), makeup, frontHair};
  } finally {
    controller.abort();
  }
}
