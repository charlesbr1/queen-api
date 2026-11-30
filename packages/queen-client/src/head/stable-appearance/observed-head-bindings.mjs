import {OBSERVED_HEAD_BUILD_IDENTITY} from './observed-head-build-identity.mjs';
import {resolvePortraitRefinements} from './portrait-refinements.mjs';

export function exactObservedObject(value, keys, label) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError(`Invalid ${label}`);
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(k => !keys.includes(k)) || keys.some(k => !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k) ?? {}, 'value'))) throw new TypeError(`Unknown or missing ${label} field`);
}

/** Deterministic data identity; accessors, undefined and nonfinite values fail. */
export function canonicalObservedData(value) {
  function data(v) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const types = [Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Float32Array, Float64Array];
      const Type = types.find(t => Object.getPrototypeOf(v) === t.prototype);
      if (!Type || Reflect.ownKeys(v).length !== v.length) throw new TypeError('Non-data observed typed array');
      if (!v.every(Number.isFinite)) throw new TypeError('Non-data observed typed array');
      return {type: Type.name, values: Array.from(v)};
    }
    if (Array.isArray(v)) {
      if (Object.getPrototypeOf(v) !== Array.prototype || Reflect.ownKeys(v).length !== v.length + 1) throw new TypeError('Non-data observed array');
      return Array.from({length: v.length}, (_, i) => {
        const property = Object.getOwnPropertyDescriptor(v, String(i));
        if (!property || !Object.hasOwn(property, 'value')) throw new TypeError('Non-data observed array');
        return data(property.value);
      });
    }
    if (!v || typeof v !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(v))) throw new TypeError('Non-data observed head binding');
    const keys = Reflect.ownKeys(v);
    if (keys.some(k => typeof k !== 'string' || !Object.hasOwn(Object.getOwnPropertyDescriptor(v, k), 'value'))) throw new TypeError('Non-data observed head binding');
    return Object.fromEntries(keys.sort().map(k => [k, data(v[k])]));
  }
  return JSON.stringify(data(value));
}
const text = value => new TextEncoder().encode(canonicalObservedData(value));
export async function observedHeadDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}
export const observedHeadDataDigest = value => observedHeadDigest(text(value));

export function defaultObservedHeadOptions(m) {
  const depth = !!m.motionRig?.surfaceDepth, speech = !!(depth && m.mouthBank), hair = !!m.hairVolume?.fiberRegistration;
  const portraitRefinements = resolvePortraitRefinements(undefined, depth);
  return {
    surfaceOptions: {independentAxes: depth, volumetricSpeech: speech, roundedSpeech: speech, lowerFaceVolume: speech, expressiveBrows: depth, portraitRefinements},
    materialOptions: {hairRelief: hair, hairRegistration: hair, portraitRefinements}
  };
}
export function validateObservedHeadOptions(value) {
  exactObservedObject(value, ['surfaceOptions', 'materialOptions'], 'observed head options');
  exactObservedObject(value.surfaceOptions, ['independentAxes', 'volumetricSpeech', 'roundedSpeech', 'lowerFaceVolume', 'expressiveBrows', 'portraitRefinements'], 'observed surface options');
  exactObservedObject(value.materialOptions, ['hairRelief', 'hairRegistration', 'portraitRefinements'], 'observed material options');
  for (const options of [value.surfaceOptions, value.materialOptions]) {
    exactObservedObject(options.portraitRefinements, ['volume', 'tissue', 'oralSpace', 'hairEdges'], 'observed portrait refinements');
    for (const [key, v] of Object.entries(options)) {
      if (key === 'portraitRefinements') {if (Object.values(v).some(x => typeof x !== 'boolean')) throw new TypeError('Invalid observed refinement option');}
      else if (typeof v !== 'boolean') throw new TypeError('Invalid observed head option');
    }
  }
  return value;
}

export async function observedHeadMeshDigest(geometry) {
  const {reference, indices} = geometry;
  if (!(reference instanceof Float32Array) || !(indices instanceof Uint32Array) || reference.length % 2) throw new TypeError('Invalid observed binding mesh');
  const bytes = new Uint8Array(8 + reference.byteLength + indices.byteLength), v = new DataView(bytes.buffer);
  v.setUint32(0, reference.length / 2, true); v.setUint32(4, indices.length, true);
  reference.forEach((x, i) => v.setFloat32(8 + i * 4, x, true));
  indices.forEach((x, i) => v.setUint32(8 + reference.byteLength + i * 4, x, true));
  return observedHeadDigest(bytes);
}

// Only provenance labels are omitted. Every numeric/control/model property,
// including unrecognized future data, remains bound. The authoring receipt
// separately binds complete provenance; a new oral receipt cannot alter head
// geometry simply by changing a label which the projection kernel never reads.
function effectiveMotionRig(motionRig) {
  const value = structuredClone(motionRig);
  delete value.evidenceSha256;
  if (value.surfaceDepth) delete value.surfaceDepth.evidenceSha256;
  return value;
}
function effectiveMaterial(descriptor) {
  const value = structuredClone(descriptor);
  delete value.evidenceSha256;
  return value;
}
export async function deriveObservedHeadGeometryBindings(decoded, surfaceOptions) {
  const m = decoded.manifest, g = decoded.geometry;
  return {
    meshSha256: await observedHeadMeshDigest(g),
    modelSha256: OBSERVED_HEAD_BUILD_IDENTITY.geometry,
    calibrationSha256: await observedHeadDataDigest({kind: 'observed-head-effective-calibration-v1', calibration: m.calibration,
      motionRig: effectiveMotionRig(m.motionRig), nodes: m.nodes,
      ...(g.surfaceBasis ? {surfaceBasis: g.surfaceBasis} : {target: g.target}), options: surfaceOptions})
  };
}
async function observedHeadMaterialInputs(decoded, materialOptions, verifiedDigests) {
  const digest = bytes => verifiedDigests?.get(bytes) ?? observedHeadDigest(bytes);
  async function media(entries) {
    return Promise.all(entries.map(async e => ({image: await digest(e.image),
      textureId: e.textureId, size: e.size ?? decoded.manifest.size,
      regions: e.regions ?? [{source: [0, 0, ...(e.size ?? decoded.manifest.size)], destination: [0, 0]}]})));
  }
  const m = decoded.manifest;
  return {kind: 'observed-head-effective-materials-v1',
    size: m.size, options: materialOptions, portrait: await media(decoded.media),
    hair: {descriptor: effectiveMaterial(m.hairAppearance), media: await media(decoded.hairAppearance.media)},
    face: {descriptor: effectiveMaterial(m.faceAppearance), media: await media(decoded.faceAppearance.media)},
    volume: {descriptor: effectiveMaterial(m.hairVolume), media: await media(decoded.hairVolume.media)},
    rim: await digest(decoded.hairVolume.rim.pixels), fiber: await digest(decoded.hairVolume.fiber.pixels),
    fiberFields: decoded.hairVolume.fiber.fields};
}
const materialDigest = (inputs, modelSha256 = OBSERVED_HEAD_BUILD_IDENTITY.material) =>
  observedHeadDataDigest({...inputs, modelSha256});

export async function deriveObservedHeadMaterialBinding(decoded, materialOptions) {
  return materialDigest(await observedHeadMaterialInputs(decoded, materialOptions));
}
export async function deriveObservedHeadBindings(decoded, options) {
  validateObservedHeadOptions(options);
  return {geometryBindings: await deriveObservedHeadGeometryBindings(decoded, options.surfaceOptions),
    fieldsSha256: decoded.observedHead ? await observedHeadDataDigest(decoded.observedHead.fields) : null,
    materialSha256: await deriveObservedHeadMaterialBinding(decoded, options.materialOptions)};
}
export function assertObservedHeadRenderOptions(head, options) {
  exactObservedObject(head, ['kind', 'fields', 'photographs', 'bindingOptions'], 'observed head correction');
  if (head.kind !== 'observed-head-corrections-v1') throw new TypeError('Unknown observed head correction');
  validateObservedHeadOptions(head.bindingOptions); validateObservedHeadOptions(options);
  if (canonicalObservedData(options) !== canonicalObservedData(head.bindingOptions)) throw new RangeError('Observed head render options differ from fitted options');
}

export async function verifyObservedHeadBindings(decoded, options = decoded.observedHead?.bindingOptions, verifiedDigests) {
  const head = decoded.observedHead;
  if (!head) return null;
  assertObservedHeadRenderOptions(head, options);
  const geometryBindings = await deriveObservedHeadGeometryBindings(decoded, options.surfaceOptions);
  for (const key of ['meshSha256', 'modelSha256', 'calibrationSha256']) if (head.fields.bindings[key] !== geometryBindings[key] || head.photographs.bindings[key] !== geometryBindings[key]) throw new RangeError(`Observed head binding differs: ${key}`);
  const fieldsSha256 = await observedHeadDataDigest(head.fields);
  if (head.photographs.fieldsSha256 !== fieldsSha256) throw new RangeError('Observed photograph field/material binding differs');
  const inputs = await observedHeadMaterialInputs(decoded, options.materialOptions, verifiedDigests);
  const expected = head.photographs.materialSha256;
  const compatibleModel = OBSERVED_HEAD_BUILD_IDENTITY.compatibleMaterial;
  if (expected !== await materialDigest(inputs) &&
      (!compatibleModel || expected !== await materialDigest(inputs, compatibleModel))) {
    throw new RangeError('Observed photograph field/material binding differs');
  }
  return {geometryBindings, fieldsSha256, materialSha256: expected};
}
