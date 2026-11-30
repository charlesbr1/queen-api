import fs from 'node:fs/promises';import path from 'node:path';
import {readJson,fileRecord,freshJson,copyExclusive,canonical,within,noLinks} from './files.mjs';
import {imageRecord} from './images.mjs';import {requireThat,cancelled} from './errors.mjs';
import {prepareNativeCaption,verifyNativeCaption} from './native-prompt-expansion.mjs';
const keys=(x,k)=>x&&canonical(Object.keys(x).sort())===canonical([...k].sort());
export function validateAcquisitionPolicy(policy,runtime){
 requireThat(keys(policy,['schema','attempts','prompt'])&&policy.schema==='queen.head.acquisition-policy.v1'&&policy.attempts===1&&typeof policy.prompt==='string'&&policy.prompt.trim().length>0&&policy.prompt.length<=4096,'CONFIG','One explicit bounded acquisition request required');
 requireThat(runtime.recipe.nativePosePolicy&&runtime.recipe.neutralViewPolicy&&runtime.recipe.observedBank,'CONFIG','Acquisition needs absolute pose and whole-bank qualification');
}
export async function bindAcquisitionInputs(runtime,inputs){
 const config=runtime.nativeAcquisitionInputs;if(config===undefined)return [];
 requireThat(runtime.recipe.nativeAcquisition&&Array.isArray(config)&&config.length<=runtime.recipe.rawRequests.length,'CONFIG','Bounded declared acquisition observations required');
 const seen=new Set(),rows=[];
 for(const entry of config){
  requireThat(keys(entry,['pointId','observation'])&&entry.observation?.sha256&&runtime.recipe.rawRequests.some(r=>r.pointId===entry.pointId)&&!seen.has(entry.pointId),'CONFIG','One acquisition observation per requested point');seen.add(entry.pointId);
  const doc=await readJson(entry.observation.path,{expected:entry.observation}),d=doc.value;
  requireThat(d.schema==='queen.head.acquisition-observation.v1'&&d.provenance?.kind==='authorized-observation'&&d.request?.pointId===entry.pointId&&Array.isArray(d.inventory)&&d.inventory.length>0&&d.inventory.length<=1200,'CONTRACT','Explicit author observation document required for a pre-existing acquisition input');
  requireThat(new Set(d.inventory.map(r=>r.path)).size===d.inventory.length,'CONTRACT','Duplicate acquisition inventory');
  inputs.push({role:'acquisition.'+entry.pointId+'.document',...doc.record});
  for(let i=0;i<d.inventory.length;i++)inputs.push({role:'acquisition.'+entry.pointId+'.'+i,...await fileRecord(d.inventory[i].path,{expected:d.inventory[i]})});
  rows.push({pointId:entry.pointId,document:doc.record});
 }
 return rows;
}
export async function importAcquisition(ctx,out,source,request,documentRecord,{inferenceRun=false}={}){
 cancelled(ctx.signal);await noLinks(out);const doc=await readJson(documentRecord.path,{expected:documentRecord}),d=doc.value;
 requireThat(d.schema==='queen.head.acquisition-observation.v1'&&d.rootPhoto.sha256===source.sha256&&d.request.pointId===request.pointId&&d.request.yaw===request.yaw&&d.request.pitch===request.pitch&&d.request.prompt===request.prompt,'CONTRACT','Acquisition source, point or request differs');
 requireThat(inferenceRun===(d.provenance.kind==='native-acquisition'),'CONTRACT','Acquisition inference accounting differs');
 const folder=path.join(out,'acquisition-import');await fs.mkdir(folder,{mode:0o700});const copies=[];
 const document=await copyExclusive(documentRecord.path,path.join(folder,'observation.json'),documentRecord);
 for(let i=0;i<d.inventory.length;i++){
  cancelled(ctx.signal);const origin=d.inventory[i],local=await copyExclusive(origin.path,path.join(folder,'file-'+i+path.extname(origin.path)),origin);copies.push({origin,local});
 }
 cancelled(ctx.signal);const mapping=path.join(folder,'mapping.json');await freshJson(mapping,copies);
 const verifySource=await fileRecord(ctx.runtime.sources.acquisitionVerify),verifier=await copyExclusive(verifySource.path,path.join(folder,'verify-native-acquisition.py'),verifySource);
 // The executable is the current pinned verifier. Its copied bytes are retained
 // as proof, never executed from a historic acquisition journal.
 const authorizedObservationSha256=d.provenance.kind==='authorized-observation'?ctx.nativeAcquisitionInputs?.find(r=>r.pointId===request.pointId&&r.document.sha256===document.sha256)?.document.sha256:null;
 requireThat(d.provenance.kind!=='authorized-observation'||authorizedObservationSha256===document.sha256,'CONTRACT','Author observation is not explicitly authorized by this job');
 const output=path.join(folder,'verification.json');await ctx.run({executable:'python',args:[verifySource.path,'--observation',document.path,'--mapping',mapping,...(authorizedObservationSha256?['--authorization',authorizedObservationSha256]:[]),'--output',output]},{out:folder});cancelled(ctx.signal);
 const verification=await readJson(output),result=verification.value.result;
 requireThat(verification.value.schema==='queen.head.acquisition-verification.v1'&&verification.value.documentSha256===document.sha256&&result.rootPhoto.sha256===source.sha256&&canonical(result.request)===canonical(d.request)&&result.inventory.length===copies.length,'CONTRACT','Current acquisition verification differs');
 const image=await imageRecord(result.image.path,{size:768,expected:result.image});
 const proof={schema:'queen.head.acquisition-import.v1',pointId:request.pointId,rootSourceSha256:source.sha256,document,origin:documentRecord,copies,output:image,inferenceRun,verification:verification.record,verifier,authorizedObservationSha256};
 await freshJson(path.join(folder,'import.json'),proof);const receipt=await fileRecord(path.join(folder,'import.json'));
 return {...d.request,rgb:image.path,sha256:image.sha256,nativeAcquisition:{schema:'queen.head.acquired-observation.v1',receipt,documentSha256:document.sha256,inferenceRun}};
}
export async function readAcquisition(ctx,root,source,request,binding,rgb){
 requireThat(binding?.schema==='queen.head.acquired-observation.v1'&&within(root,binding.receipt.path),'CONTRACT','Bound acquisition receipt required');
 const {value:p}=await readJson(binding.receipt.path,{expected:binding.receipt}),folder=path.dirname(binding.receipt.path);
 requireThat(p.schema==='queen.head.acquisition-import.v1'&&p.pointId===request.pointId&&p.rootSourceSha256===source.sha256&&p.document.sha256===binding.documentSha256&&p.inferenceRun===binding.inferenceRun,'CONTRACT','Acquisition binding differs');
 for(const r of[p.document,p.verification,p.verifier,...p.copies.map(c=>c.local)]){requireThat(within(folder,r.path),'CONTRACT','Acquisition evidence escaped stage');await fileRecord(r.path,{expected:r});}
 requireThat(!p.authorizedObservationSha256||ctx.nativeAcquisitionInputs?.some(r=>r.pointId===request.pointId&&r.document.sha256===p.authorizedObservationSha256),'CONTRACT','Selected author observation lacks job authorization');
 const d=(await readJson(p.document.path)).value,v=(await readJson(p.verification.path)).value;
 if(ctx.runtime.recipe?.nativePromptInstructionPolicy)await verifyNativeCaption(ctx,binding.promptExpansion,
  {...request,prompt:ctx.runtime.recipe.nativeAcquisition.prompt},request,d.references.map(r=>r.image));
 requireThat(p.inferenceRun===(d.provenance.kind==='native-acquisition')&&(p.authorizedObservationSha256===null)===(d.provenance.kind==='native-acquisition'),'CONTRACT','Acquisition provenance/accounting differs');
 requireThat(canonical(d.inventory)===canonical(v.result.inventory)&&canonical(d.inventory)===canonical(p.copies.map(c=>c.origin)),'CONTRACT','Acquisition copied inventory differs');
 requireThat((await fileRecord(ctx.runtime.sources.acquisitionVerify)).sha256===p.verifier.sha256,'CONTRACT','Acquisition verifier changed');
 requireThat(canonical(d.request)===canonical(request)&&d.request.prompt===request.prompt&&v.documentSha256===p.document.sha256&&canonical(v.result.request)===canonical(request)&&v.result.rootPhoto.sha256===source.sha256&&canonical(v.result.image)===canonical(p.output)&&v.result.inventory.length===p.copies.length,'CONTRACT','Acquisition request or verification differs');
 requireThat(p.output.path===rgb.path&&p.output.sha256===rgb.sha256,'CONTRACT','Selected acquired photograph differs');await imageRecord(rgb.path,{size:768,expected:rgb});
 return p;
}

async function guideEvidence(ctx,candidate){
 const correction=candidate.nativeCorrection,parent=correction?{...candidate,rgb:correction.parent.path,sha256:correction.parent.sha256,nativeCorrection:undefined}:candidate;
 const {nativeHeadReference}=await import('./neutral-correction.mjs');const ref=await nativeHeadReference(ctx,parent);
 const raw={kind:'raw',manifest:parent.nativeGeneration?.manifest??await fileRecord(path.join(ctx.stagePaths.rawManifest,'manifest.json')),receipt:await fileRecord(ref.receipt,{expected:{sha256:ref.receiptSha256}}),helper:await fileRecord(ctx.runtime.sources.flux),support:await fileRecord(ctx.runtime.sources.fluxSupport)};
 if(!correction)return raw;
 return{kind:'neutral-edit',parent:raw,generation:{manifest:correction.manifest,receipt:correction.receipt,helper:await fileRecord(ctx.runtime.sources.expressionFlux),support:await fileRecord(ctx.runtime.sources.fluxSupport)}};
}
export async function acquireObservation(ctx,out,source,initial,candidate,{mouthClosed,eyesRejected,poseAccepted}={}){
 if(!ctx.runtime.recipe.nativeAcquisition)return null;
 let request={pointId:initial.pointId,yaw:initial.yaw,pitch:initial.pitch,prompt:ctx.runtime.recipe.nativeAcquisition.prompt};
 const entry=ctx.nativeAcquisitionInputs?.find(r=>r.pointId===initial.pointId);
 if(entry){const {value:d}=await readJson(entry.document.path,{expected:entry.document});return importAcquisition(ctx,out,source,{...request,prompt:d.request.prompt},entry.document,{inferenceRun:d.provenance.kind==='native-acquisition'});}
 if(!mouthClosed||!eyesRejected||!poseAccepted)return null;
 requireThat(!ctx.runtime.nativeAttemptCache,'NATIVE_ACQUISITION_INPUT_MISS','No explicit acquisition observation; cache-only recovery stops before FLUX');
 const prepared=await prepareNativeCaption(ctx,out,request,[{path:candidate.rgb,sha256:candidate.sha256},source]);request=prepared.frame;
 const manifest=path.join(out,'acquisition-manifest.json'),native=path.join(out,'acquisition-native');
 await freshJson(manifest,{schema:'queen.head.acquisition-input.v1',rootPhoto:source,request,guide:await guideEvidence(ctx,candidate)});
 await ctx.run({executable:'pythonFlux',args:[ctx.runtime.sources.acquisitionFlux,'--manifest',manifest,'--output',native]},{out:native,manifest});cancelled(ctx.signal);
 const acquired=await importAcquisition(ctx,out,source,request,await fileRecord(path.join(native,'observation.json')),{inferenceRun:true});
 if(prepared.proof)acquired.nativeAcquisition.promptExpansion=prepared.proof;
 return acquired;
}
