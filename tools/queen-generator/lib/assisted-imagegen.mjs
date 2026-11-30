import path from 'node:path';
import {validateNativeImageAlpha} from './native-image-alpha.mjs';
import {readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const requireThat=(v,message)=>{if(!v)throw new Error(message);};
const sameFile=(a,b)=>a?.path===b?.path&&a?.sha256===b?.sha256&&a?.bytes===b?.bytes;
export async function checkedAssisted(r){
 requireThat(r&&path.isAbsolute(r.path),'Explicit assisted file required');
 const p=await realpath(r.path),b=await readFile(p);
 requireThat(p===r.path&&sha(b)===r.sha256&&b.length===r.bytes,'Assisted evidence changed');
 return b;
}
const json=async r=>JSON.parse(await checkedAssisted(r));
export async function validateAssistedPhoto(evidence,sourceHash,rootHash,depth=0){
 requireThat(depth<=8,'Assisted edit lineage is too deep');
 const [r,o,n]=await Promise.all([json(evidence.request),json(evidence.output),json(evidence.normalization)]);
 await checkedAssisted(evidence.prompt);await checkedAssisted(r.source);await checkedAssisted(o.image);await checkedAssisted(n.output);
 requireThat(o.schema==='queen.assistant-imagegen-output.v1'&&o.backend==='built-in image_gen'&&r.backend==='built-in image_gen'&&r.sourcePhotoSha256===sourceHash&&r.promptSha256===evidence.prompt.sha256,'Explicit assisted ImageGen request required');
 requireThat(n.schema==='queen.assisted-photo-normalization.v1'&&n.operation==='square-lanczos-to-768-v1'&&sameFile(n.source,o.image)&&n.creativeRetouch===false,'Explicit normalization required');
 await validateNativeImageAlpha(n,r,o,checkedAssisted);
 if(r.parentImageEvidence){
  const parent=await validateAssistedPhoto(r.parentImageEvidence,sourceHash,rootHash,depth+1);
  requireThat(r.parentImageId===r.parentImageEvidence.id&&sameFile(r.source,parent.output.image),'Assisted parent differs');
 }else requireThat(r.source.sha256===rootHash,'Assisted edit does not originate from original photo');
 const references=r.referenceImages??[];
 requireThat(Array.isArray(references)&&references.length<=3,'Bounded assisted reference images required');
 const inputPaths=[r.source.path];
 for(const reference of references){
  requireThat(['oral-anatomy','identity','pose'].includes(reference.role),'Explicit assisted reference role required');
  const photo=await validateAssistedPhoto(reference.evidence,sourceHash,rootHash,depth+1);
  inputPaths.push(photo.output.image.path);
 }
 if(Object.hasOwn(r,'referencedImagePaths'))requireThat(JSON.stringify(r.referencedImagePaths)===JSON.stringify(inputPaths),'Assisted tool image inputs differ');
 return {request:r,output:o,normalization:n};
}
export async function validateAssistedRoot(source,root,preparation){
 await checkedAssisted(source);await checkedAssisted(root);let p=await json(preparation),effectiveSource=source;
 if(p.schema==='queen.assisted-approved-base-preparation.v1'){
  const approval=await json(p.baseApproval);
  requireThat(sameFile(p.originalSource,source)&&approval.schema==='queen.assisted-base-approval.v1'&&sameFile(approval.original,source)&&approval.baseApproved===true&&approval.posesAuthorized===true&&approval.fullPortraitConfirmationPending===false&&typeof approval.fullPortraitUserReply==='string'&&approval.fullPortraitUserReply.length>0,'Explicit complete portrait approval required');
  effectiveSource=approval.approvedBase;await checkedAssisted(effectiveSource);
  const composition=await json(approval.composition);
  requireThat(composition.schema==='queen.assisted-local-base-composition.v1'&&sameFile(composition.source,source)&&sameFile(composition.output,effectiveSource)&&sameFile(p.neutralGrayGuide,root),'Approved base composition differs');
  p=await json(p.preparation);
 }
 requireThat(p.schema==='queen.head.photo-preparation.v1'&&p.inputs.input.sha256===effectiveSource.sha256&&sameFile(p.outputs.neutralGrayGuide,root),'Assisted original preparation differs');
 await checkedAssisted(p.inputs.input);
}
export async function validateAssistedExpression(v,node,track,head){
 const root=head[0].source.sha256,f=v.frame;
 requireThat(v.schema==='queen.assisted-expression-generation.v1'&&v.status==='complete'&&v.autonomousGenerationClaim===false&&v.rootPhoto.sha256===root,'Explicit assisted expression receipt required');
 await validateAssistedRoot(v.sourcePhoto,v.rootPhoto,v.photoPreparation);
 requireThat(f.id===track.id&&f.anchor===track.anchor&&f.channel===track.channel&&f.amount===(track.amount??1)&&sameFile(f.rgb,node.rgb)&&node.generationId===f.evidence.id,'Assisted expression frame differs');
 const photo=await validateAssistedPhoto(f.evidence,v.sourcePhoto.sha256,root),r=photo.request;
 requireThat(sameFile(photo.normalization.output,node.rgb),'Assisted expression pixels differ');
 if(track.channel==='jawOpen')requireThat(r.expression?.jawOpen===(track.amount??1)&&r.expression?.mouthWidth===0,'Assisted jaw channel differs');
 else requireThat(track.channel==='blink'&&r.channel==='blink'&&r.amount===(track.amount??1),'Assisted blink channel differs');
 if(track.anchor===0)requireThat(r.source.sha256===root,'Assisted frontal source differs');
 else{
  const a=await validateAssistedPhoto(head[track.anchor].assistedImageGenEvidence,v.sourcePhoto.sha256,root);
  requireThat(sameFile(r.source,a.output.image)&&a.normalization.output.sha256===head[track.anchor].rgb.sha256,'Assisted head anchor differs');
 }
 return true;
}
