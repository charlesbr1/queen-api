import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {readObservedHeadInput, validateObservedHeadBase} from '../lib/portrait-build/observed-head-input.mjs';
import {defaultObservedHeadOptions, observedHeadDataDigest} from '../../../packages/queen-client/src/head/stable-appearance/observed-head-bindings.mjs';
import {encodeObservedHead} from '../../../packages/queen-client/src/head/stable-appearance/observed-head-codec.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');

// Synthetic byte records exercise lineage, not image quality or a tool signature.
async function fixture(t, changes = {}) {
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'observed-head-input-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const refs = {};
  async function bytes(name, data) {
    const file = path.join(dir, name), content = Buffer.from(data);
    await fs.writeFile(file, content);
    return {path: file, sha256: hash(content), bytes: content.length};
  }
  async function json(name, data) {
    changes[name]?.(data, refs);
    return refs[name] = await bytes(name + '.json', JSON.stringify(data));
  }
  for (const name of ['original', 'approved', 'guide', 'reference', 'native', 'normalized', 'orientation', 'prompt', 'anatomy']) {
    refs[name] = await bytes(name + '.bin', 'synthetic ' + name);
  }
  if (changes.nativeApproved) refs.approved = refs.original;
  const composition = await json('composition', {schema: 'queen.assisted-local-base-composition.v1', source: refs.original, output: refs.approved});
  const approval = await json('approval', changes.nativeApproved ? {status:'user_approved',approvedAt:'2026-10-08T22:20:47.025773+00:00',original:refs.original.path,sha256:refs.original.sha256,width:1792,height:2304,nativeBytesUnmodified:true} : {schema: 'queen.assisted-base-approval.v1', original: refs.original, approvedBase: refs.approved,
    composition, baseApproved: true, posesAuthorized: true, fullPortraitConfirmationPending: false, fullPortraitUserReply: 'Approved complete base.'});
  const preparationReceipt = await json('preparationReceipt', {schema: 'queen.head.photo-preparation.v1', inputs: {input: refs.approved},
    outputs: {neutralGrayGuide: refs.guide}, gatePass: true, sourceRgbUnchanged: true, targetPackUsed: false, generationRun: false});
  const preparation = await json('preparation', {schema: changes.nativeApproved ? 'queen.native-approved-base-preparation.v1' : 'queen.assisted-approved-base-preparation.v1', originalSource: refs.original,
    baseApproval: approval, preparation: preparationReceipt, neutralGrayGuide: refs.guide});
  const normal = (source, output) => ({schema: 'queen.assisted-photo-normalization.v1', operation: 'square-lanczos-to-768-v1',
    source, output, originalPreserved: true, creativeRetouch: false});
  const referenceNormalization = await json('referenceNormalization', normal(refs.guide, refs.reference));
  const originalOutputReceipt = changes.withOriginalOutput ? await json('originalOutputReceipt', {
    kind: 'queen.builtin-imagegen-native-output.v1', tool: 'built-in image_gen', nativeBytesPreserved: true, ...refs.native}) : null;
  const generation = await json('generation', {schema: 'queen.assistant-imagegen-output.v1', backend: 'built-in image_gen', image: refs.native,
    ...(originalOutputReceipt ? {originalOutputReceipt} : {})});
  const normalization = await json('normalization', normal(refs.native, refs.normalized));
  const originalAcquisitionRequest = changes.withOriginalRequest ? await json('originalAcquisitionRequest', {
    kind: 'queen.additional-native-head-pose-request.v1', tool: 'built-in image_gen', prompt: 'synthetic prompt',
    references: [refs.guide, refs.orientation]}) : null;
  const commonRequest = {backend: 'built-in image_gen', sourcePhotoSha256: refs.original.sha256,
    approvedBaseSha256: refs.approved.sha256, baseApproval: approval, photoPreparation: preparation, promptSha256: refs.prompt.sha256};
  let editSource = refs.guide, parentImageEvidence;
  const parentAcquisitions = [];
  for (let i = 0; i < (changes.lineageDepth ?? 0); i++) {
    const native = await bytes(`parent-native-${i}.bin`, `synthetic parent native ${i}`), normalized = await bytes(`parent-normalized-${i}.bin`, `synthetic parent normalized ${i}`);
    const request = await json(`parentRequest-${i}`, {...commonRequest, id: `parent-${i}`, source: editSource,
      ...(parentImageEvidence ? {parentImageId: parentImageEvidence.id, parentImageEvidence,
        supportingReferences: [{role: 'identity-reference', source: refs.guide}], referencedImagePaths: [editSource.path, refs.guide.path]} : {})});
    const output = await json(`parentOutput-${i}`, {schema: 'queen.assistant-imagegen-output.v1', backend: 'built-in image_gen', image: native});
    const normalization = await json(`parentNormalization-${i}`, normal(native, normalized));
    parentImageEvidence = {id: `parent-${i}`, role: 'head-pose', request, prompt: refs.prompt, output, normalization, status: 'generated-unreviewed'};
    editSource = native;
    parentAcquisitions.unshift({requestSha256: request.sha256, generationSha256: output.sha256, promptSha256: refs.prompt.sha256,
      nativeSha256: native.sha256, requestOutputAssociation: 'agent-recorded'});
  }
  const request = await json('request', {...commonRequest, source: editSource, comparisonOnly: true,
    ...(originalAcquisitionRequest ? {originalAcquisitionRequest, recordedPromptTerminalNewline: false} : {}),
    ...(parentImageEvidence ? {parentImageId: parentImageEvidence.id, parentImageEvidence} : {}),
    supportingReferences: [...(parentImageEvidence ? [{role: 'identity-reference', source: refs.guide}] : []),
      {role: 'orientation-only-flawed-engine-not-anatomy', source: refs.orientation}],
    referencedImagePaths: [editSource.path, ...(parentImageEvidence ? [refs.guide.path] : []), refs.orientation.path]});
  const nativeMaterialInput=await json('nativeMaterialInput',{kind:'queen.observed-contact-photo-input.v1',sourceNormalized:refs.normalized,projection:refs.anatomy,canthalComparison:refs.anatomy});
  const nativeMaterial=await json('nativeMaterial',{kind:'queen.observed-contact-photo.v1',source:refs.normalized,input:nativeMaterialInput,tool:refs.anatomy,projection:refs.anatomy,canthalComparison:refs.anatomy,
    crop:[0,0,1,1],rgba:await bytes('native-material.rgba',[20,30,40,255]),rgbPolicy:'native-bilinear-sampling-premultiplication-only',productionAccepted:false});
  const roleReview = await json('roleReview', {kind: 'observed-head-source-review-v1', role: 'observed-head-material', decision: 'accepted-for-local-correction',
    anatomyReviewed: true, productionAccepted: false, referenceChartPreparation:nativeMaterial, baseRgbSha256: refs.reference.sha256, nativeSha256: refs.native.sha256, normalizedSha256: refs.normalized.sha256,
    requestSha256: request.sha256, promptSha256: refs.prompt.sha256, generationSha256: generation.sha256, requestOutputAssociation: 'agent-recorded',
    ...(parentAcquisitions.length ? {parentAcquisitions} : {}),
    promotion: {kind: 'comparison-to-local-correction-v1', requestSha256: request.sha256, scope: 'bounded-local-correction', evidence: refs.anatomy}});
  const bindings = {meshSha256: '1'.repeat(64), modelSha256: '2'.repeat(64), calibrationSha256: '3'.repeat(64)};
  const fields = {kind: 'observed-head-fields-v1', coordinateConvention: 'normalized-projected-head-xy-before-roll', vertexCount: 4, bindings,
    nodes: [{support: {kind: 'quadrant-c1-saturated-product-v1', yawSign: 1, pitchSign: 1, yawFull: 1, pitchFull: 1},
      fields: [{layer: 'front-hair', indices: Uint16Array.of(0), xy: Float32Array.of(.01, .01)}]}]};
  const fieldsSha256 = await observedHeadDataDigest(fields), pixels = Uint8Array.of(20, 30, 40, 255);
  const photographs = {kind: 'observed-head-photographs-v2', bindings, fieldsSha256, materialSha256: '4'.repeat(64),
    patches: [{nodeIndex: 0, layer: 'joint-front-skin-hair', sourceSha256: refs.normalized.sha256, provenanceSha256: roleReview.sha256,
      transportSha256: fieldsSha256, chartSize: [8, 8], crop: [0, 0, 1, 1], encoding: 'rgba8-premultiplied-srgb', pixels,
      sampling: {kind: 'reference-chart-v1'}, coverageRole: 'observed-material-confidence-not-output-alpha', composite: 'rgb-over-preserve-existing-coverage-v1'}]};
  const review = await json('review', {kind: 'observed-head-correction-review-v1', fieldsSha256, photographsSha256: await observedHeadDataDigest(photographs),
    scope: 'authoring-verified', localCorrectionReviewed: true, actualRendererForThisExactPayloadReviewed: false, productionAccepted: false});
  const xy = Buffer.alloc(8); xy.writeFloatLE(.01, 0); xy.writeFloatLE(.01, 4);
  const payloads = await Promise.all([bytes('indices.bin', [0, 0]), bytes('xy.bin', xy), bytes('crop.bin', pixels)]);
  const bindingOptions = defaultObservedHeadOptions({motionRig: {surfaceDepth: {}}, mouthBank: {}, hairVolume: {fiberRegistration: {}}});
  const corrections = {kind: 'observed-head-corrections-v1', bindingOptions,
    fields: {...fields, nodes: [{...fields.nodes[0], fields: [{layer: 'front-hair', indices: {type: 'u16le', count: 1, chunk: 0}, xy: {type: 'f32le', count: 2, chunk: 1}}]}]},
    photographs: {...photographs, patches: [{...photographs.patches[0], pixels: {chunk: 2, bytes: 4}}]}};
  const input = await json('input', {kind: 'observed-head-authoring-inputs-v1', baseRgbSha256: refs.reference.sha256,
    base: {original: refs.original, approved: refs.approved, approval, preparation, reference: refs.reference, referenceNormalization},
    corrections, payloads, sources: [{native: refs.native, normalized: refs.normalized, normalization, generation, request, prompt: refs.prompt, roleReview}], review});
  const options = {baseRgbSha256: refs.reference.sha256, sourcePhotoSha256: refs.original.sha256, vertexCount: 4, chartSize: [8, 8], replaySourcePhotometry:async request=>{assert.equal(request.kind,'queen.source-material-admission.v1');}};
  return {input, options, refs, bytes, json, read: () => readObservedHeadInput(input.path, options)};
}

test('approved base, normalization and explicit comparison promotion have complete file provenance', async t => {
  const f = await fixture(t), result = await f.read();
  const recorded = new Set(result.records.map(r => r.sha256));
  for (const name of ['original', 'approved', 'approval', 'composition', 'preparation', 'preparationReceipt', 'guide', 'reference', 'referenceNormalization',
    'native', 'normalized', 'normalization', 'generation', 'request', 'prompt', 'roleReview', 'orientation', 'anatomy', 'review']) {
    assert.ok(recorded.has(f.refs[name].sha256), 'missing bound evidence: ' + name);
  }
  assert.equal(result.records.length, new Set(result.records.map(r => r.path)).size);
  assert.deepEqual(result.corrections.photographs.patches[0].pixels, Uint8Array.of(20, 30, 40, 255));
});

test('native approved photograph retains its existing authority without a composed-base reply', async t => {
  const f=await fixture(t,{nativeApproved:true}),result=await f.read();
  assert.ok(result.records.some(r=>r.sha256===f.refs.approval.sha256));
  const input=JSON.parse(await fs.readFile(f.input.path));const baseOnly=await validateObservedHeadBase(input.base,f.options);
  assert.equal(baseOnly.guide.sha256,f.refs.guide.sha256);assert.ok(baseOnly.records.some(r=>r.sha256===f.refs.approval.sha256));
  assert.ok(!result.records.some(r=>r.sha256===f.refs.composition.sha256));
  for(const [key,value] of [['status','generated'],['original','/foreign.jpg'],['sha256','f'.repeat(64)],['nativeBytesUnmodified',false],['approvedAt','invalid']]){
    const bad=await fixture(t,{nativeApproved:true,approval:v=>v[key]=value});
    await assert.rejects(bad.read,/native approval differs/);
  }
  const detached=await fixture(t,{nativeApproved:true,preparationReceipt:(v,r)=>v.inputs.input=r.native});
  await assert.rejects(detached.read,/declared approved-base/);
});

test('historical native download approval binds unchanged sibling bytes without inventing approval time',async t=>{
  const legacy=(v,r)=>{
    for(const key of Object.keys(v))delete v[key];
    Object.assign(v,{file:path.basename(r.original.path),sha256:r.original.sha256,bytes:r.original.bytes,
      userApproved:true,approvedNote:'Original photograph approved.',width:1792,height:2304,format:'JPEG',
      operation:'Native JPEG downloaded unchanged; no crop, resize or re-encoding',retrievedAt:'2026-09-07T20:19:15Z'});
  };
  const f=await fixture(t,{nativeApproved:true,approval:legacy}),input=JSON.parse(await fs.readFile(f.input.path));
  const result=await validateObservedHeadBase(input.base,f.options);
  assert.ok(result.records.some(r=>r.sha256===f.refs.approval.sha256));
  assert.equal(JSON.parse(await fs.readFile(f.refs.approval.path)).approvedAt,undefined);
  for(const [key,value]of [['userApproved',false],['file','other.jpg'],['bytes',1],['sha256','f'.repeat(64)],
    ['operation','Retouched portrait'],['retrievedAt','invalid'],['status','rejected'],['nativeBytesUnmodified',false]]){
    const bad=await fixture(t,{nativeApproved:true,approval:(v,r)=>{legacy(v,r);v[key]=value;}});
    await assert.rejects(bad.read,/native approval differs/);
  }
  await fs.mkdir(path.join(path.dirname(f.refs.approval.path),'elsewhere'));
  const detached={...input.base,approval:await f.bytes('elsewhere/approval.json',await fs.readFile(f.refs.approval.path))};
  await assert.rejects(()=>validateObservedHeadBase(detached,f.options),/native approval differs/);
});

test('reference-chart material cannot bypass replay by omitting photometry metadata',async t=>{
  const missing=await fixture(t,{roleReview:value=>delete value.referenceChartPreparation});
  await assert.rejects(missing.read,/requires preparation provenance/);
  const f=await fixture(t),head=(await f.read()).corrections,original=JSON.parse(await fs.readFile(f.input.path));
  head.photographs.patches[0].pixels[0]++;
  const chunks=[],corrections=encodeObservedHead(head,{vertexCount:4,encodeArray:a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength),add:b=>{chunks.push(b.slice());return chunks.length-1;}});
  const payloads=await Promise.all(chunks.map((b,i)=>f.bytes('changed-native-'+i,b)));
  const review=await f.json('changed-native-review',{...JSON.parse(await fs.readFile(original.review.path)),photographsSha256:await observedHeadDataDigest(head.photographs)});
  const input=await f.json('changed-native-input',{...original,corrections,payloads,review});
  await assert.rejects(()=>readObservedHeadInput(input.path,f.options),/Native reference-chart material payload/);
});

test('declared record size bounds the actual file before hashing',async t=>{
  const f=await fixture(t),input=JSON.parse(await fs.readFile(f.input.path));
  const oversized=await f.bytes('oversized-native.bin',Buffer.alloc(1024*1024));
  input.sources[0].native={...oversized,bytes:1};
  const changed=await f.json('oversized-input',input);
  await assert.rejects(()=>readObservedHeadInput(changed.path,f.options),error=>error.code==='FILE_LIMIT');
});

test('observed JSON rejects invalid UTF-8 instead of replacing bytes',async t=>{
  const f=await fixture(t,{roleReview:role=>role.scope='before'}),input=JSON.parse(await fs.readFile(f.input.path));
  const raw=await fs.readFile(f.refs.roleReview.path),offset=raw.indexOf(Buffer.from('before'));assert(offset>=0);raw[offset]=255;
  input.sources[0].roleReview=await f.bytes('invalid-utf8-role.json',raw);
  const changed=await f.json('invalid-utf8-input',input);
  await assert.rejects(()=>readObservedHeadInput(changed.path,f.options),error=>error.code==='ERR_ENCODING_INVALID_ENCODED_DATA');
});

test('JSON declared size is bounded before any file check or read',async t=>{
  const f=await fixture(t,{roleReview:role=>role.nativeHairCoverage={path:'/must-not-read/missing.json',sha256:'0'.repeat(64),bytes:100*1024*1024*1024}});
  await assert.rejects(f.read,/Observed JSON resource limit/);
});

test('native hair alpha needs separate checked matte, preparation and pixel-confidence review', async t => {
  for(const failure of [null,'foreign-source','unreviewed-matte','changed-confidence']){
    const f=await fixture(t),loaded=await f.read(),original=JSON.parse(await fs.readFile(f.input.path)),head=loaded.corrections;
    const pixels=new Uint8Array(64),confidence=new Uint8Array(16);pixels.set([40,20,10,255],20);confidence[5]=200;confidence[6]=255;
    const pixelsRecord=await f.bytes('coverage.rgba',pixels),confidenceRecord=await f.bytes('coverage.u8',confidence);
    const matte=await f.json('coverageMatte',{kind:'queen.native-observed-hair-matte.v1',sourceNormalized:f.refs.normalized,sourceRgbEdited:false,nativeAlpha:f.refs.native,nativeRgba:f.refs.normalized});
    const prep=await f.json('coveragePrep',{kind:'queen.observed-hair-coverage.v1',source:failure==='foreign-source'?f.refs.original:f.refs.normalized,nativeMatte:matte,
      input:await f.json('nativeCoverageInput',{sourceNormalized:f.refs.normalized}),tool:f.refs.anatomy,nativeAlpha:f.refs.native,nativeRgba:f.refs.normalized,projection:f.refs.anatomy,canthalComparison:f.refs.anatomy,
      pixels:pixelsRecord,confidence:confidenceRecord,crop:[0,0,4,4],rgbPolicy:'native-rgb-premultiply-before-bilinear-sampling',
      confidencePolicy:'native-and-actual-hair-exterior-with-all-other-semantic-classes-protected',sourceAnatomyWarp:false,productionAccepted:false});
    const coverageReview=await f.json('coverageReview',{kind:'observed-native-hair-coverage-review-v1',sourceSha256:f.refs.normalized.sha256,preparation:prep,
      nativeMatteVisuallyReviewed:failure!=='unreviewed-matte',sourceRgbUnedited:true,productionAccepted:false});
    const role=await f.json('coverageRole',{...JSON.parse(await fs.readFile(f.refs.roleReview.path)),nativeHairCoverage:coverageReview});
    head.photographs.patches[0].provenanceSha256=role.sha256;
    head.photographs.patches[0].nativeHairCoverage={kind:'native-observed-hair-coverage-v1',sourceSha256:f.refs.normalized.sha256,matteSha256:f.refs.native.sha256,reviewSha256:coverageReview.sha256,crop:[0,0,4,4],pixels,confidence};
    if(failure==='changed-confidence')confidence[5]--;
    if(failure==='changed-crop')p.sampling.nativeDomain.crop=[...p.crop.slice(0,2),p.crop[2]+1,p.crop[3]];if(failure==='changed-grid')p.sampling.originPixelCenter=[.6,.5];
    const chunks=[],corrections=encodeObservedHead(head,{vertexCount:4,encodeArray:a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength),add:b=>{chunks.push(b.slice());return chunks.length-1;}});
    const payloads=await Promise.all(chunks.map((b,i)=>f.bytes('coverage-payload-'+i,b)));
    const review=await f.json('coverageOverall',{...JSON.parse(await fs.readFile(original.review.path)),photographsSha256:await observedHeadDataDigest(head.photographs)});
    const input=await f.json('coverageInput',{...original,corrections,payloads,sources:[{...original.sources[0],roleReview:role}],review});
    const run=()=>readObservedHeadInput(input.path,f.options);
    if(failure)await assert.rejects(run,/Native (hair coverage|coverage)/);
    else{const result=await run();assert.deepEqual(result.corrections.photographs.patches[0].nativeHairCoverage.confidence,confidence);assert.ok(result.records.some(r=>r.sha256===matte.sha256));}
  }
});

test('recovered native coverage binds exported reconstruction and separate skin ownership', async t => {
  for(const failure of [null,'bad-reconstruction','foreign-recovery','changed-alpha','foreign-ownership']){
    const f=await fixture(t),loaded=await f.read(),original=JSON.parse(await fs.readFile(f.input.path)),head=loaded.corrections;
    const pixels=new Uint8Array(64),confidence=new Uint8Array(16);pixels.set([40,20,10,255],20);confidence[5]=200;confidence[6]=255;
    const pixelsRecord=await f.bytes('coverage.rgba',pixels),confidenceRecord=await f.bytes('coverage.u8',confidence);
    const matte=await f.json('coverageMatte',{kind:'queen.native-observed-hair-matte.v1',sourceNormalized:f.refs.normalized,sourceRgbEdited:false,nativeAlpha:f.refs.native,nativeRgba:f.refs.normalized,nativeLabels:f.refs.anatomy,...Object.fromEntries(['input','tool','parserCode','parserWeights','alphaAlgorithm'].map(k=>[k,f.refs.anatomy]))});
    const recovery=await f.json('recovery',{kind:'queen.native-hair-foreground-recovery.v1',nativeMatte:matte,sourceNormalized:failure==='foreign-recovery'?f.refs.original:f.refs.normalized,nativeAlpha:f.refs.native,originalNativeRgba:f.refs.normalized,rgbPolicy:'fixed-native-alpha-foreground-background-unmixing-uncertain-edge-only',workingColorSpace:'linear-light-srgb-primary-IEC61966-2-1-transfer',residualUnits:'encoded-srgb-byte-levels',opaqueNativeRgbExact:true,nativeAlphaExact:failure!=='changed-alpha',originalNativeRgbFileUnchanged:true,reconstructionIsConstraintNotGroundTruth:true,metrics:{edgeResidualP99:0},quantizedMetrics:{edgeResidualP99:failure==='bad-reconstruction'?4:.49},productionAccepted:false,...Object.fromEntries(['input','tool','solver','recoveredRgba','estimatedBackground'].map(k=>[k,f.refs.anatomy]))});
    const ownership=await f.json('ownership',{kind:'queen.observed-native-skin-ownership.v1',nativeMatte:matte,sourceNormalized:failure==='foreign-ownership'?f.refs.original:f.refs.normalized,nativeLabels:f.refs.anatomy,role:'exclude-native-skin-from-observed-hair-confidence',outputAlphaChanged:false,sourceRgbEdited:false,productionAccepted:false,...Object.fromEntries(['input','tool','mask','review'].map(k=>[k,f.refs.anatomy]))});
    const prep=await f.json('coveragePrep',{kind:'queen.observed-hair-coverage.v1',source:failure==='foreign-source'?f.refs.original:f.refs.normalized,nativeMatte:matte,
      input:await f.json('nativeCoverageInput',{sourceNormalized:f.refs.normalized}),tool:f.refs.anatomy,nativeAlpha:f.refs.native,nativeRgba:f.refs.normalized,projection:f.refs.anatomy,canthalComparison:f.refs.anatomy,
      pixels:pixelsRecord,confidence:confidenceRecord,crop:[0,0,4,4],foregroundRecovery:recovery,nativeSkinOwnership:ownership,rgbPolicy:'native-foreground-recovery-premultiply-before-bilinear-sampling',
      confidencePolicy:'native-and-actual-hair-exterior-with-native-skin-color-ownership-protected',sourceAnatomyWarp:false,productionAccepted:false});
    const coverageReview=await f.json('coverageReview',{kind:'observed-native-hair-coverage-review-v2',sourceSha256:f.refs.normalized.sha256,preparation:prep,
      nativeMatteVisuallyReviewed:failure!=='unreviewed-matte',originalSourceRgbFileUnchanged:true,nativeForegroundRecoveryVisuallyReviewed:true,nativeSkinOwnershipVisuallyReviewed:true,productionAccepted:false});
    const role=await f.json('coverageRole',{...JSON.parse(await fs.readFile(f.refs.roleReview.path)),nativeHairCoverage:coverageReview});
    head.photographs.patches[0].provenanceSha256=role.sha256;
    head.photographs.patches[0].nativeHairCoverage={kind:'native-observed-hair-coverage-v1',sourceSha256:f.refs.normalized.sha256,matteSha256:f.refs.native.sha256,reviewSha256:coverageReview.sha256,crop:[0,0,4,4],pixels,confidence};
    if(failure==='changed-confidence')confidence[5]--;
    if(failure==='changed-crop')p.sampling.nativeDomain.crop=[...p.crop.slice(0,2),p.crop[2]+1,p.crop[3]];if(failure==='changed-grid')p.sampling.originPixelCenter=[.6,.5];
    const chunks=[],corrections=encodeObservedHead(head,{vertexCount:4,encodeArray:a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength),add:b=>{chunks.push(b.slice());return chunks.length-1;}});
    const payloads=await Promise.all(chunks.map((b,i)=>f.bytes('coverage-payload-'+i,b)));
    const review=await f.json('coverageOverall',{...JSON.parse(await fs.readFile(original.review.path)),photographsSha256:await observedHeadDataDigest(head.photographs)});
    const input=await f.json('coverageInput',{...original,corrections,payloads,sources:[{...original.sources[0],roleReview:role}],review});
    const run=()=>readObservedHeadInput(input.path,f.options);
    if(failure)await assert.rejects(run,/Native (foreground recovery|skin ownership)/);
    else{const result=await run();assert.deepEqual(result.corrections.photographs.patches[0].nativeHairCoverage.confidence,confidence);assert.ok(result.records.some(r=>r.sha256===matte.sha256));}
  }
});

test('encoded native composite explicitly binds unchanged RGBA8 renderer and both color-space metrics', async t => {
  for(const failure of [null,'wrong-space','unreviewed-space','foreign-model-recovery']){
    const f=await fixture(t),loaded=await f.read(),original=JSON.parse(await fs.readFile(f.input.path)),head=loaded.corrections;
    const pixels=new Uint8Array(64),confidence=new Uint8Array(16);pixels.set([40,20,10,255],20);confidence[5]=200;confidence[6]=255;
    const pixelsRecord=await f.bytes('coverage.rgba',pixels),confidenceRecord=await f.bytes('coverage.u8',confidence);
    const matte=await f.json('coverageMatte',{kind:'queen.native-observed-hair-matte.v1',sourceNormalized:f.refs.normalized,sourceRgbEdited:false,nativeAlpha:f.refs.native,nativeRgba:f.refs.normalized,nativeLabels:f.refs.anatomy,...Object.fromEntries(['input','tool','parserCode','parserWeights','alphaAlgorithm'].map(k=>[k,f.refs.anatomy]))});
    const recovery=await f.json('recovery',{kind:'queen.native-hair-foreground-recovery.v1',nativeMatte:matte,sourceNormalized:failure==='foreign-recovery'?f.refs.original:f.refs.normalized,nativeAlpha:f.refs.native,originalNativeRgba:f.refs.normalized,rgbPolicy:'fixed-native-alpha-foreground-background-unmixing-uncertain-edge-only',workingColorSpace:failure==='wrong-space'?'linear-light-srgb-primary-IEC61966-2-1-transfer':'encoded-srgb-native-composite',linearLightRecompositionMetrics:{edgeResidualP99:12},residualUnits:'encoded-srgb-byte-levels',opaqueNativeRgbExact:true,nativeAlphaExact:failure!=='changed-alpha',originalNativeRgbFileUnchanged:true,reconstructionIsConstraintNotGroundTruth:true,metrics:{edgeResidualP99:0},quantizedMetrics:{edgeResidualP99:failure==='bad-reconstruction'?4:.49},productionAccepted:false,...Object.fromEntries(['input','tool','solver','recoveredRgba','estimatedBackground'].map(k=>[k,f.refs.anatomy]))});
    const ownership=await f.json('ownership',{kind:'queen.observed-native-skin-ownership.v1',nativeMatte:matte,sourceNormalized:failure==='foreign-ownership'?f.refs.original:f.refs.normalized,nativeLabels:f.refs.anatomy,role:'exclude-native-skin-from-observed-hair-confidence',outputAlphaChanged:false,sourceRgbEdited:false,productionAccepted:false,...Object.fromEntries(['input','tool','mask','review'].map(k=>[k,f.refs.anatomy]))});
    const prep=await f.json('coveragePrep',{kind:'queen.observed-hair-coverage.v1',source:failure==='foreign-source'?f.refs.original:f.refs.normalized,nativeMatte:matte,
      input:await f.json('nativeCoverageInput',{sourceNormalized:f.refs.normalized}),tool:f.refs.anatomy,nativeAlpha:f.refs.native,nativeRgba:f.refs.normalized,projection:f.refs.anatomy,canthalComparison:f.refs.anatomy,
      pixels:pixelsRecord,confidence:confidenceRecord,crop:[0,0,4,4],foregroundRecovery:recovery,nativeSkinOwnership:ownership,rgbPolicy:'native-foreground-recovery-premultiply-before-bilinear-sampling',
      confidencePolicy:'native-and-actual-hair-exterior-with-native-skin-color-ownership-protected',sourceAnatomyWarp:false,productionAccepted:false});
    const colorModel=await f.json('colorModel',{kind:'queen.native-composite-color-model-review.v1',selectedWorkingColorSpace:'encoded-srgb-native-composite',textureInternalFormat:'RGBA8',rendererColorimetryChanged:false,radiometricTruthClaim:false,renderer:f.refs.anatomy,coveragePreparer:f.refs.anatomy,comparison:f.refs.anatomy,nativeWholeReview:f.refs.anatomy,selectedRecovery:failure==='foreign-model-recovery'?matte:recovery});
    const coverageReview=await f.json('coverageReview',{kind:'observed-native-hair-coverage-review-v3',sourceSha256:f.refs.normalized.sha256,preparation:prep,
      nativeMatteVisuallyReviewed:failure!=='unreviewed-matte',originalSourceRgbFileUnchanged:true,colorModelComparison:colorModel,nativeCompositeColorModelReviewed:failure!=='unreviewed-space',nativeForegroundRecoveryVisuallyReviewed:true,nativeSkinOwnershipVisuallyReviewed:true,productionAccepted:false});
    const role=await f.json('coverageRole',{...JSON.parse(await fs.readFile(f.refs.roleReview.path)),nativeHairCoverage:coverageReview});
    head.photographs.patches[0].provenanceSha256=role.sha256;
    head.photographs.patches[0].nativeHairCoverage={kind:'native-observed-hair-coverage-v1',sourceSha256:f.refs.normalized.sha256,matteSha256:f.refs.native.sha256,reviewSha256:coverageReview.sha256,crop:[0,0,4,4],pixels,confidence};
    if(failure==='changed-confidence')confidence[5]--;
    if(failure==='changed-crop')p.sampling.nativeDomain.crop=[...p.crop.slice(0,2),p.crop[2]+1,p.crop[3]];if(failure==='changed-grid')p.sampling.originPixelCenter=[.6,.5];
    const chunks=[],corrections=encodeObservedHead(head,{vertexCount:4,encodeArray:a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength),add:b=>{chunks.push(b.slice());return chunks.length-1;}});
    const payloads=await Promise.all(chunks.map((b,i)=>f.bytes('coverage-payload-'+i,b)));
    const review=await f.json('coverageOverall',{...JSON.parse(await fs.readFile(original.review.path)),photographsSha256:await observedHeadDataDigest(head.photographs)});
    const input=await f.json('coverageInput',{...original,corrections,payloads,sources:[{...original.sources[0],roleReview:role}],review});
    const run=()=>readObservedHeadInput(input.path,f.options);
    if(failure)await assert.rejects(run,/Native (foreground recovery|composite color model)/);
    else{const result=await run();assert.deepEqual(result.corrections.photographs.patches[0].nativeHairCoverage.confidence,confidence);assert.ok(result.records.some(r=>r.sha256===matte.sha256));}
  }
});

test('another original, unapproved base or detached preparation cannot inherit the runtime reference', async t => {
  const wrongOriginal = await fixture(t);
  wrongOriginal.options.sourcePhotoSha256 = 'f'.repeat(64);
  await assert.rejects(wrongOriginal.read, /base differs/);
  for (const [name, change, error] of [
    ['approval', v => v.fullPortraitConfirmationPending = true, /complete base approval/],
    ['approval', v => v.posesAuthorized = false, /complete base approval/],
    ['composition', (v, r) => v.output = r.original, /composition differs/],
    ['preparation', (v, r) => v.originalSource = r.approved, /base preparation differs/],
    ['preparationReceipt', (v, r) => v.inputs.input = r.original, /declared approved-base/],
    ['preparationReceipt', v => v.sourceRgbUnchanged = false, /declared approved-base/],
    ['referenceNormalization', (v, r) => v.source = r.original, /normalization differs/],
    ['referenceNormalization', v => v.creativeRetouch = true, /normalization differs/],
  ]) {
    const f = await fixture(t, {[name]: change}); await assert.rejects(f.read, error);
  }
});

test('request binds the prompt, approved source chain and every real tool reference', async t => {
  for (const [change, error] of [
    [v => v.promptSha256 = 'f'.repeat(64), /prompt\/base\/source chain/],
    [v => v.sourcePhotoSha256 = 'f'.repeat(64), /prompt\/base\/source chain/],
    [v => v.approvedBaseSha256 = 'f'.repeat(64), /prompt\/base\/source chain/],
    [(v, r) => v.source = r.normalized, /prompt\/base\/source chain/],
    [v => v.baseApproval = {...v.baseApproval, sha256: 'f'.repeat(64)}, /prompt\/base\/source chain/],
    [v => v.photoPreparation = {...v.photoPreparation, sha256: 'f'.repeat(64)}, /prompt\/base\/source chain/],
    [v => v.referencedImagePaths.reverse(), /tool image references/],
    [v => v.referencedImagePaths.push('/undeclared.png'), /tool image references/],
    [v => v.supportingReferences[0].role = 'anatomy', /orientation-only/],
  ]) {
    const f = await fixture(t, {request: change}); await assert.rejects(f.read, error);
  }
  const changed = await fixture(t);
  await fs.appendFile(changed.refs.orientation.path, 'changed');
  await assert.rejects(changed.read, error=>error.code==='FILE_LIMIT');
});

test('native generation and normalization cannot be replaced by an unbound claim', async t => {
  for (const [name, change, error] of [
    ['generation', v => v.schema = 'invented-receipt', /generation lineage/],
    ['generation', (v, r) => v.image = r.original, /generation lineage/],
    ['normalization', v => v.originalPreserved = false, /normalization differs/],
    ['normalization', v => v.creativeRetouch = true, /normalization differs/],
    ['normalization', v => v.operation = 'paint', /normalization differs/],
    ['roleReview', v => v.generationSha256 = 'f'.repeat(64), /material-role review/],
    ['roleReview', v => v.requestOutputAssociation = 'tool-signed', /material-role review/],
  ]) {
    const f = await fixture(t, {[name]: change}); await assert.rejects(f.read, error);
  }
});

test('comparison promotion needs a bounded explicit role and checked evidence', async t => {
  for (const change of [v => delete v.promotion, v => v.promotion.scope = 'whole-portrait', v => v.promotion.requestSha256 = 'f'.repeat(64)]) {
    const f = await fixture(t, {roleReview: change}); await assert.rejects(f.read, /comparison promotion|explicit local material promotion/);
  }
  const changed = await fixture(t); await fs.appendFile(changed.refs.anatomy.path, 'changed');
  await assert.rejects(changed.read, error=>error.code==='FILE_LIMIT');
  const acquired = await fixture(t, {request: v => v.comparisonOnly = false, roleReview: v => delete v.promotion});
  await acquired.read();
});

test('authoring proof and an exact renderer review remain distinct and cannot qualify production', async t => {
  for (const change of [v => v.scope = 'actual-render-reviewed', v => v.actualRendererForThisExactPayloadReviewed = true, v => v.scope = 'global-pass']) {
    const f = await fixture(t, {review: change}); await assert.rejects(f.read, /review scope/);
  }
  const promoted = await fixture(t, {review: v => v.productionAccepted = true});
  await assert.rejects(promoted.read, /cannot qualify/);
  const actual = await fixture(t, {review: v => {v.scope = 'actual-render-reviewed'; v.actualRendererForThisExactPayloadReviewed = true;}});
  await actual.read();
});

test('runtime source/transport claims and file records cannot escape the reviewed chain', async t => {
  const wrongSource = await fixture(t, {input: v => v.corrections.photographs.patches[0].sourceSha256 = 'f'.repeat(64)});
  await assert.rejects(wrongSource.read, /source\/transport review/);
  const extra = await fixture(t, {input: v => v.base.unchecked = {path: '/other.png'}});
  await assert.rejects(extra.read, /observed head base/);
  const changed = await fixture(t); await fs.appendFile(changed.refs.native.path, 'changed');
  await assert.rejects(changed.read, error=>error.code==='FILE_LIMIT');
});

test('six independently reviewed sources fit the common stencil without removing their provenance checks', async t => {
  const f = await fixture(t), value = JSON.parse(await fs.readFile(f.input.path, 'utf8'));
  const source = value.sources[0], originalRole = JSON.parse(await fs.readFile(source.roleReview.path, 'utf8'));
  for (let i = 1; i < 6; i++) {
    // Distinct normalized observations make duplicate-source rejection meaningful.
    // Synthetic bytes are not an image-quality or acquisition claim.
    const normalized = await f.bytes(`normalized-${i}.bin`, `synthetic normalized observation ${i}`);
    const normalization = await f.json(`normalization-${i}`, {schema: 'queen.assisted-photo-normalization.v1',
      operation: 'square-lanczos-to-768-v1', source: source.native, output: normalized, originalPreserved: true, creativeRetouch: false});
    const roleReview = await f.json(`roleReview-${i}`, {...originalRole, normalizedSha256: normalized.sha256});
    value.sources.push({...source, normalized, normalization, roleReview});
  }
  await fs.writeFile(f.input.path, JSON.stringify(value));
  const result = await f.read(), records = new Set(result.records.map(r => r.sha256));
  for (const source of value.sources) for (const record of Object.values(source)) assert.ok(records.has(record.sha256));
  await fs.appendFile(value.sources[5].roleReview.path, 'changed');
  await assert.rejects(f.read, error=>error.code==='FILE_LIMIT');
});

test('authoring source and payload budgets remain bounded for the six-site stencil', async t => {
  for (const change of [v => {v.sources = Array(7).fill(v.sources[0]);}, v => {v.payloads = Array(53).fill(v.payloads[0]);}]) {
    const f = await fixture(t, {input: change});
    await assert.rejects(f.read, /resource count/);
  }
});

test('edited acquisition chains retain every native, prompt, request, normalization and agent association', async t => {
  const f = await fixture(t, {lineageDepth: 2}), result = await f.read(), records = new Set(result.records.map(r => r.sha256));
  for (const name of ['parentRequest-0', 'parentRequest-1', 'parentOutput-0', 'parentOutput-1', 'parentNormalization-0', 'parentNormalization-1']) {
    assert.ok(records.has(f.refs[name].sha256), name);
  }
  // The leaf records one declared guide source, not a reconstructed tool list.
  assert.equal(JSON.parse(await fs.readFile(f.refs['parentRequest-0'].path, 'utf8')).referencedImagePaths, undefined);
  const max = await fixture(t, {lineageDepth: 7}); await max.read();
  const tooDeep = await fixture(t, {lineageDepth: 8}); await assert.rejects(tooDeep.read, /lineage is cyclic or exceeds/);
});

test('edited sources reject detached parents, foreign identity and unreviewed acquisition links', async t => {
  for (const [name, change, error] of [
    ['request', v => delete v.parentImageEvidence, /requires a parent/],
    ['request', v => v.parentImageId = 'another-parent', /parent identity/],
    ['request', (v, r) => {v.parentImageEvidence.request = {...v.parentImageEvidence.request, path: path.join(path.dirname(r.prompt.path), 'request.json')};}, /lineage is cyclic or exceeds/],
    ['parentRequest-0', v => v.approvedBaseSha256 = 'f'.repeat(64), /prompt\/base\/source chain/],
    ['parentRequest-0', v => v.promptSha256 = 'f'.repeat(64), /prompt\/base\/source chain/],
    ['parentOutput-1', (v, r) => v.image = r.native, /parent native output/],
    ['parentNormalization-1', v => v.creativeRetouch = true, /normalization differs/],
    ['request', (v, r) => v.supportingReferences[0].source = r.original, /identity reference/],
    ['request', v => {v.supportingReferences.shift(); v.referencedImagePaths.splice(1, 1);}, /requires the approved identity/],
    ['request', v => v.referencedImagePaths.reverse(), /tool image references/],
    ['roleReview', v => delete v.parentAcquisitions, /every parent association/],
    ['roleReview', v => v.parentAcquisitions[1].requestOutputAssociation = 'tool-signed', /acquisition association differs/],
    ['roleReview', v => v.parentAcquisitions[0].generationSha256 = 'f'.repeat(64), /acquisition association differs/],
    ['roleReview', v => v.parentAcquisitions.reverse(), /acquisition association differs/],
  ]) {
    const f = await fixture(t, {lineageDepth: 2, [name]: change}); await assert.rejects(f.read, error);
  }
  const changed = await fixture(t, {lineageDepth: 2}); await fs.appendFile(changed.refs['parentRequest-0'].path, 'changed');
  await assert.rejects(changed.read, error=>error.code==='FILE_LIMIT');
});

test('full approved portrait can be a direct source and the identity of an edited acquisition', async t => {
  const direct = await fixture(t, {request: (v, r) => {
    v.source = r.approved; v.referencedImagePaths[0] = r.approved.path;
  }});
  await direct.read();
  const edited = await fixture(t, {lineageDepth: 1,
    'parentRequest-0': (v, r) => {v.source = r.approved;},
    request: (v, r) => {
      v.supportingReferences[0].source = r.approved; v.referencedImagePaths[1] = r.approved.path;
    }});
  await edited.read();
  // A different record with the same apparent role cannot inherit approval.
  const foreign = await fixture(t, {request: (v, r) => {
    v.source = r.original; v.referencedImagePaths[0] = r.original.path;
  }});
  await assert.rejects(foreign.read, /requires a parent/);
  await fs.appendFile(direct.refs.approved.path, 'changed');
  await assert.rejects(direct.read, error=>error.code==='FILE_LIMIT');
});

test('new authoring adapters preserve exact original prompts and ordered tool references', async t => {
  const f = await fixture(t, {withOriginalRequest: true});
  const result = await f.read();
  assert.ok(result.records.some(r => r.sha256 === f.refs.originalAcquisitionRequest.sha256));
  for (const change of [v => v.prompt += ' changed', v => v.references.reverse(), v => v.tool = 'another tool']) {
    const bad = await fixture(t, {withOriginalRequest: true, originalAcquisitionRequest: change});
    await assert.rejects(bad.read, /Original observed acquisition request differs/);
  }
  const missing = await fixture(t, {request: v => v.recordedPromptTerminalNewline = false});
  await assert.rejects(missing.read, /newline declaration/);
});

test('native output adapters retain and verify the original preservation receipt', async t => {
  const f = await fixture(t, {withOriginalOutput: true}), result = await f.read();
  assert.ok(result.records.some(r => r.sha256 === f.refs.originalOutputReceipt.sha256));
  for (const change of [v => v.nativeBytesPreserved = false, v => v.sha256 = 'f'.repeat(64), v => v.tool = 'unbound tool']) {
    const bad = await fixture(t, {withOriginalOutput: true, originalOutputReceipt: change});
    await assert.rejects(bad.read, /Preserved observed native output receipt differs/);
  }
});

test('native paired confidence binds its source, projection, residual evidence and exact bytes', async t => {
  for(const failure of [null,'foreign-domain','foreign-projection','large-residual','changed-domain','changed-map','local-valid','local-foreign-source','local-foreign-comparison','local-unreviewed','local-missing-evidence','inner-valid','inner-rgb','inner-background','inner-unreviewed','inner-wrong-classes','inner-missing-classes','inner-policy','changed-crop','changed-grid']){
    const f=await fixture(t),loaded=await f.read(),head=loaded.corrections,original=JSON.parse(await fs.readFile(f.input.path)),p=head.photographs.patches[0],values=new Float32Array(8),domainPixels=Uint8Array.of(255);
    const rgba=await f.bytes('paired.rgba',p.pixels),domain=await f.bytes('domain.u8',domainPixels),map=await f.bytes('map.f32',new Uint8Array(values.buffer));
    const innerPolicy={regionIndex:0,box:[1,1,30,30],feather:[8,8],preserveInteriorPixels:24};
    const innerInput=failure?.startsWith('inner-')?await f.json('innerInput',{innerHairline:innerPolicy,sourceNormalized:f.refs.normalized,sourceAlignedLabels:f.refs.anatomy,actualLabels:f.refs.anatomy,regions:[{outerHairGuard:{axis:1}}],nativeSkinInteriorGuard:{kind:'joint-observed-skin-interior-preservation-v1'}}):null;
    const photo=await f.json('pairedPhoto',{kind:'queen.observed-contact-photo.v1',rgbPolicy:'native-bilinear-sampling-premultiplication-only',...(innerInput?{innerHairline:{policy:failure==='inner-policy'?{...innerPolicy,preserveInteriorPixels:32}:innerPolicy,foregroundSemanticClasses:failure==='inner-wrong-classes'?[0,17]:failure==='inner-missing-classes'?undefined:[1,17],backgroundExcluded:failure!=='inner-background',derivedRgbChanged:failure==='inner-rgb'},rgbPolicy:'native-bilinear-sampling-premultiplication-only',outputCoverageChanged:false}:{}),source:f.refs.normalized,input:innerInput??f.refs.nativeMaterialInput,tool:f.refs.anatomy,projection:f.refs.anatomy,canthalComparison:f.refs.anatomy,rgba,crop:p.crop,nativeSamplingDomain:{kind:'queen.native-observed-sampling-domain.v1',source:failure==='foreign-domain'?f.refs.original:f.refs.normalized,projection:failure==='foreign-projection'?f.refs.original:f.refs.anatomy,comparison:f.refs.anatomy,policy:'finite-mesh-forward-and-in-bounds-native-bilinear-sample',confidenceIndependent:true,maskedRgbReconstructionClaim:false,sourceRgbChanged:false,outputCoverageChanged:false,productionAccepted:false,crop:p.crop,pixels:domain}});
    const measured=await f.json('pairedMeasured',{comparison:f.refs.anatomy,uncertaintyPixels:3});
    let localAdjustment;
    if(failure?.startsWith('local-')){
      const localMeasured=await f.json('localMeasured',{comparison:failure==='local-foreign-comparison'?f.refs.original:f.refs.anatomy});
      const localReview=await f.json('localReview',{kind:'queen.native-local-material-correspondence-review.v1',sourceSha256:failure==='local-foreign-source'?f.refs.original.sha256:f.refs.normalized.sha256,measurementSha256:localMeasured.sha256,nativeAnatomyReviewed:true,productionAccepted:false,nativeEvidence:failure==='local-missing-evidence'?[]:[f.refs.anatomy]});
      localAdjustment={input:{review:localReview,measurement:localMeasured},review:localReview,nativeCorrespondences:localMeasured,nativeAnatomyReviewed:true,productionAccepted:false};
    }
    const prep=await f.json('pairedPrep',{kind:'queen.observed-native-contact-transport.v1',sourceNormalized:f.refs.normalized,sourceRgbChanged:false,outputCoverageChanged:false,protectedFeatureMaximumDisplacementPixels:0,productionAccepted:false,photographPreparation:photo,input:f.refs.anatomy,tool:f.refs.anatomy,nativeCorrespondences:measured,mapValues:map,protectedFeatureEvidence:f.refs.anatomy,originPixelCenter:[.5,.5],spacingPixels:[1,1],size:[2,2],maximumNativeCorrespondenceResidualPixels:failure==='large-residual'?3.1:2,nativeCorrespondenceUncertaintyPixels:3,...(localAdjustment?{localAdjustment}:{})});
    const reviewed=await f.json('pairedReview',{kind:'observed-native-confidence-transport-review-v1',sourceSha256:f.refs.normalized.sha256,preparation:prep,pairedEndpointContinuityReviewed:true,protectedFeaturesReviewed:true,productionAccepted:false,...(innerInput&&failure!=='inner-unreviewed'?{innerHairlineNativeReviewed:true}:{}),...(localAdjustment&&failure!=='local-unreviewed'?{additionalNativeCorrespondencesReviewed:true}:{})});
    const role=await f.json('pairedRole',{...JSON.parse(await fs.readFile(f.refs.roleReview.path)),nativePairedTransport:reviewed});p.provenanceSha256=role.sha256;
    if(failure==='changed-domain')domainPixels[0]=0;if(failure==='changed-map')values[0]=.001;
    p.sampling={kind:'paired-native-confidence-transport-v2',coordinateConvention:'normalized-reference-uv-displacement',originPixelCenter:[.5,.5],spacingPixels:[1,1],size:[2,2],encoding:'rg32f-le',values,nativeDomain:{kind:'native-observed-sampling-domain-v1',sourceSha256:p.sourceSha256,reviewSha256:reviewed.sha256,crop:p.crop,encoding:'u8-validity',pixels:domainPixels}};
    if(failure==='changed-crop')p.sampling.nativeDomain.crop=[...p.crop.slice(0,2),p.crop[2]+1,p.crop[3]];if(failure==='changed-grid')p.sampling.originPixelCenter=[.6,.5];
    const chunks=[],corrections=encodeObservedHead(head,{vertexCount:4,encodeArray:a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength),add:b=>{chunks.push(b.slice());return chunks.length-1;}}),payloads=await Promise.all(chunks.map((b,i)=>f.bytes('paired-payload-'+i,b)));
    const review=await f.json('pairedOverall',{...JSON.parse(await fs.readFile(original.review.path)),photographsSha256:await observedHeadDataDigest(head.photographs)}),input=await f.json('pairedInput',{...original,corrections,payloads,sources:[{...original.sources[0],roleReview:role}],review});
    if(failure&&failure!=='local-valid'&&failure!=='inner-valid')await assert.rejects(()=>readObservedHeadInput(input.path,f.options),/Native (sampling domain|contact transport)|Inner hairline/);
    else assert.deepEqual((await readObservedHeadInput(input.path,f.options)).corrections,head);
  }
});


test('observed head transparent requests require actual alpha, including edited ancestors',async t=>{
 const direct=await fixture(t,{request:v=>{v.transparent_background=true;}});
 await assert.rejects(direct.read,/requires native PNG alpha/);
 const parent=await fixture(t,{lineageDepth:1,'parentRequest-0':v=>{v.transparent_background=true;}});
 await assert.rejects(parent.read,/requires native PNG alpha/);
});
