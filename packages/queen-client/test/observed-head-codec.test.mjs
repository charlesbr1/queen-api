import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeObservedHead, encodeObservedHead} from '../src/head/stable-appearance/observed-head-codec.mjs';
import {canonicalObservedData, observedHeadDataDigest, deriveObservedHeadBindings, verifyObservedHeadBindings, defaultObservedHeadOptions} from '../src/head/stable-appearance/observed-head-bindings.mjs';
import {compileObservedHeadFields} from '../src/head/stable-appearance/observed-head-fields.mjs';
import {compileObservedHeadPhotographs} from '../src/head/stable-appearance/observed-head-photographs.mjs';

async function fixture() {
  const image = Uint8Array.of(2, 3, 4, 5), media = [{textureId: 0, image}], evidenceSha256 = 'a'.repeat(64);
  const decoded = {manifest: {size: [8, 8], vertices: 4, nodes: [[0, 0]], calibration: {requestedDegreesPerUnit: {yaw: 16, pitch: 9}},
    motionRig: {surfaceDepth: {gain: 1, evidenceSha256}, landmarks: [[.1, .2, .3]], evidenceSha256}, mouthBank: {},
    hairAppearance: {gain: 1, evidenceSha256}, faceAppearance: {gain: .5, evidenceSha256}, hairVolume: {fiberRegistration: {}, evidenceSha256}},
    geometry: {reference: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1), indices: Uint32Array.of(0, 1, 2, 0, 2, 3), surfaceBasis: new Float64Array(12)},
    media, hairAppearance: {media}, faceAppearance: {media}, hairVolume: {media, rim: {pixels: new Uint8Array(64)}, fiber: {pixels: new Uint8Array(128), fields: new Float32Array(32)}}};
  const bindingOptions = defaultObservedHeadOptions(decoded.manifest), bindings = await deriveObservedHeadBindings(decoded, bindingOptions);
  const fields = {kind: 'observed-head-fields-v1', coordinateConvention: 'normalized-projected-head-xy-before-roll', vertexCount: 4, bindings: bindings.geometryBindings,
    nodes: [{support: {kind: 'quadrant-c1-saturated-product-v1', yawSign: 1, pitchSign: 1, yawFull: 1, pitchFull: 1}, fields: [{layer: 'front-hair', indices: Uint16Array.of(2), xy: Float32Array.of(-.01, -.01)}]}]};
  const fieldsSha256 = await observedHeadDataDigest(fields);
  const photographs = {kind: 'observed-head-photographs-v2', bindings: bindings.geometryBindings, fieldsSha256, materialSha256: bindings.materialSha256,
    patches: [{nodeIndex: 0, layer: 'joint-front-skin-hair', sourceSha256: 'b'.repeat(64), provenanceSha256: 'c'.repeat(64), transportSha256: fieldsSha256,
      chartSize: [8, 8], crop: [2, 2, 2, 2], encoding: 'rgba8-premultiplied-srgb', pixels: Uint8Array.from([20, 30, 40, 255, 20, 30, 40, 255, 20, 30, 40, 255, 20, 30, 40, 255]),
      sampling: {kind: 'reference-chart-v1'}, coverageRole: 'observed-material-confidence-not-output-alpha', composite: 'rgb-over-preserve-existing-coverage-v1'}]};
  decoded.observedHead = {kind: 'observed-head-corrections-v1', fields, photographs, bindingOptions};
  return decoded;
}
function serial(head) {
  const chunks = [], add = bytes => {chunks.push(bytes.slice()); return chunks.length - 1;};
  const encoded = encodeObservedHead(head, {vertexCount: 4, add, encodeArray: a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)});
  const read = {vertexCount: 4, chartSize: [8, 8], array: async (id, count, Type) => {assert.equal(chunks[id].length, count * Type.BYTES_PER_ELEMENT); return new Type(chunks[id].slice().buffer);}, binary: async (id, size) => {assert.equal(chunks[id].length, size); return chunks[id].slice();}};
  return {encoded, read};
}
test('flat head corrections round-trip exact cropped pixels and sparse data, with independent bindings', async () => {
  const d = await fixture(), {encoded, read} = serial(d.observedHead), output = await decodeObservedHead(encoded, read);
  assert.equal(canonicalObservedData(output), canonicalObservedData(d.observedHead));
  d.observedHead = output;
  const verified = await verifyObservedHeadBindings(d);
  compileObservedHeadFields(output.fields, 4, verified.geometryBindings);
  compileObservedHeadPhotographs(output.photographs, {...verified, expectedBindings: verified.geometryBindings, nodeCount: 1, chartSize: [8, 8]});
});
test('geometry-only head round-trips sparse corrections without image payload reads',async()=>{
 const d=await fixture();d.observedHead.photographs.kind='observed-head-no-photographs-v1';d.observedHead.photographs.patches=[];
 const {encoded,read}=serial(d.observedHead);
 const output=await decodeObservedHead(encoded,{...read,binary:async()=>assert.fail('Geometry-only head must not read image payloads')});
 assert.equal(canonicalObservedData(output),canonicalObservedData(d.observedHead));
 const verified=await verifyObservedHeadBindings({...d,observedHead:output});
 const fields=compileObservedHeadFields(output.fields,4,verified.geometryBindings);
 const front=new Float32Array(8),rear=new Float32Array(8);fields.apply(front,rear,1,1);
 assert.ok(front[4]<0);assert.equal(compileObservedHeadPhotographs(output.photographs,{...verified,expectedBindings:verified.geometryBindings,nodeCount:1,chartSize:[8,8]}),null);
 const bad=structuredClone(encoded);bad.photographs.kind='observed-head-photographs-v2';
 await assert.rejects(()=>decodeObservedHead(bad,read),/photo count/);
});
test('native coverage round-trips alpha separately from confidence and refuses malformed payload lengths', async () => {
  const d=await fixture(),p=d.observedHead.photographs.patches[0];
  const pixels=new Uint8Array(4*4*4),confidence=new Uint8Array(4*4);
  pixels.set([80,40,20,255],5*4);confidence[5]=190;confidence[6]=220;
  p.nativeHairCoverage={kind:'native-observed-hair-coverage-v1',sourceSha256:p.sourceSha256,matteSha256:'d'.repeat(64),reviewSha256:'e'.repeat(64),crop:[0,0,4,4],pixels,confidence};
  const {encoded,read}=serial(d.observedHead),result=await decodeObservedHead(encoded,read);
  assert.deepEqual(result.photographs.patches[0].nativeHairCoverage,p.nativeHairCoverage);
  encoded.photographs.patches[0].nativeHairCoverage.confidence.bytes++;
  await assert.rejects(()=>decodeObservedHead(encoded,read),/coverage payload dimensions/);
});
test('foreign geometry, final materials, controls and kernel cannot borrow a correction', async () => {
  for (const mutate of [d => d.geometry.reference[0] = .01, d => d.geometry.surfaceBasis[2] = .01,
    d => d.manifest.motionRig.surfaceDepth.gain = .99, d => d.manifest.calibration.requestedDegreesPerUnit.yaw = 15,
    d => d.manifest.faceAppearance.gain = .6, d => d.media[0].image[0]++, d => d.hairVolume.fiber.pixels[0]++,
    d => d.observedHead.fields.bindings.modelSha256 = 'f'.repeat(64), d => d.observedHead.fields.nodes[0].fields[0].xy[0] = -.02]) {
    const d = await fixture(); mutate(d); await assert.rejects(() => verifyObservedHeadBindings(d), /binding differs/);
  }
});
test('provenance labels are separate from effective data, while unknown new kernel inputs remain bound', async () => {
  const d = await fixture(); d.manifest.motionRig.evidenceSha256 = 'd'.repeat(64); d.manifest.motionRig.surfaceDepth.evidenceSha256 = 'e'.repeat(64); d.manifest.hairAppearance.evidenceSha256 = 'd'.repeat(64);
  await verifyObservedHeadBindings(d);
  d.manifest.motionRig.futureNumericControl = .1;
  await assert.rejects(() => verifyObservedHeadBindings(d), /calibrationSha256/);
  const nested = await fixture(); nested.manifest.motionRig.surfaceDepth.futureNumericControl = .1;
  await assert.rejects(() => verifyObservedHeadBindings(nested), /calibrationSha256/);
});
test('actual renderer option overrides cannot silently use a fit from other options', async () => {
  const d = await fixture(), options = structuredClone(d.observedHead.bindingOptions);
  options.surfaceOptions.volumetricSpeech = false;
  await assert.rejects(() => verifyObservedHeadBindings(d, options), /render options/);
  options.surfaceOptions.surprise = true;
  await assert.rejects(() => verifyObservedHeadBindings(d, options), /Unknown or missing/);
});
test('invalid serialized counts, crops, fields and unbounded map sizes fail before payload reads', async () => {
  for (const mutate of [h => h.fields.vertexCount++, h => h.fields.nodes[0].fields[0].indices.count = 1e9,
    h => h.fields.nodes[0].fields[0].xy.type = 'url', h => h.fields.nodes[0].fields[0].indices.path = '/local.bin',
    h => h.photographs.patches[0].crop[2] = 1e9, h => h.photographs.patches[0].pixels.bytes++,
    h => h.photographs.patches[0].sampling = {kind: 'paired-reference-transport-v1', coordinateConvention: 'normalized-reference-uv-displacement', originPixelCenter: [.5, .5], spacingPixels: [1, 1], size: [1e9, 2], encoding: 'rg32f-le', values: {type: 'f32le', count: 4e9, chunk: 0}}]) {
    const d = await fixture(), {encoded, read} = serial(d.observedHead); mutate(encoded);
    // Earlier valid fields may be read; the malformed payload itself must
    // never allocate or invoke a reader with an attacker-controlled count.
    const checked = {...read, array: async (id, count, Type) => {assert.ok(count <= 8); return read.array(id, count, Type);}, binary: async (id, size) => {assert.ok(size <= 16); return read.binary(id, size);}};
    await assert.rejects(() => decodeObservedHead(encoded, checked));
  }
});
test('canonical binding refuses getters, missing array values and nonfinite values', () => {
  assert.throws(() => canonicalObservedData({get a() {assert.fail('Getter must not execute');}}));
  assert.throws(() => canonicalObservedData([, 1]));
  assert.throws(() => canonicalObservedData({a: NaN}));
  const array = [0]; Object.defineProperty(array, '0', {get() {assert.fail('Array getter must not execute');}});
  assert.throws(() => canonicalObservedData(array), /Non-data observed array/);
  const typed = Float32Array.of(.1); Object.defineProperty(typed, 'constructor', {get() {assert.fail('Constructor getter must not execute');}});
  assert.throws(() => canonicalObservedData(typed), /Non-data observed typed array/);
  assert.equal(canonicalObservedData({b: 2, a: 1}), canonicalObservedData({a: 1, b: 2}));
});

test('six explicit support sites round-trip and bind photographs to the axial weight',async()=>{
  const d=await fixture(),h=d.observedHead,original=h.fields.nodes[0];
  h.fields.nodes=[[-1,-1],[-1,1],[1,-1],[1,1]].map(([yawSign,pitchSign])=>({...structuredClone(original),support:{kind:'quadrant-c1-saturated-product-v1',yawSign,pitchSign,yawFull:1,pitchFull:1}}));
  for(const yawSign of[-1,1])h.fields.nodes.push({...structuredClone(original),support:{kind:'yaw-axis-c1-bridge-v1',yawSign,yawFull:.8,pitchNegativeFull:1,pitchPositiveFull:1}});
  h.photographs.fieldsSha256=await observedHeadDataDigest(h.fields);h.photographs.patches[0].transportSha256=h.photographs.fieldsSha256;h.photographs.patches[0].nodeIndex=4;
  const{encoded,read}=serial(h),output=await decodeObservedHead(encoded,read);assert.equal(canonicalObservedData(output),canonicalObservedData(h));
  const verified=await verifyObservedHeadBindings({...d,observedHead:output}),fields=compileObservedHeadFields(output.fields,4,verified.geometryBindings),photos=compileObservedHeadPhotographs(output.photographs,{...verified,expectedBindings:verified.geometryBindings,nodeCount:6,chartSize:[8,8]});
  fields.apply(new Float32Array(8),new Float32Array(8),-.8,0);assert.equal(photos.setWeights(fields.weights)[0],1);
  fields.apply(new Float32Array(8),new Float32Array(8),-1,-1);assert.equal(photos.setWeights(fields.weights)[0],0);
  h.photographs.patches[0].support={...h.fields.nodes[4].support,kind:'yaw-residual-c1-site-v1',pitchCenter:.2};
  const measuredSerial=serial(h),measuredOutput=await decodeObservedHead(measuredSerial.encoded,measuredSerial.read);
  assert.equal(canonicalObservedData(measuredOutput),canonicalObservedData(h));
  const measuredPhotos=compileObservedHeadPhotographs(measuredOutput.photographs,{...verified,expectedBindings:verified.geometryBindings,nodeCount:6,nodeSupports:h.fields.nodes.map(n=>n.support),chartSize:[8,8]});
  fields.apply(new Float32Array(8),new Float32Array(8),-.8,.2);const geometryWeight=fields.weights[4];assert.ok(geometryWeight<1);assert.equal(measuredPhotos.setWeights(fields.weights,-.8,.2)[0],1);assert.equal(fields.weights[4],geometryWeight);
  const broken=structuredClone(encoded);broken.fields.nodes[4].support.pitchNegativeFull=.9;let reads=0;
  await assert.rejects(()=>decodeObservedHead(broken,{...read,array:async()=>{reads++;assert.fail('Invalid stencil must fail before payload read');}}),/exact two quadrant bounds/);assert.equal(reads,0);
});

test('coverage partition round-trips acquired sites while existing photo and geometry weights stay unchanged',async()=>{
 const d=await fixture(),h=d.observedHead,original=h.fields.nodes[0];
 const supports=[{kind:'quadrant-c1-saturated-product-v1',yawSign:1,pitchSign:1,yawFull:.97,pitchFull:.6},{kind:'quadrant-c1-saturated-product-v1',yawSign:1,pitchSign:-1,yawFull:.65,pitchFull:.7},{kind:'yaw-axis-c1-bridge-v1',yawSign:1,yawFull:1,pitchNegativeFull:.7,pitchPositiveFull:.6}];
 h.fields.nodes=supports.map(s=>({...structuredClone(original),support:s}));
 h.photographs.fieldsSha256=await observedHeadDataDigest(h.fields);const originalPhoto=h.photographs.patches[0];
 h.photographs.patches=supports.map((s,nodeIndex)=>{const site={...s,kind:'yaw-residual-c1-site-v1',pitchCenter:-.25},pixels=new Uint8Array(64),confidence=new Uint8Array(16);pixels.set([40,20,10,255],20);confidence[5]=255;confidence[6]=255;return{...structuredClone(originalPhoto),nodeIndex,transportSha256:h.photographs.fieldsSha256,...(nodeIndex===2?{support:site}:{}),nativeHairCoverage:{kind:'native-observed-hair-coverage-partition-v2',sourceSha256:originalPhoto.sourceSha256,matteSha256:'d'.repeat(64),reviewSha256:'e'.repeat(64),crop:[1,1,4,4],pixels,confidence,support:nodeIndex===2?{...site,kind:'yaw-bridge-c1-site-v1'}:{...s}}};});
 const packed=serial(h),decoded=await decodeObservedHead(packed.encoded,packed.read);assert.equal(canonicalObservedData(decoded),canonicalObservedData(h));
 const verified=await verifyObservedHeadBindings({...d,observedHead:decoded}),photos=compileObservedHeadPhotographs(decoded.photographs,{...verified,expectedBindings:verified.geometryBindings,nodeCount:3,nodeSupports:supports,chartSize:[8,8]});
 const originalWeights=Float64Array.of(0,0,1),copy=originalWeights.slice();photos.setWeights(originalWeights,1,0);assert.deepEqual(originalWeights,copy);assert.equal(photos.weights[0],0);assert.ok(photos.weights[2]<1);assert.ok(photos.coverageWeights[0]>0);assert.ok(Math.abs(photos.coverageWeights.reduce((a,b)=>a+b,0)-1)<1e-7);
 for(const p of decoded.photographs.patches)assert.deepEqual(p.pixels,originalPhoto.pixels);
});

test('native confidence transport retains independent validity bytes through codec', async () => {
  const d=await fixture(),p=d.observedHead.photographs.patches[0];
  p.sampling={kind:'paired-native-confidence-transport-v2',coordinateConvention:'normalized-reference-uv-displacement',encoding:'rg32f-le',originPixelCenter:[2.5,2.5],spacingPixels:[1,1],size:[2,2],values:new Float32Array(8),nativeDomain:{kind:'native-observed-sampling-domain-v1',sourceSha256:p.sourceSha256,reviewSha256:'d'.repeat(64),crop:[...p.crop],encoding:'u8-validity',pixels:new Uint8Array(4).fill(255)}};
  const {encoded,read}=serial(d.observedHead),result=await decodeObservedHead(encoded,read);
  assert.deepEqual(result.photographs.patches[0].sampling,p.sampling);
  encoded.photographs.patches[0].sampling.nativeDomain.sourceSha256='f'.repeat(64);
  await assert.rejects(()=>decodeObservedHead(encoded,read),/domain/);
});
