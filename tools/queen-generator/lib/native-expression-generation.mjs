import {fileRecord,readJson,canonical} from './photo-pipeline/lib/files.mjs';
import {validateObservedHeadBase} from './portrait-build/observed-head-input.mjs';

const need=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>a?.path===b?.path&&a?.sha256===b?.sha256&&a?.bytes===b?.bytes;
const json=async r=>(await readJson((await fileRecord(r.path,{expected:r})).path,{expected:r})).value;

/** A native tool acquisition remains its original receipt type. The review
 * binds the request/output association as agent-recorded, never tool-signed.
 * Normalization is replayed in the Python preparer before native fitting. */
async function acquisition(source,{base,guide,allowedReferences},visited=new Set()){
 need(visited.size<8&&!visited.has(source.request?.path),'Native acquisition lineage is cyclic or too deep');
 const lineage=new Set(visited);lineage.add(source.request?.path);
 for(const k of ['native','generation','request','prompt']){
  need(source?.[k],'Missing native acquisition '+k);await fileRecord(source[k].path,{expected:source[k]});
 }
 const [generation,request]=await Promise.all(['generation','request'].map(k=>json(source[k])));
 need(generation.schema==='queen.imagegen-native-acquisition-output.v1'&&generation.backend==='built-in image_gen'&&generation.nativeBytesUnmodified===true&&generation.nativeSquareOutput===true&&same(generation.preservedNativeCopy,source.native),'Preserved native acquisition differs');
 need(generation.originalBuiltInOutput?.sha256===source.native.sha256&&generation.originalBuiltInOutput?.bytes===source.native.bytes,'Original native byte provenance differs');
 need(same(generation.request,source.request)&&same(generation.prompt,source.prompt),'Native request/output association differs');
 need(request.schema==='queen.imagegen-native-acquisition-request.v1'&&request.mode==='builtin-imagegen-only'&&same(request.prompt,source.prompt),'Typed native acquisition request required');
 need(request.backend==='built-in image_gen'&&request.sourcePhotoSha256===base.original.sha256&&request.approvedBaseSha256===base.approved.sha256&&same(request.baseApproval,base.approval)&&same(request.photoPreparation,base.preparation)&&request.promptSha256===source.prompt.sha256,'Native acquisition approved-base binding differs');
 need(Array.isArray(request.references)&&request.references.length>=1&&request.references.length<=3&&canonical(request.references)===canonical(generation.referencedInputs),'Native tool references differ');
 const parents=request.parentAcquisitions??[];
 need(Array.isArray(parents)&&parents.length<=3,'Bounded explicit native acquisition parents required');
 const parentPhotos=[],parentRelations=[];
 for(const record of parents){
  const p=await json(record),parent={native:p.preservedNativeCopy,generation:record,request:p.request,prompt:p.prompt};
  await acquisition(parent,{base,guide,allowedReferences:[]},lineage);
  // Some preserved requests cite a rejected earlier attempt for context while
  // editing the original again. Only the actual references grant input use.
  const usedAsToolReference=request.references.some(r=>same(r,parent.native));
  parentRelations.push({generation:record,native:parent.native,usedAsToolReference});
  if(usedAsToolReference)parentPhotos.push(parent.native);
 }
 const allowed=[base.approved,guide,...allowedReferences,...parentPhotos];
 for(const r of request.references){await fileRecord(r.path,{expected:r});need(allowed.some(a=>same(a,r)),'Unbound or foreign native reference');}
 need(request.references.some(r=>same(r,request.source)),'Native request source is not an actual tool reference');
 need(request.references.some(r=>same(r,base.approved)||same(r,guide)),'Approved identity reference missing');
 return {request,generation,parentRelations};
}

export async function validateNativeAcquiredPhoto(source,{base,guide,allowedReferences=[]}){
 const acquired=await acquisition(source,{base,guide,allowedReferences});
 for(const k of ['normalized','normalization']){need(source[k],'Missing native acquisition '+k);await fileRecord(source[k].path,{expected:source[k]});}
 const normal=await json(source.normalization);
 need(normal.schema==='queen.assisted-photo-normalization.v1'&&normal.operation==='square-lanczos-to-768-v1'&&normal.creativeRetouch===false&&normal.originalPreserved===true&&same(normal.source,source.native)&&same(normal.output,source.normalized),'Native expression normalization differs');
 return {...acquired,normalization:normal};
}

export async function validateNativeExpression(receipt,frame,anchor,rootHash){
 need(receipt.schema==='queen.native-expression-generation.v1'&&receipt.status==='complete'&&receipt.autonomousGenerationClaim===false,'Explicit native expression receipt required');
 const base=receipt.base;
 const {guide}=await validateObservedHeadBase(base,{baseRgbSha256:base.reference.sha256,sourcePhotoSha256:base.original.sha256});
 need(guide.sha256===rootHash&&anchor.source?.sha256===rootHash,'Native expression belongs to another head root');
 const f=receipt.frame;
 need(f&&f.id===frame.id&&f.anchor===frame.anchor&&f.channel===frame.channel&&f.amount===(frame.amount??1)&&same(f.rgb,frame.rgb)&&frame.generationId===f.id,'Native expression frame differs');
 need(f.amount===1&&Number.isInteger(f.anchor)&&f.anchor>=0&&f.anchor<5&&(f.channel==='jawOpen'||f.channel==='blink'&&f.anchor===0),'Unsupported native portrait expression');
 let anchorNative;
 if(f.anchor===0)need(anchor.rgb.sha256===base.reference.sha256,'Frontal expression anchor differs');
 else{
  const evidence=anchor.nativeImageGenEvidence;
  need(evidence&&same(evidence.normalized,anchor.rgb),'Angular expression needs its real native head acquisition');
  await validateNativeAcquiredPhoto(evidence,{base,guide,allowedReferences:[]});anchorNative=evidence.native;
 }
 const source=receipt.source;
 need(same(source.normalized,f.rgb),'Native expression normalized pixels differ');
 const acquired=await validateNativeAcquiredPhoto(source,{base,guide,allowedReferences:anchorNative?[anchorNative]:[]});
 if(anchorNative)need(acquired.request.references.some(r=>same(r,anchorNative)),'Angular expression was not referenced to its acquired head anchor');
 need(canonical(acquired.request.expression)===canonical(f.channel==='jawOpen'?{jawOpen:1,mouthWidth:0}:{blink:1}),'Native request expression differs');
 const review=await json(receipt.review);
 need(review.kind==='native-expression-role-review-v1'&&review.decision==='accepted-as-native-expression-source'&&review.anatomyReviewed===true&&review.productionAccepted===false&&review.requestOutputAssociation==='agent-recorded','Native expression needs its own source-role review');
 for(const [k,expected]of Object.entries({sourcePhotoSha256:base.original.sha256,referenceSha256:base.reference.sha256,anchorRgbSha256:anchor.rgb.sha256,nativeSha256:source.native.sha256,normalizedSha256:source.normalized.sha256,requestSha256:source.request.sha256,promptSha256:source.prompt.sha256,generationSha256:source.generation.sha256}))need(review[k]===expected,'Native expression review binding differs: '+k);
 need(review.id===f.id&&review.anchor===f.anchor&&review.channel===f.channel&&review.amount===f.amount,'Native expression reviewed role differs');
 return true;
}
