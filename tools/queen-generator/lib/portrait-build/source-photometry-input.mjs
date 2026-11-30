import {isDeepStrictEqual} from 'node:util';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {sha,noLinks,noPack} from '../photo-pipeline/lib/files.mjs';
import {decodeObservedHead} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-codec.mjs';
import {observedHeadDataDigest} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-bindings.mjs';

const need=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>isDeepStrictEqual(a,b);

/** Decode the bounded bytes that were hashed, never reopen after validation.
 * Node lacks openat: parent-component checks before/after are not an atomic
 * defence against hostile directory renames. Python source reads use dir_fd. */
export async function readBoundedObservedBytes(record,limit=32*1024*1024){
  need(Number.isSafeInteger(record?.bytes)&&record.bytes>0&&record.bytes<=limit&&!/\.(queen|p)$/i.test(record.path),'Observed byte resource limit');
  noPack(record.path);
  await noLinks(record.path);
  const handle=await fs.open(record.path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const before=await handle.stat();need(before.isFile()&&before.size===record.bytes,'Observed byte file size differs');
    const bytes=Buffer.alloc(record.bytes);let offset=0;
    while(offset<bytes.length){const result=await handle.read(bytes,offset,bytes.length-offset,offset);need(result.bytesRead>0,'Observed byte file truncated');offset+=result.bytesRead;}
    const after=await handle.stat();
    need(after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs&&sha(bytes)===record.sha256,'Observed byte file changed');
    await noLinks(record.path);return new Uint8Array(bytes);
  }finally{await handle.close();}
}

export async function validatePhotometryAntecedents(receipt,{source,acquisition,reference,vertexCount,chartSize,json,checked}){
  const input=await json(receipt.antecedentAuthoring);
  need(input.kind==='observed-head-authoring-inputs-v1'&&same(input.base?.reference,reference)&&Array.isArray(input.payloads)&&input.payloads.length<=64,
    'Photometry historical authoring/reference differs');
  const original=input.sources?.find(s=>same(s.normalized,source));
  need(original&&['native','normalized','normalization','generation','request','prompt'].every(k=>same(original[k],acquisition[k])),
    'Photometry historical acquisition differs');
  const role=await json(original.roleReview);
  need(role.kind==='observed-head-source-review-v1'&&role.role==='observed-head-material'&&role.decision==='accepted-for-local-correction'&&
    role.normalizedSha256===source.sha256&&role.productionAccepted===false,'Photometry historical material role differs');
  const buffers=[];
  const paths=new Set();let totalBytes=0;
  for(const r of input.payloads){
    need(typeof r.path==='string'&&Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=32*1024*1024&&!paths.has(r.path),'Historical payload duplicate/size invalid');
    paths.add(r.path);totalBytes+=r.bytes;
  }
  need(totalBytes<=128*1024*1024,'Historical payload cumulative limit');
  for(const r of input.payloads){
    need(r.bytes<=32*1024*1024&&!/\.(queen|p)$/i.test(r.path),'Historical payload resource limit');
    await checked(r);buffers.push(await readBoundedObservedBytes(r));
  }
  const binary=async(id,count)=>{const b=buffers[id];need(Number.isSafeInteger(id)&&b&&b.length===count,'Historical payload size differs');return b;};
  const corrections=await decodeObservedHead(input.corrections,{vertexCount,chartSize,binary,array:async(id,count,Type)=>{
    const bytes=await binary(id,count*Type.BYTES_PER_ELEMENT),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),values=new Type(count);
    const getter=Type===Float32Array?'getFloat32':Type===Uint16Array?'getUint16':'getUint32';
    for(let i=0;i<count;i++)values[i]=view[getter](i*Type.BYTES_PER_ELEMENT,true);return values;
  }});
  const review=await json(input.review);
  need(review.kind==='observed-head-correction-review-v1'&&review.localCorrectionReviewed===true&&review.productionAccepted===false&&
    review.photographsSha256===await observedHeadDataDigest(corrections.photographs)&&review.fieldsSha256===await observedHeadDataDigest(corrections.fields),
    'Photometry historical payload review differs');
  const matches=corrections.photographs.patches.filter(p=>p.sourceSha256===source.sha256);
  need(matches.length===1&&matches[0].provenanceSha256===original.roleReview.sha256,'Photometry historical patch role differs');
  const patch=matches[0];
  for(const name of ['material','coverage']){
    const ancestor=receipt.antecedents?.[name];need(ancestor,'Photometry historical preparation missing');
    const report=await json(ancestor.preparation);await checked(ancestor.toolSnapshot);
    need(ancestor.toolSnapshot.sha256===report.tool?.sha256&&ancestor.toolSnapshot.bytes===report.tool?.bytes,'Historical tool snapshot differs');
    await checked(report.input);need(same(report.source,source),'Historical preparation source differs');
    if(name==='material'){
      await checked(report.rgba);need(sha(patch.pixels)===report.rgba.sha256&&same(patch.crop,report.crop),'Historical material payload differs');
    }else{
      await checked(report.pixels);await checked(report.confidence);
      need(patch.nativeHairCoverage&&sha(patch.nativeHairCoverage.pixels)===report.pixels.sha256&&sha(patch.nativeHairCoverage.confidence)===report.confidence.sha256&&same(patch.nativeHairCoverage.crop,report.crop),'Historical coverage payload differs');
    }
  }
}

/** A native observed payload cannot evade replay by omitting the photometry flag. */
export async function validateNativeObservedMaterial(preparation,{source,coveragePreparation,json,checked,replay}){
  need(preparation&&typeof replay==='function','Native observed material requires preparation provenance and confined native replay');
  const report=await json(preparation),input=await json(report.input);
  need(report.kind==='queen.observed-contact-photo.v1'&&same(report.source,source)&&same(input.sourceNormalized,source)&&
    report.rgbPolicy==='native-bilinear-sampling-premultiplication-only'&&!report.photometricPreparation&&!input.photometricPreparation,
    'Native observed material policy differs');
  let count=0;
  async function inventory(value,depth=0){
    need(depth<=24,'Native material input nesting exceeds bound');
    if(!value||typeof value!=='object')return;
    if(!Array.isArray(value)&&Object.keys(value).sort().join(',')==='bytes,path,sha256'){
      need(++count<=256&&value.bytes<=64*1024*1024&&!/\.(queen|p)$/i.test(value.path),'Native material input resource limit');
      await checked(value);return;
    }
    for(const child of Object.values(value))await inventory(child,depth+1);
  }
  await inventory(report);await inventory(input);
  let cover,coverageInput;
  if(coveragePreparation){
    cover=await json(coveragePreparation);coverageInput=await json(cover.input);
    need(same(cover.source,source)&&same(coverageInput.sourceNormalized,source)&&!cover.photometricPreparation&&!coverageInput.photometricPreparation,'Undeclared photometry in native coverage');
    await inventory(cover);await inventory(coverageInput);
  }
  await replay({kind:'queen.source-material-admission.v1',material:preparation,...(coveragePreparation?{coverage:coveragePreparation}:{})});
  if(cover){await inventory(cover);await inventory(coverageInput);}
  await inventory(report);await inventory(input);return report;
}

/** Authoring-only capability. A hash receipt alone never admits derived RGB. */
export async function validateSourcePhotometry(binding,{source,acquisition,reference,vertexCount,chartSize,coverage,paired,json,checked,replay}){
  need(typeof replay==='function','Source photometry requires confined native pixel replay');
  const review=await json(binding);
  need(review.kind==='queen.source-photometry-role.v1'&&review.productionAccepted===false&&
    same(review.sourceNormalized,source)&&same(review.reference,reference), 'Photometry role/source/reference differs');
  const receipt=await json(review.receipt),material=await json(review.material),cover=await json(review.coverage);
  need(receipt.kind==='queen.source-photometry.v1'&&receipt.productionAccepted===false&&same(receipt.sourceNormalized,source)&&
    same(receipt.reference,reference)&&same(review.evidence,receipt.evidence),'Photometry calibration provenance differs');
  for(const key of ['input','tool','sourceNormalized','foreground','reference','evidence','derivedNormalized','derivedForeground'])await checked(receipt[key]);
  need(receipt.implementations&&Object.keys(receipt.implementations).length===5,'Photometry implementation bindings missing');
  for(const r of Object.values(receipt.implementations))await checked(r);
  await validatePhotometryAntecedents(receipt,{source,acquisition,reference,vertexCount,chartSize,json,checked});
  need(material.kind==='queen.observed-contact-photo.v1'&&same(material.source,source)&&same(material.photometricPreparation,review.receipt)&&
    material.rgbPolicy==='source-photometry-before-native-bilinear-sampling-premultiplication'&&material.productionAccepted===false&&
    cover.kind==='queen.observed-hair-coverage.v1'&&same(cover.source,source)&&same(cover.photometricPreparation,review.receipt)&&
    cover.rgbPolicy==='source-photometry-before-native-premultiply-bilinear-sampling'&&same(cover,coverage),
    'Photometry must bind both actual RGB sampling paths');
  need(!paired||same(paired,material),'Photometry material differs from paired transport material');
  const consumed=[];
  async function inventory(value,depth=0){
    need(depth<=24,'Photometry input nesting exceeds bound');
    if(!value||typeof value!=='object')return;
    if(!Array.isArray(value)&&Object.keys(value).sort().join(',')==='bytes,path,sha256'){
      need(consumed.length<256&&value.bytes<=64*1024*1024&&!/\.(queen|p)$/i.test(value.path),'Photometry input resource limit');
      consumed.push(await checked(value));return;
    }
    for(const child of Object.values(value))await inventory(child,depth+1);
  }
  await inventory(receipt);
  const evidence=await json(receipt.evidence);
  need(evidence.kind==='queen.source-photometry-calibration.v1'&&same(evidence.sourceNormalized,source)&&
    same(evidence.reference,reference)&&same(evidence.transform,receipt.transform),'Photometry evidence does not bind parameters');
  await inventory(evidence);
  const parameterReview=await json(evidence.parameterReview);
  need(parameterReview.kind==='queen.source-photometry-parameter-review.v1'&&same(parameterReview.sourceNormalized,source)&&
    same(parameterReview.reference,reference)&&same(parameterReview.transform,receipt.transform)&&parameterReview.scope==='experimental-only'&&
    parameterReview.productionAccepted===false,'Photometry parameter review differs');
  await inventory(parameterReview);
  for(const report of [material,cover]){
    const input=await json(report.input);
    const allowed=new Set(['kind','projection','canthalComparison','sourceNormalized','actualLabels','sourceAlignedLabels','photometricPreparation',
      ...(report===material?['baseRgba','nativeSkinOwnership','protectedSemanticClasses','protectedFeatherPixels','regions','nativeSkinInteriorGuard','emitNativeSamplingDomain','innerHairline']:
        ['nativeMatte','foregroundRecovery','baseLabels','nativeSkinOwnership','verticalSupport'])]);
    need(Object.keys(input).every(k=>allowed.has(k)),'Unknown photometric sampling input field');
    await inventory(input);await inventory(report);
    need(same(input.photometricPreparation,review.receipt),'Photometry input/receipt differs');
    need(same(input.sourceNormalized,report.source),'Photometry input/source differs');
    for(const key of ['projection','canthalComparison',...(report===cover?['nativeMatte','foregroundRecovery','nativeSkinOwnership']:[])]){
      need(same(input[key],report[key]),`Photometry input/report ${key} differs`);
    }
    for(const key of ['tool','projection','canthalComparison'])await checked(report[key]);
  }
  await checked(material.rgba);await checked(cover.pixels);await checked(cover.confidence);
  await replay({kind:'queen.source-photometry-admission.v1',receipt:review.receipt,material:review.material,coverage:review.coverage});
  // Replay must not make mutations invisible to the authoring record inventory.
  await checked(binding);
  for(const r of consumed)await checked(r);
  for(const r of [review.receipt,review.material,review.coverage,material.rgba,cover.pixels,cover.confidence])await checked(r);
  return material;
}
