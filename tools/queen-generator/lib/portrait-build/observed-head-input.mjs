import {validateInteriorOpacityCorrection,validateNativeImageAlpha,validateNeutralGuidePixels} from '../native-image-alpha.mjs';
import {isDeepStrictEqual} from 'node:util';
import {validateSourcePhotometry,validateNativeObservedMaterial,readBoundedObservedBytes} from './source-photometry-input.mjs';
import {validateObservedNeuralAlpha} from './observed-neural-alpha.mjs';
import path from 'node:path';
import {fileRecord, readJson, sha} from '../photo-pipeline/lib/files.mjs';
import {decodeObservedHead, OBSERVED_HEAD_LIMITS} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-codec.mjs';
import {exactObservedObject as exact, observedHeadDataDigest} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-bindings.mjs';

const need = (ok, message) => {if (!ok) throw Error(message);};
const same = (a, b) => a?.path === b?.path && a?.sha256 === b?.sha256 && a?.bytes === b?.bytes;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const checkedNativeAlpha=(normal,request,generation,checked)=>validateNativeImageAlpha(normal,request,generation,async r=>{await checked(r);return Buffer.from(await readBoundedObservedBytes(r));});

async function checkedGeneration(generation, native, json, message) {
  need(generation.schema === 'queen.assistant-imagegen-output.v1' && generation.backend === 'built-in image_gen' &&
    same(generation.image, native), message);
  if (generation.originalOutputReceipt !== undefined) {
    const receipt = await json(generation.originalOutputReceipt);
    need(receipt.kind === 'queen.builtin-imagegen-native-output.v1' && receipt.tool === 'built-in image_gen' &&
      receipt.nativeBytesPreserved === true && same(receipt, native), 'Preserved observed native output receipt differs');
  }
}

function normalization(value, source, output) {
  need(value.schema === 'queen.assisted-photo-normalization.v1' && value.operation === 'square-lanczos-to-768-v1' &&
    value.originalPreserved === true && value.creativeRetouch === false && same(value.source, source) && same(value.output, output),
  'Observed head normalization differs from preserved native source');
}

async function checkedTransparentNeutral(base, approval, wrapper, {checked,json}) {
  need(approval.schema==='queen.native-transparent-neutral-approval.v1' &&
    same(approval.original,base.original) && same(approval.approvedBase,base.approved) &&
    approval.posesAuthorized===true && approval.sourceOnly===true &&
    same(wrapper.originalSource,base.original) && same(wrapper.baseApproval,base.approval),
  'Explicit approval of the native transparent neutral required');
  const acquisition=await json(approval.acquisition), review=await json(approval.review);
  need(acquisition.backend==='built-in image_gen' && acquisition.transparent_background===true &&
    acquisition.nativeBytesUnmodified===true && same(acquisition.identity,base.original) &&
    typeof acquisition.prompt==='string' && acquisition.prompt.trim().length>0 &&
    same(review.native,acquisition.native) && same(review.principal,base.approved) &&
    review.sourceOnly===true && review.productionAccepted===false,
  'Transparent neutral source and review differ from the native acquisition');
  await checked(acquisition.provenance);
  const bytes=async r=>{await checked(r);return Buffer.from(await readBoundedObservedBytes(r));};
  const native=await bytes(acquisition.native);
  if(!same(acquisition.native,base.approved)){
    validateInteriorOpacityCorrection(native,await bytes(base.approved),approval.interiorOpacityAuthorization);
  }
  const guide=await checked(wrapper.nativeNeutralGuide), preparation=await json(wrapper.preparation);
  need(preparation.schema==='queen.head.photo-preparation.v1' && same(preparation.inputs?.input,guide) &&
    preparation.gatePass===true && preparation.sourceRgbUnchanged===true &&
    preparation.sourceAlphaKind==='native-png-straight' && preparation.sourceAlphaUnchanged===true &&
    preparation.targetPackUsed===false && preparation.generationRun===false,
  'Common photo preparation must use the exact neutral guide');
  const normal=await json(base.referenceNormalization);
  normalization(normal,base.approved,base.reference);
  await validateNativeImageAlpha(normal,acquisition,{transparentBackgroundRequested:true},bytes);
  validateNeutralGuidePixels(await bytes(guide),await bytes(base.reference),await bytes(normal.nativeAlpha.output));
  return guide;
}

async function checkedBase(base, {baseRgbSha256, sourcePhotoSha256, checked, json}) {
  exact(base, ['original', 'approved', 'approval', 'preparation', 'reference', 'referenceNormalization'], 'observed head base');
  for (const record of Object.values(base)) await checked(record);
  need(digest(sourcePhotoSha256) && base.original.sha256 === sourcePhotoSha256 && base.reference.sha256 === baseRgbSha256,
    'Observed head base differs from original photograph or runtime reference');
  const approval = await json(base.approval), wrapper = await json(base.preparation);
  if(wrapper.schema==='queen.native-transparent-neutral-preparation.v1'){
    return checkedTransparentNeutral(base,approval,wrapper,{checked,json});
  }
  const nativeApproved = wrapper.schema === 'queen.native-approved-base-preparation.v1';
  if (nativeApproved) {
    // Existing native approval is its own authority; no composed-base reply is
    // synthesized for a photograph which was approved without composition.
    const explicitApproval = approval.status === 'user_approved' &&
      approval.original === base.original.path && approval.sha256 === base.original.sha256 &&
      approval.nativeBytesUnmodified === true && typeof approval.approvedAt === 'string' &&
      Number.isFinite(Date.parse(approval.approvedAt));
    // Early native download receipts record approval separately from retrieval.
    // Bind that original sibling receipt without inventing an approval date or
    // translating a negative modern approval into a positive legacy one.
    const nativeDownloadApproval = approval.status === undefined && approval.original === undefined &&
      approval.nativeBytesUnmodified === undefined && approval.userApproved === true &&
      typeof approval.approvedNote === 'string' && approval.approvedNote.trim().length > 0 &&
      approval.file === path.basename(base.original.path) &&
      path.dirname(base.approval.path) === path.dirname(base.original.path) &&
      approval.sha256 === base.original.sha256 && approval.bytes === base.original.bytes &&
      approval.operation === 'Native JPEG downloaded unchanged; no crop, resize or re-encoding' &&
      approval.format === 'JPEG' && typeof approval.retrievedAt === 'string' &&
      Number.isFinite(Date.parse(approval.retrievedAt));
    need(same(base.original, base.approved) && (explicitApproval || nativeDownloadApproval) &&
      Number.isSafeInteger(approval.width) && approval.width > 0 &&
      Number.isSafeInteger(approval.height) && approval.height > 0,
    'Observed head native approval differs from the unchanged approved photograph');
  } else {
    need(approval.schema === 'queen.assisted-base-approval.v1' && same(approval.original, base.original) && same(approval.approvedBase, base.approved) &&
      approval.baseApproved === true && approval.posesAuthorized === true && approval.fullPortraitConfirmationPending === false &&
      typeof approval.fullPortraitUserReply === 'string' && approval.fullPortraitUserReply.trim().length > 0,
    'Observed head requires explicit complete base approval');
    const composition = await json(approval.composition);
    need(composition.schema === 'queen.assisted-local-base-composition.v1' && same(composition.source, base.original) && same(composition.output, base.approved),
      'Observed approved base composition differs');
  }
  need((nativeApproved || wrapper.schema === 'queen.assisted-approved-base-preparation.v1') && same(wrapper.originalSource, base.original) && same(wrapper.baseApproval, base.approval),
    'Observed approved base preparation differs');
  const preparation = await json(wrapper.preparation), guide = await checked(wrapper.neutralGrayGuide);
  const preparedInput = nativeApproved ? await checked(preparation.inputs?.input) : preparation.inputs?.input;
  const inputMatches = nativeApproved ? preparedInput.sha256 === base.original.sha256 && preparedInput.bytes === base.original.bytes : same(preparedInput, base.approved);
  need(preparation.schema === 'queen.head.photo-preparation.v1' && inputMatches &&
    same(preparation.outputs?.neutralGrayGuide, guide) && preparation.gatePass === true && preparation.sourceRgbUnchanged === true &&
    preparation.targetPackUsed === false && preparation.generationRun === false,
  'Observed head guide is not the declared approved-base preparation');
  normalization(await json(base.referenceNormalization), guide, base.reference);
  return guide;
}

/** Validate a prepared approved base before any observation is acquired. */
export async function validateObservedHeadBase(base, {baseRgbSha256, sourcePhotoSha256}) {
  const records=new Map();
  async function checked(r, {allowEmptyPinnedCode=false}={}) {
    exact(r,['path','sha256','bytes'],'observed base file record');
    need(typeof r.path==='string'&&path.isAbsolute(r.path)&&digest(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0,'Invalid observed base file record');
    const result=await fileRecord(r.path,{expected:r});
    need(!records.has(result.path)||same(result,records.get(result.path)),'Conflicting observed base records');
    records.set(result.path,result);return result;
  }
  const json=async r=>(await readJson((await checked(r)).path,{expected:r})).value;
  const guide=await checkedBase(base,{baseRgbSha256,sourcePhotoSha256,checked,json});
  return {guide,records:[...records.values()]};
}

// Eight acquisitions include the final observation. This bounds edited-source
// traversal independently of the number of runtime observation sites.
const ACQUISITION_CHAIN_LIMIT = 8;
async function checkedRequest(request, source, base, guide, checked, json, ancestry = new Set()) {
  need(ancestry.size < ACQUISITION_CHAIN_LIMIT && !ancestry.has(source.request.path), 'Observed acquisition lineage is cyclic or exceeds its bound');
  const visited = new Set(ancestry); visited.add(source.request.path);
  need(request.backend === 'built-in image_gen' && request.promptSha256 === source.prompt.sha256 &&
    request.sourcePhotoSha256 === base.original.sha256 && request.approvedBaseSha256 === base.approved.sha256 &&
    same(request.baseApproval, base.approval) && same(request.photoPreparation, base.preparation),
  'Observed head request prompt/base/source chain differs');
  need(request.comparisonOnly === undefined || typeof request.comparisonOnly === 'boolean', 'Invalid observed comparison-only declaration');
  // Acquisitions may use the approved full portrait directly. Both identity
  // forms are already bound by checkedBase; arbitrary photographs still need
  // the complete edited-source lineage.
  const approvedIdentity = record => same(record, guide) || same(record, base.approved);
  const direct = approvedIdentity(request.source), parentAcquisitions = [];
  await checked(request.source);
  if (direct) {
    need(request.parentImageEvidence === undefined && request.parentImageId === undefined, 'Direct observed request cannot declare an unused parent');
  } else {
    need(request.parentImageEvidence && typeof request.parentImageId === 'string' && request.parentImageId.length > 0,
      'Observed head request prompt/base/source chain requires a parent');
    const parent = request.parentImageEvidence;
    exact(parent, ['id', 'role', 'request', 'prompt', 'output', 'normalization', 'status'], 'observed acquisition parent');
    need(parent.id === request.parentImageId && typeof parent.role === 'string' && typeof parent.status === 'string', 'Observed acquisition parent identity differs');
    // Detect a declared cycle before loading another request.
    need(!visited.has(parent.request?.path), 'Observed acquisition lineage is cyclic or exceeds its bound');
    const parentRequest = await json(parent.request), generation = await json(parent.output), normal = await json(parent.normalization);
    await checked(parent.prompt);
    need(parentRequest.id === parent.id, 'Observed acquisition parent identity differs');
    await checkedGeneration(generation, request.source, json, 'Observed acquisition parent native output differs');
    await checked(normal.source); await checked(normal.output);
    normalization(normal, request.source, normal.output);
    await checkedNativeAlpha(normal,parentRequest,generation,checked);
    const previous = await checkedRequest(parentRequest, {request: parent.request, prompt: parent.prompt}, base, guide, checked, json, visited);
    parentAcquisitions.push({requestSha256: parent.request.sha256, generationSha256: parent.output.sha256,
      promptSha256: parent.prompt.sha256, nativeSha256: request.source.sha256, requestOutputAssociation: 'agent-recorded'}, ...previous);
  }
  const supporting = request.supportingReferences ?? [];
  need(Array.isArray(supporting) && supporting.length <= 3, 'Observed head supporting reference count');
  const paths = [request.source.path]; let identityReferences = 0;
  for (const reference of supporting) {
    exact(reference, ['role', 'source'], 'observed supporting reference');
    if (reference.role === 'identity-reference') {
      need(!direct && approvedIdentity(reference.source), 'Observed identity reference must be the approved base portrait or guide');
      identityReferences++;
    } else need(['orientation-only', 'orientation-only-flawed-engine-not-anatomy'].includes(reference.role), 'Observed supporting reference must be orientation-only');
    const record = await checked(reference.source); paths.push(record.path);
  }
  need(direct || identityReferences === 1, 'Edited observed acquisition requires the approved identity guide');
  // Early single-image requests record their sole source instead of a separate
  // path list. This verifies declared provenance, never a signed tool request.
  const implicitSingleSource = direct && supporting.length === 0 && request.referencedImagePaths === undefined;
  need(new Set(paths).size === paths.length && (implicitSingleSource || (Array.isArray(request.referencedImagePaths) &&
    request.referencedImagePaths.length === paths.length && paths.every((p, i) => request.referencedImagePaths[i] === p))),
  'Observed tool image references differ from declared source and orientation references');
  if (request.originalAcquisitionRequest !== undefined) {
    const original = await json(request.originalAcquisitionRequest), refs = [request.source, ...supporting.map(r => r.source)];
    const terminalNewline = request.recordedPromptTerminalNewline;
    need(original.kind === 'queen.additional-native-head-pose-request.v1' &&
      (original.tool ?? original.generationTool) === 'built-in image_gen' &&
      typeof original.prompt === 'string' && [false, true].includes(terminalNewline) &&
      sha(Buffer.from(original.prompt + (terminalNewline ? '\n' : ''))) === source.prompt.sha256 &&
      Array.isArray(original.references) && original.references.length === refs.length &&
      original.references.every((r, i) => same(r, refs[i])), 'Original observed acquisition request differs from its authoring adapter');
  } else need(request.recordedPromptTerminalNewline === undefined, 'Prompt newline declaration needs its original acquisition request');
  return parentAcquisitions;
}

/** Authoring-only paths and review records are consumed here, never retained as
 * runtime dependencies. Native observations must have an explicit material role.
 * A comparison image cannot silently become an ingredient of a new portrait. */
export async function readObservedHeadInput(input, {baseRgbSha256, sourcePhotoSha256, vertexCount, chartSize, replaySourcePhotometry}) {
  const record = await fileRecord(input,{limit:4*1024*1024});
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedObservedBytes(record,4*1024*1024)));
  exact(value, ['kind', 'baseRgbSha256', 'base', 'corrections', 'payloads', 'sources', 'review'], 'observed head authoring input');
  need(value.kind === 'observed-head-authoring-inputs-v1' && value.baseRgbSha256 === baseRgbSha256, 'Observed head authoring belongs to another base');
  const coverageCount=Array.isArray(value.corrections?.photographs?.patches)?value.corrections.photographs.patches.filter(p=>Object.hasOwn(p,'nativeHairCoverage')).length:0;
  need(coverageCount<=OBSERVED_HEAD_LIMITS.patches,'Observed native coverage count');
  need(Array.isArray(value.payloads) && value.payloads.length >= 3 && value.payloads.length <= OBSERVED_HEAD_LIMITS.payloads+coverageCount*2 && Array.isArray(value.sources) && value.sources.length >= 1 && value.sources.length <= OBSERVED_HEAD_LIMITS.nodes, 'Observed head authoring resource count');
  const records = [record], payloads = [], claimed = new Set(), known = new Map([[record.path, record]]);
  async function checked(r, {allowEmptyPinnedCode=false}={}) {
    exact(r, ['path', 'sha256', 'bytes'], 'observed file record');
    need(typeof r.path === 'string' && path.isAbsolute(r.path) && digest(r.sha256) && Number.isSafeInteger(r.bytes) && (r.bytes > 0 || (allowEmptyPinnedCode && r.bytes === 0 && r.sha256 === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')),
      'Invalid observed file record');
    const result = await fileRecord(r.path, {expected: r, limit:r.bytes});
    need(!known.has(result.path) || same(result, known.get(result.path)), 'Conflicting observed file records');
    if (!known.has(result.path)) {known.set(result.path, result); records.push(result);}
    return result;
  }
  async function json(r) {
    need(Number.isSafeInteger(r?.bytes)&&r.bytes>0&&r.bytes<=4*1024*1024,'Observed JSON resource limit');
    await checked(r);return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedObservedBytes(r,4*1024*1024)));
  }
  const guide = await checkedBase(value.base, {baseRgbSha256, sourcePhotoSha256, checked, json});
  for (const r of value.payloads) {
    need(r.bytes > 0 && r.bytes <= 32 * 1024 * 1024 && !/\.(queen|p)$/i.test(r.path), 'Observed head payload must be a bounded field or crop');
    payloads.push(await checked(r));
  }
  async function bytes(id, count) {
    const r = payloads[id]; need(Number.isSafeInteger(id) && r && r.bytes === count, 'Observed head payload length mismatch');
    const data = await readBoundedObservedBytes(r);
    need(data.byteLength === r.bytes && sha(data) === r.sha256, 'Observed payload changed while being read');
    claimed.add(id); return data;
  }
  const corrections = await decodeObservedHead(value.corrections, {vertexCount, chartSize, binary: bytes,
    array: async (id, count, Type) => {
      const b = await bytes(id, count * Type.BYTES_PER_ELEMENT), view = new DataView(b.buffer, b.byteOffset, b.byteLength), result = new Type(count);
      const getter = Type === Float32Array ? 'getFloat32' : Type === Uint16Array ? 'getUint16' : 'getUint32';
      for (let i = 0; i < count; i++) result[i] = view[getter](i * Type.BYTES_PER_ELEMENT, true);
      return result;
    }});
  need(claimed.size === payloads.length, 'Unclaimed observed head authoring payload');
  const fieldsSha256 = await observedHeadDataDigest(corrections.fields), approved = new Map(), coverageReviews = new Map(), pairedReviews=new Map(),photometricMaterials=new Map(),referenceMaterials=new Map();
  for (const source of value.sources) {
    exact(source, ['native', 'normalized', 'normalization', 'generation', 'request', 'prompt', 'roleReview'], 'observed head source');
    for (const r of Object.values(source)) await checked(r);
    const generation = await json(source.generation), role = await json(source.roleReview), request = await json(source.request);
    const normal=await json(source.normalization);
    normalization(normal, source.native, source.normalized);
    await checkedNativeAlpha(normal,request,generation,checked);
    await checkedGeneration(generation, source.native, json, 'Observed head native generation lineage mismatch');
    const parentAcquisitions = await checkedRequest(request, source, value.base, guide, checked, json);
    // The available tool receipt does not sign a request/output association.
    // Bind that association as the agent's explicit review, never as a tool proof.
    need(role.kind === 'observed-head-source-review-v1' && role.role === 'observed-head-material' && role.decision === 'accepted-for-local-correction' &&
      role.anatomyReviewed === true && role.productionAccepted === false && role.baseRgbSha256 === baseRgbSha256 &&
      role.nativeSha256 === source.native.sha256 && role.normalizedSha256 === source.normalized.sha256 &&
      role.requestSha256 === source.request.sha256 && role.promptSha256 === source.prompt.sha256 && role.generationSha256 === source.generation.sha256 &&
      role.requestOutputAssociation === 'agent-recorded', 'Observed head source has no bound material-role review');
    if (parentAcquisitions.length) {
      need(Array.isArray(role.parentAcquisitions) && role.parentAcquisitions.length === parentAcquisitions.length, 'Observed edited source needs every parent association reviewed');
      for (let i = 0; i < parentAcquisitions.length; i++) {
        const expected = parentAcquisitions[i], actual = role.parentAcquisitions[i];
        exact(actual, Object.keys(expected), 'observed parent acquisition review');
        need(Object.keys(expected).every(key => actual[key] === expected[key]), 'Observed parent acquisition association differs');
      }
    } else need(role.parentAcquisitions === undefined, 'Direct observed source cannot claim unused parent associations');
    if (request.comparisonOnly === true) {
      exact(role.promotion, ['kind', 'requestSha256', 'scope', 'evidence'], 'observed comparison promotion');
      need(role.promotion.kind === 'comparison-to-local-correction-v1' && role.promotion.requestSha256 === source.request.sha256 &&
        role.promotion.scope === 'bounded-local-correction', 'Observed comparison needs explicit local material promotion');
      await checked(role.promotion.evidence);
      if (role.userAnatomyVerdict !== undefined) need(same(role.userAnatomyVerdict, role.promotion.evidence), 'Observed promotion anatomy evidence differs');
    } else need(role.promotion === undefined, 'Observed promotion requires a comparison-only request');
    if (role.nativeHairCoverage !== undefined) {
      const coverage = await json(role.nativeHairCoverage);
      const encoded=['observed-native-hair-coverage-review-v3','observed-native-hair-coverage-review-v4'].includes(coverage.kind);
      const recovered=coverage.kind==='observed-native-hair-coverage-review-v2'||encoded;
      need((coverage.kind === 'observed-native-hair-coverage-review-v1'||recovered) && coverage.sourceSha256 === source.normalized.sha256 &&
        coverage.nativeMatteVisuallyReviewed === true && (recovered?coverage.originalSourceRgbFileUnchanged===true&&coverage.nativeForegroundRecoveryVisuallyReviewed===true&&coverage.nativeSkinOwnershipVisuallyReviewed===true:coverage.sourceRgbUnedited === true) && coverage.productionAccepted === false,
      'Native hair coverage needs its own source/matte review');
      const preparation = await json(coverage.preparation), matte = await json(preparation.nativeMatte);
      need(preparation.kind === 'queen.observed-hair-coverage.v1' && preparation.source.sha256 === source.normalized.sha256 &&
        (matte.kind === 'queen.native-observed-hair-matte.v1'||matte.kind === 'queen.reviewed-native-portrait-alpha.v1') && matte.sourceNormalized.sha256 === source.normalized.sha256 &&
        matte.sourceRgbEdited === false && preparation.rgbPolicy === (role.photometricPreparation?'source-photometry-before-native-premultiply-bilinear-sampling':recovered?'native-foreground-recovery-premultiply-before-bilinear-sampling':'native-rgb-premultiply-before-bilinear-sampling') &&
        preparation.confidencePolicy === (recovered?'native-and-actual-hair-exterior-with-native-skin-color-ownership-protected':'native-and-actual-hair-exterior-with-all-other-semantic-classes-protected') &&
        preparation.sourceAnatomyWarp === false && preparation.productionAccepted === false,
      'Native coverage preparation/source policy differs');
      for (const key of ['input','tool','nativeAlpha','nativeRgba','projection','canthalComparison','pixels','confidence']) await checked(preparation[key]);
      need(same(preparation.nativeAlpha,matte.nativeAlpha) && same(preparation.nativeRgba,matte.nativeRgba), 'Native coverage matte differs');
      need(matte.kind!=='queen.reviewed-native-portrait-alpha.v1'||recovered,'Native neural alpha requires recovered and reviewed coverage');
      if(recovered){
        if(matte.kind==='queen.reviewed-native-portrait-alpha.v1'){
          need(coverage.neuralAlphaEstimateReviewed===true,'Native neural alpha requires explicit coverage promotion');
          await validateObservedNeuralAlpha(matte,source.normalized,{checked,json,checkedCode:r=>checked(r,{allowEmptyPinnedCode:true})});
        }else for(const key of ['input','tool','parserCode','parserWeights','alphaAlgorithm','nativeLabels'])await checked(matte[key]);
        if(matte.nativeTrimap!==undefined)await checked(matte.nativeTrimap);
        const recovery=await json(preparation.foregroundRecovery),ownership=await json(preparation.nativeSkinOwnership);
        need(recovery.kind==='queen.native-hair-foreground-recovery.v1'&&same(recovery.nativeMatte,preparation.nativeMatte)&&same(recovery.sourceNormalized,source.normalized)&&same(recovery.nativeAlpha,matte.nativeAlpha)&&same(recovery.originalNativeRgba,matte.nativeRgba)&&
          recovery.rgbPolicy==='fixed-native-alpha-foreground-background-unmixing-uncertain-edge-only'&&recovery.workingColorSpace===(encoded?'encoded-srgb-native-composite':'linear-light-srgb-primary-IEC61966-2-1-transfer')&&recovery.residualUnits==='encoded-srgb-byte-levels'&&
          recovery.opaqueNativeRgbExact===true&&recovery.nativeAlphaExact===true&&recovery.originalNativeRgbFileUnchanged===true&&recovery.reconstructionIsConstraintNotGroundTruth===true&&Number.isFinite(recovery.metrics?.edgeResidualP99)&&recovery.metrics.edgeResidualP99<=3&&Number.isFinite(recovery.quantizedMetrics?.edgeResidualP99)&&recovery.quantizedMetrics.edgeResidualP99<=3&&recovery.productionAccepted===false,
        'Native foreground recovery provenance/constraint differs');
        for(const key of ['input','tool','solver','recoveredRgba','estimatedBackground'])await checked(recovery[key]);
        if(encoded){
          const colorModel=await json(coverage.colorModelComparison);
          need(coverage.nativeCompositeColorModelReviewed===true&&colorModel.kind==='queen.native-composite-color-model-review.v1'&&colorModel.selectedWorkingColorSpace==='encoded-srgb-native-composite'&&colorModel.textureInternalFormat==='RGBA8'&&colorModel.rendererColorimetryChanged===false&&colorModel.radiometricTruthClaim===false&&Number.isFinite(recovery.linearLightRecompositionMetrics?.edgeResidualP99),'Native composite color model differs');
          need(same(colorModel.selectedRecovery,preparation.foregroundRecovery),'Native composite color model selects another recovery');
          for(const key of ['renderer','coveragePreparer','comparison','selectedRecovery','nativeWholeReview'])await checked(colorModel[key]);
        }
        need(ownership.kind==='queen.observed-native-skin-ownership.v1'&&same(ownership.nativeMatte,preparation.nativeMatte)&&same(ownership.sourceNormalized,source.normalized)&&same(ownership.nativeLabels,matte.nativeLabels)&&ownership.role==='exclude-native-skin-from-observed-hair-confidence'&&ownership.outputAlphaChanged===false&&ownership.sourceRgbEdited===false&&ownership.productionAccepted===false,
        'Native skin ownership provenance differs');
        for(const key of ['input','tool','nativeLabels','mask','review'])await checked(ownership[key]);
      }
      coverageReviews.set(source.normalized.sha256, {record:role.nativeHairCoverage,preparation,coverage});
    }
    if(role.nativePairedTransport!==undefined){
      const review=await json(role.nativePairedTransport),preparation=await json(review.preparation);
      need(review.kind==='observed-native-confidence-transport-review-v1'&&review.sourceSha256===source.normalized.sha256&&review.pairedEndpointContinuityReviewed===true&&review.protectedFeaturesReviewed===true&&review.productionAccepted===false,'Native paired confidence transport needs its exact review');
      need(preparation.kind==='queen.observed-native-contact-transport.v1'&&same(preparation.sourceNormalized,source.normalized)&&preparation.sourceRgbChanged===false&&preparation.outputCoverageChanged===false&&preparation.protectedFeatureMaximumDisplacementPixels===0&&preparation.productionAccepted===false,'Native contact transport source/protection differs');
      const photograph=await json(preparation.photographPreparation),domain=photograph.nativeSamplingDomain;
      need(same(photograph.source,source.normalized)&&same(domain?.projection,photograph.projection)&&same(domain?.comparison,photograph.canthalComparison),'Native sampling domain source/projection differs from photograph');
      need(domain?.kind==='queen.native-observed-sampling-domain.v1'&&same(domain.source,source.normalized)&&domain.policy==='finite-mesh-forward-and-in-bounds-native-bilinear-sample'&&domain.confidenceIndependent===true&&domain.maskedRgbReconstructionClaim===false&&domain.sourceRgbChanged===false&&domain.outputCoverageChanged===false&&domain.productionAccepted===false,'Native sampling domain is not independently observed');
      if(photograph.innerHairline!==undefined){
        const inner=photograph.innerHairline,input=await json(photograph.input),policy=inner.policy;
        need(review.innerHairlineNativeReviewed===true&&isDeepStrictEqual(policy,input.innerHairline)&&isDeepStrictEqual(inner.foregroundSemanticClasses,[1,17])&&inner.backgroundExcluded===true&&inner.derivedRgbChanged===false&&photograph.rgbPolicy===(role.photometricPreparation?'source-photometry-before-native-bilinear-sampling-premultiplication':'native-bilinear-sampling-premultiplication-only')&&photograph.outputCoverageChanged===false,'Inner hairline must retain native RGB and exclude background');
        need(Number.isInteger(policy?.regionIndex)&&policy.regionIndex>=0&&policy.regionIndex<input.regions.length&&input.regions[policy.regionIndex].outerHairGuard&&Number.isFinite(policy.preserveInteriorPixels)&&policy.preserveInteriorPixels>=12&&policy.preserveInteriorPixels<=32,'Inner hairline local ownership policy differs');
        need(same(input.sourceNormalized,source.normalized)&&['joint-observed-skin-interior-preservation-v1','observed-hair-ear-contact-ownership-v2'].includes(input.nativeSkinInteriorGuard?.kind),'Inner hairline native source ownership differs');
        await checked(input.sourceAlignedLabels);await checked(input.actualLabels);
      }else need(review.innerHairlineNativeReviewed===undefined,'Unused inner hairline review');
      for(const key of ['input','tool','projection','canthalComparison','rgba'])await checked(photograph[key]);
      for(const key of ['input','tool','nativeCorrespondences','mapValues','protectedFeatureEvidence'])await checked(preparation[key]);
      const measured=await json(preparation.nativeCorrespondences);
      need(same(measured.comparison,photograph.canthalComparison)&&Number.isFinite(preparation.maximumNativeCorrespondenceResidualPixels)&&preparation.maximumNativeCorrespondenceResidualPixels>=0&&preparation.nativeCorrespondenceUncertaintyPixels===measured.uncertaintyPixels&&preparation.maximumNativeCorrespondenceResidualPixels<=measured.uncertaintyPixels,'Native contact transport exceeds measured correspondence uncertainty');
      if(preparation.localAdjustment!==undefined){
        const local=preparation.localAdjustment,localReview=await json(local.review),localMeasured=await json(local.nativeCorrespondences);
        need(review.additionalNativeCorrespondencesReviewed===true&&local.nativeAnatomyReviewed===true&&local.productionAccepted===false&&same(local.input?.review,local.review)&&same(local.input?.measurement,local.nativeCorrespondences),'Native contact transport local correspondence review differs');
        need(localReview.kind==='queen.native-local-material-correspondence-review.v1'&&localReview.sourceSha256===source.normalized.sha256&&localReview.measurementSha256===local.nativeCorrespondences.sha256&&localReview.nativeAnatomyReviewed===true&&localReview.productionAccepted===false&&same(localMeasured.comparison,photograph.canthalComparison),'Native contact transport local observation differs');
        need(Array.isArray(localReview.nativeEvidence)&&localReview.nativeEvidence.length>=1&&localReview.nativeEvidence.length<=8,'Native contact transport local evidence missing');
        for(const evidence of localReview.nativeEvidence)await checked(evidence);
      }else need(review.additionalNativeCorrespondencesReviewed===undefined,'Native contact transport claims unused local correspondences');
      await checked(domain.pixels);pairedReviews.set(source.normalized.sha256,{record:role.nativePairedTransport,preparation,photograph,domain});
    }
    if(role.photometricPreparation!==undefined){
      const material=await validateSourcePhotometry(role.photometricPreparation,{source:source.normalized,acquisition:source,reference:value.base.reference,vertexCount,chartSize,
        coverage:coverageReviews.get(source.normalized.sha256)?.preparation,paired:pairedReviews.get(source.normalized.sha256)?.photograph,
        json,checked,replay:replaySourcePhotometry});
      photometricMaterials.set(source.normalized.sha256,material);
    }else need(!coverageReviews.get(source.normalized.sha256)?.preparation.photometricPreparation&&!pairedReviews.get(source.normalized.sha256)?.photograph.photometricPreparation,
      'Photometry requires an explicit source material role');
    if(role.photometricPreparation===undefined&&corrections.photographs.patches.some(p=>p.sourceSha256===source.normalized.sha256)){
      const paired=pairedReviews.get(source.normalized.sha256);
      const material=await validateNativeObservedMaterial(paired?.preparation.photographPreparation??role.referenceChartPreparation,{source:source.normalized,coveragePreparation:coverageReviews.get(source.normalized.sha256)?.coverage.preparation,json,checked,replay:replaySourcePhotometry});
      referenceMaterials.set(source.normalized.sha256,material);
    }
    need(!approved.has(source.normalized.sha256), 'Duplicate observed source'); approved.set(source.normalized.sha256, source.roleReview.sha256);
  }
  for (const patch of corrections.photographs.patches) {
    need(approved.get(patch.sourceSha256) === patch.provenanceSha256 && patch.transportSha256 === fieldsSha256, 'Observed patch source/transport review mismatch');
    const native=referenceMaterials.get(patch.sourceSha256);
    if(!photometricMaterials.has(patch.sourceSha256))need(native&&sha(patch.pixels)===native.rgba.sha256&&isDeepStrictEqual(patch.crop,native.crop),'Native reference-chart material payload/crop differs');
    const photometric=photometricMaterials.get(patch.sourceSha256);
    if(photometric)need(patch.nativeHairCoverage&&sha(patch.pixels)===photometric.rgba.sha256&&isDeepStrictEqual(patch.crop,photometric.crop),'Photometry material payload/crop differs');
    if(patch.sampling.kind==='paired-native-confidence-transport-v2'){
      const r=pairedReviews.get(patch.sourceSha256),domain=patch.sampling.nativeDomain;
      need(r&&domain.reviewSha256===r.record.sha256&&sha(domain.pixels)===r.domain.pixels.sha256&&isDeepStrictEqual(domain.crop,r.domain.crop)&&sha(patch.pixels)===r.photograph.rgba.sha256&&isDeepStrictEqual(patch.crop,r.photograph.crop)&&sha(new Uint8Array(patch.sampling.values.buffer,patch.sampling.values.byteOffset,patch.sampling.values.byteLength))===r.preparation.mapValues.sha256,'Native contact transport payload/domain review differs');
      need(isDeepStrictEqual(patch.sampling.originPixelCenter,r.preparation.originPixelCenter)&&isDeepStrictEqual(patch.sampling.spacingPixels,r.preparation.spacingPixels)&&isDeepStrictEqual(patch.sampling.size,r.preparation.size),'Native contact transport grid differs');
    }
    if(patch.nativeHairCoverage){
      const c=patch.nativeHairCoverage,r=coverageReviews.get(patch.sourceSha256);
      need(r && c.reviewSha256===r.record.sha256 && c.matteSha256===r.preparation.nativeAlpha.sha256 &&
        sha(c.pixels)===r.preparation.pixels.sha256 && sha(c.confidence)===r.preparation.confidence.sha256 &&
        isDeepStrictEqual(c.crop,r.preparation.crop), 'Native hair coverage payload/review mismatch');
      if(c.kind==='native-observed-hair-coverage-partition-v2')need(r.coverage.kind==='observed-native-hair-coverage-review-v4'&&r.coverage.nativeCoveragePartitionReviewed===true&&r.coverage.coverageInterpolation==='measured-c1-partition-premultiplied-v2'&&isDeepStrictEqual(r.coverage.coverageSupport,c.support),'Native coverage partition needs its measured-site review');
      else need(r.coverage.kind!=='observed-native-hair-coverage-review-v4','Native coverage partition review cannot qualify legacy interpolation');
    }
  }
  const review = await json(value.review);
  need(review.kind === 'observed-head-correction-review-v1' && review.fieldsSha256 === fieldsSha256 && review.localCorrectionReviewed === true && review.photographsSha256 === await observedHeadDataDigest(corrections.photographs), 'Observed head correction has no exact local review');
  need(review.productionAccepted === false, 'A local correction review cannot qualify the whole portrait');
  need((review.scope === 'authoring-verified' && review.actualRendererForThisExactPayloadReviewed === false) ||
    (review.scope === 'actual-render-reviewed' && review.actualRendererForThisExactPayloadReviewed === true),
  'Observed correction review scope differs from exact renderer review');
  return {record, records, corrections, review: value.review};
}
