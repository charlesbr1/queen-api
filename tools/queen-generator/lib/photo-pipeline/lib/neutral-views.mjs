import {neutralJson,resumedNeutralFile} from './neutral-resume.mjs';
import {prepareNativeCaption,verifyNativeCaption} from './native-prompt-expansion.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {readJson,fileRecord,freshJson,canonical,within} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat} from './errors.mjs';
import {measureNativePose,measurePoseFile,readPoseFile} from './native-pose.mjs';
import {acquireObservation,readAcquisition} from './native-acquisition.mjs';
import {generateNeutralCorrection,readNeutralCorrection} from './neutral-correction.mjs';
import {importNativeAttempt,readImportedNativeAttempt} from './native-attempt-cache.mjs';
import {poseFeedbackRequest} from './pose-feedback.mjs';
import {chooseNativeBank,measuredBankCoverage,coverageRetryPlan} from './native-bank.mjs';

// Conservative detection of an unintended blink or open mouth. This is a
// measured expression gate, not an identity or visual-quality certificate.
// Open eye contours do not establish camera-directed gaze; pupil direction,
// framing and skin appearance still require their own evidence.
const POLICY='queen.head.neutral-view-policy.v1';
export function validateNeutralViewPolicy(policy,requests){
 requireThat(policy&&canonical(Object.keys(policy).sort())===canonical(['retries','schema'])&&policy.schema===POLICY&&Array.isArray(policy.retries)&&policy.retries.length<=requests.length,'CONFIG','Explicit bounded neutral-view policy required');
 const ids=new Set();
 for(const route of policy.retries){
  requireThat(route&&canonical(Object.keys(route).sort())===canonical(['attempts','pointId'])&&requests.some(r=>r.pointId===route.pointId)&&!ids.has(route.pointId)&&Array.isArray(route.attempts)&&route.attempts.length>=1&&route.attempts.length<=3,'CONFIG','One to three explicit retries per native view required');ids.add(route.pointId);
  const prompts=new Set([requests.find(r=>r.pointId===route.pointId).prompt]);
  for(const r of route.attempts){requireThat(r&&canonical(Object.keys(r).sort())===canonical(['pitch','pointId','prompt','yaw'])&&r.pointId===route.pointId&&[r.yaw,r.pitch].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=30)&&typeof r.prompt==='string'&&r.prompt.trim().length>0&&r.prompt.length<=4096&&!prompts.has(r.prompt),'CONFIG','Retries require distinct exact original-photo prompts and finite requested poses');prompts.add(r.prompt);}
 }
 return policy;
}
export function contourAperture(points){
 requireThat(Array.isArray(points)&&points.length===6&&points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)),'VISION','Six finite native contour points required');
 const width2=(points[0][0]-points[3][0])**2+(points[0][1]-points[3][1])**2;
 requireThat(width2>=16,'VISION','Native contour corners are not observable');
 let area=0;for(let i=0;i<6;i++){const a=points[i],b=points[(i+1)%6];area+=a[0]*b[1]-a[1]*b[0];}
 return Math.abs(area)/2/width2;
}
export function nativeMouthAperture(measurement){
 const ids=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
 if(measurement?.faces!==1||measurement.landmarks?.length!==478)return null;
 const p=ids.map(i=>measurement.landmarks[i]);
 if(!p.every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))return null;
 const width2=(p[0][0]-p[10][0])**2+(p[0][1]-p[10][1])**2;
 if(width2<1e-6)return null;
 let area=0;for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];area+=a[0]*b[1]-a[1]*b[0];}
 return Math.abs(area)/2/width2;
}
export function measureNeutralView(view,reference=view,secondary){
 const eyes=['leftEye','rightEye'].map(k=>contourAperture(view?.regions?.[k]));
 const relativeEyes=eyes.map((v,i)=>v/contourAperture(reference?.regions?.[['leftEye','rightEye'][i]]));
 const mouth=contourAperture(view?.regions?.innerLips),reasons=[];
 if(eyes.some((v,i)=>v<.075||relativeEyes[i]<.45))reasons.push('eyes-not-open');
 const independentMouth=nativeMouthAperture(secondary);
 const corroborated=mouth>.08&&mouth<=.16&&independentMouth!==null&&independentMouth<=.015;
 if(mouth>.08&&!corroborated)reasons.push('mouth-not-neutral');
 return {schema:'queen.head.neutral-expression-measurement.v1',eyes,relativeEyes,mouth,accepted:reasons.length===0,reasons,limits:{minimumEye:.075,minimumRelativeEye:.45,maximumMouth:.08},...(corroborated?{mouthCorroboration:{method:'native-mediapipe-inner-lips-v1',aperture:independentMouth,maximum:.015,maximumVision:.16}}:{}),visualAccepted:false};
}
const requestOf=r=>({pointId:r.pointId,yaw:r.yaw,pitch:r.pitch,prompt:r.prompt});
const sourceOf=ctx=>path.join(ctx.stagePaths.rawManifest,'manifest.json');
const poseAccepted=p=>p?.quality.accepted!==false&&p?.correctionStable!==false;
const stableCorrection=(a,b)=>['pitch','yaw','roll'].every(k=>Math.abs(a.angles[k]-b.angles[k])<=3);
async function rootAndReference(ctx,out){
 const {value:manifest}=await readJson(sourceOf(ctx)),source=manifest.source;
 await imageRecord(source.path,{size:1024,expected:{sha256:source.sha256}});
 const rootVision=path.join(out,'original.vision.json');
 await ctx.run({executable:'vision',args:[source.path,rootVision]},{out});
 const {value:reference,record}=await readJson(rootVision);
 const poseReference=ctx.runtime.recipe.nativePosePolicy?await measurePoseFile(ctx,out,'original',source):undefined;
 const quality=measureNeutralView(reference,reference,poseReference?.value);
 requireThat(quality.accepted,'NATIVE_NEUTRAL_QUALITY','Original photo needs open observable eyes and a relaxed mouth');
 return {source,reference,referenceRecord:record,poseReference};
}
export async function selectNeutralViews(ctx,out,rows,validateVision){
 const policy=validateNeutralViewPolicy(ctx.runtime.recipe.neutralViewPolicy,ctx.runtime.recipe.rawRequests);
 const {source,reference,referenceRecord,poseReference}=await rootAndReference(ctx,out),selected=[],attempts=[],workers=new Map();
 const posePolicy=ctx.runtime.recipe.nativePosePolicy;
 async function poseFor(candidate,folder,id){
  if(!posePolicy)return undefined;
  const rgb=await imageRecord(candidate.rgb,{size:768,expected:{sha256:candidate.sha256}}),m=await measurePoseFile(ctx,folder,id,rgb);
  return {measurement:m.record,quality:measureNativePose(m.value,poseReference.value,candidate,posePolicy)};
 }
 // Measure every initial view before the first photographic retry. A failed
 // first route must not hide the other initial outcomes. These records do not
 // select another view or spend an additional photographic attempt.
 const initialMeasurements=new Map();
 for(const row of rows){
  const landmarks=await fileRecord(path.join(out,row.pointId+'.json'));
  const pose=await poseFor(row,out,'view-'+row.pointId);
  const quality=measureNeutralView((await readJson(landmarks.path)).value,reference,pose?await readPoseFile(ctx,out,pose.measurement,row.sha256):undefined);
  requireThat(!initialMeasurements.has(row.pointId),'CONTRACT','Unique initial native views required');
  initialMeasurements.set(row.pointId,{pointId:row.pointId,attempt:0,request:requestOf(row),rgb:await imageRecord(row.rgb,{size:768,expected:{sha256:row.sha256}}),landmarks,quality,...(pose?{pose}:{})});
 }
 const initialFile=path.join(out,'initial-neutral-measurements.json');
 await neutralJson(ctx,initialFile,{schema:'queen.head.initial-neutral-measurements.v1',sourceSha256:source.sha256,reference:referenceRecord,...(poseReference?{poseReference:poseReference.record}:{}),rows:[...initialMeasurements.values()],visualAccepted:false});
 const initialAssessment=await fileRecord(initialFile);
 for(const row of rows){
  let feedback=null,acquisitionUsed=false;
  const first=initialMeasurements.get(row.pointId);
  let candidate={...row},landmarks=first.landmarks,pose=first.pose,quality=first.quality;
  attempts.push(first);
  async function correct(attempt){
   if(acquisitionUsed||!ctx.runtime.recipe.nativeNeutralCorrection||quality.accepted||!pose?.quality.accepted)return;
   const folder=path.join(out,'neutral-correction-'+row.pointId+'-'+attempt);await fs.mkdir(folder,{mode:0o700});
   const parent=await readPoseFile(ctx,out,pose.measurement,candidate.sha256);
   candidate=await generateNeutralCorrection(ctx,folder,source,candidate,pose.measurement);
   const vision=path.join(folder,'vision.json');await ctx.run({executable:'vision',args:[candidate.rgb,vision]},{out});await validateVision(vision);landmarks=await fileRecord(vision);
   pose=await poseFor(candidate,folder,'view');const measured=await readPoseFile(ctx,out,pose.measurement,candidate.sha256);
   pose.correctionStable=stableCorrection(parent,measured);
   quality=measureNeutralView((await readJson(vision)).value,reference,measured);
   attempts.push({pointId:row.pointId,attempt,kind:'native-neutral-correction',request:requestOf(candidate),rgb:await imageRecord(candidate.rgb,{size:768,expected:{sha256:candidate.sha256}}),landmarks,quality,pose,nativeCorrection:candidate.nativeCorrection,...(candidate.nativeGeneration?{nativeGeneration:candidate.nativeGeneration}:{})});
  }
  async function acquire(){
   if(acquisitionUsed||quality.accepted&&poseAccepted(pose)||!ctx.runtime.recipe.nativeAcquisition)return;
   const folder=path.join(out,'acquisition-'+row.pointId);await fs.mkdir(folder,{mode:0o700,recursive:true});
   const acquired=await acquireObservation(ctx,folder,source,row,candidate,{mouthClosed:quality.mouth<=.08||!!quality.mouthCorroboration,eyesRejected:quality.reasons.includes('eyes-not-open'),poseAccepted:pose?.quality.accepted===true});
   if(!acquired)return;
   acquisitionUsed=true;
   candidate=acquired;const vision=path.join(folder,'vision.json');await ctx.run({executable:'vision',args:[candidate.rgb,vision]},{out});await validateVision(vision);landmarks=await fileRecord(vision);
   pose=await poseFor(candidate,folder,'view');quality=measureNeutralView((await readJson(vision)).value,reference,await readPoseFile(ctx,out,pose.measurement,candidate.sha256));
   attempts.push({pointId:row.pointId,kind:'native-acquisition',acquisitionAttempt:1,request:requestOf(candidate),rgb:await imageRecord(candidate.rgb,{size:768,expected:{sha256:candidate.sha256}}),landmarks,quality,pose,nativeAcquisition:candidate.nativeAcquisition});
  }
  await acquire();
  if(!ctx.nativeAcquisitionInputs?.some(a=>a.pointId===row.pointId))await correct(0);
  await acquire();
  const retries=policy.retries.find(r=>r.pointId===row.pointId)?.attempts??[];
  let used=0;
  async function advance(coverageRetry=null){
   const i=used++;
   // An expression refusal also needs the measured pose in its next request.
   const plan=pose?poseFeedbackRequest(requestOf(row),pose.quality,feedback,i+1,posePolicy,coverageRetry?.scale??1,ctx.runtime.recipe.nativePoseInstructionPolicy):null;
   let request=plan?.request??retries[i];feedback=plan?.feedback??null;
   const folder=path.join(out,'retry-'+row.pointId+'-'+(i+1));
   const manifestFile=path.join(folder,'manifest.json'),nativeOut=path.join(folder,'native');
   const retained=await resumedNeutralFile(ctx,manifestFile);let prepared;
   if(retained){
    const prior=(await readJson(manifestFile,{expected:retained})).value;
    const frame=prior.frames?.[0];
    if(ctx.runtime.recipe.nativePromptInstructionPolicy){
     const suffix=ctx.runtime.recipe.nativeCaptionGuardPolicy?'-framing':'';
     const proof=await resumedNeutralFile(ctx,path.join(folder,'caption-pose-'+row.pointId+suffix,'evidence.json'));
     prepared={frame,...await verifyNativeCaption(ctx,proof,request,frame,[source])};
    }else{requireThat(canonical(frame)===canonical(request),'RESUME_MISMATCH','Retained neutral instruction differs');prepared={frame};}
   }else{await fs.mkdir(folder,{mode:0o700});prepared=await prepareNativeCaption(ctx,folder,request,[source]);}
   request=prepared.frame;
   await neutralJson(ctx,manifestFile,{schema:'queen.head.raw-photo-input.v1',source,frames:[request]});
   const command=ctx.runtime.commands?.fluxRaw??{executable:'pythonFlux',args:[ctx.runtime.sources.flux,'--manifest','{manifest}','--output','{out}']};
   let native=await importNativeAttempt(ctx,folder,'raw',source,request,row.pointId),generation=native?.nativeGeneration;
   if(!native){
    const receiptFile=path.join(nativeOut,'receipt.json');
    if(retained)requireThat(await resumedNeutralFile(ctx,receiptFile),'RESUME_MISMATCH','Paused photograph has no sealed receipt; inspect the unfinished invocation');
    else await ctx.run(command,{manifest:manifestFile,out:nativeOut});
    const nativeReceipt=await readJson(path.join(nativeOut,'receipt.json')),manifest=await fileRecord(manifestFile);
    native=await validateRetry(ctx,source,request,manifest,nativeReceipt,out);generation={receipt:nativeReceipt.record,manifest,...(prepared.proof?{promptExpansion:prepared.proof}:{})};
   }
   const vision=path.join(folder,'vision.json');await ctx.run({executable:'vision',args:[native.rgb,vision]},{out});await validateVision(vision);
   landmarks=await fileRecord(vision);
   candidate={...native,nativeGeneration:generation};
   pose=await poseFor(candidate,folder,'view');
   quality=measureNeutralView((await readJson(vision)).value,reference,pose?await readPoseFile(ctx,out,pose.measurement,candidate.sha256):undefined);
   attempts.push({pointId:row.pointId,attempt:i+1,request,...(prepared.proof?{promptExpansion:prepared.proof}:{}),rgb:await imageRecord(native.rgb,{size:768,expected:{sha256:native.sha256}}),landmarks,quality,nativeGeneration:candidate.nativeGeneration,...(pose?{pose}:{}),...(feedback?{feedback}:{}),...(coverageRetry?{coverageRetry}:{})});
   await acquire();
   await correct(i+1);
   await acquire();
  }
  workers.set(row.pointId,{remaining:()=>acquisitionUsed?0:retries.length-used,advance});
  while((!quality.accepted||!poseAccepted(pose))&&!acquisitionUsed&&used<retries.length)await advance();
  if(!quality.accepted||!poseAccepted(pose)){await freshJson(path.join(out,'neutral-selection.failed.json'),{schema:'queen.head.neutral-view-selection.v1',status:'failed',sourceSha256:source.sha256,reference:referenceRecord,initialAssessment,...(poseReference?{poseReference:poseReference.record}:{}),attempts,selected});requireThat(false,!poseAccepted(pose)?'NATIVE_POSE_QUALITY':'NATIVE_NEUTRAL_QUALITY','Native view '+row.pointId+' rejected: '+[...quality.reasons,...(pose?.quality.reasons??[]),...(pose?.correctionStable===false?['neutral-correction-pose-drift']:[])].join(', '));}
  selected.push({pointId:row.pointId,request:requestOf(candidate),rgb:await imageRecord(candidate.rgb,{size:768,expected:{sha256:candidate.sha256}}),landmarks,quality,...(pose?{pose}:{}),...(candidate.nativeGeneration?{nativeGeneration:candidate.nativeGeneration}:{}),...(candidate.nativeCorrection?{nativeCorrection:candidate.nativeCorrection}:{}),...(candidate.nativeAcquisition?{nativeAcquisition:candidate.nativeAcquisition}:{})});
 }
 let coverage;
 if(posePolicy&&ctx.runtime.recipe.observedBank){
  let bank=chooseNativeBank(attempts,ctx.runtime.recipe);
  while(bank&&!bank.coverage.accepted){
   const plan=coverageRetryPlan(bank,ctx.runtime.recipe,id=>workers.get(id)?.remaining()??0);
   if(!plan)break;
   await workers.get(plan.pointId).advance(plan);
   bank=chooseNativeBank(attempts,ctx.runtime.recipe);
  }
  coverage=bank?.coverage;
  if(!coverage?.accepted){await freshJson(path.join(out,'neutral-selection.failed.json'),{schema:'queen.head.neutral-view-selection.v1',status:'failed',sourceSha256:source.sha256,reference:referenceRecord,initialAssessment,poseReference:poseReference.record,attempts,selected:bank?.selected??selected,coverage});requireThat(false,'NATIVE_POSE_QUALITY','Native photographs do not cover the common playback amplitude after bounded retries');}
  selected.splice(0,selected.length,...bank.selected);
 }
 await freshJson(path.join(out,'neutral-selection.json'),{schema:'queen.head.neutral-view-selection.v1',status:'complete',sourceSha256:source.sha256,reference:referenceRecord,initialAssessment,...(poseReference?{poseReference:poseReference.record}:{}),attempts,selected,...(coverage?{coverage}:{}),visualAccepted:false});
}
async function validateRetry(ctx,source,request,manifest,nativeReceipt,root,importRecord){
 if(importRecord){
  const native=await readImportedNativeAttempt(ctx,root,importRecord,'raw',source,request,request.pointId);
  requireThat(canonical(native.nativeGeneration.manifest)===canonical(manifest)&&canonical(native.nativeGeneration.receipt)===canonical(nativeReceipt.record),'CACHE_NATIVE','Imported retry evidence differs');return native;
 }
 const n=nativeReceipt.value;
 requireThat(within(root,manifest.path)&&within(root,nativeReceipt.record.path)&&n.schema==='queen.head.raw-photo-generation.v1'&&n.status==='complete'&&n.finishedUtc&&n.manifestSha256===manifest.sha256&&n.sourceSha256===source.sha256&&n.rawPhotoOnly===true&&n.posedGuideUsed===false&&n.targetPackUsed===false&&canonical(n.recipe)===canonical(ctx.runtime.recipe.flux)&&n.frames?.length===1,'CONTRACT','Completed exact original-photo retry receipt required');
 const m=(await readJson(manifest.path)).value,r=n.frames[0];
 requireThat(m.schema==='queen.head.raw-photo-input.v1'&&canonical(m.source)===canonical(source)&&canonical(m.frames)===canonical([request])&&canonical(requestOf(r))===canonical(request)&&r.sourceSha256===source.sha256&&within(root,r.rgb),'CONTRACT','Retry request or immutable original differs');
 await imageRecord(r.rgb,{size:768,expected:{sha256:r.sha256}});return r;
}
/** Recompute every initial decision from its bound pixels and measurements.
 * A failed sequential selection may not yet have visited every measured role. */
export async function readInitialNeutralAssessment({root,selection,manifest,initial,reference,poseReference,posePolicy}){
 if(!selection.initialAssessment)return null;
 requireThat(['complete','failed'].includes(selection.status),'CONTRACT','Native selection status required');
 requireThat(within(root,selection.initialAssessment.path),'CONTRACT','Initial assessment escaped its stage');
 const {value:assessment,record}=await readJson(selection.initialAssessment.path,{expected:selection.initialAssessment});
 requireThat(assessment.schema==='queen.head.initial-neutral-measurements.v1'&&assessment.sourceSha256===manifest.source.sha256&&canonical(assessment.reference)===canonical(selection.reference)&&canonical(assessment.poseReference??null)===canonical(selection.poseReference??null)&&assessment.visualAccepted===false&&assessment.rows?.length===initial.length&&new Set(assessment.rows.map(r=>r.pointId)).size===initial.length,'CONTRACT','Complete original native assessment required');
 for(const first of assessment.rows){
  const original=initial.find(r=>r.pointId===first.pointId);
  requireThat(original&&first.attempt===0&&canonical(first.request)===canonical(requestOf(original))&&first.rgb.path===original.rgb&&first.rgb.sha256===original.sha256&&within(root,first.landmarks.path),'CONTRACT','Initial assessment request or source differs');
  await imageRecord(first.rgb.path,{size:768,expected:first.rgb});
  const vision=await readJson(first.landmarks.path,{expected:first.landmarks});
  const measured=posePolicy?await readPoseFile({},root,first.pose?.measurement,first.rgb.sha256):undefined;
  requireThat(canonical(measureNeutralView(vision.value,reference,measured))===canonical(first.quality),'CONTRACT','Initial expression assessment differs');
  requireThat(Boolean(first.pose)===Boolean(posePolicy),'CONTRACT','Initial pose policy differs');
  if(posePolicy)requireThat(canonical(measureNativePose(measured,poseReference,first.request,posePolicy))===canonical(first.pose.quality),'CONTRACT','Initial pose assessment differs');
  const attempt=selection.attempts.find(a=>a.pointId===first.pointId&&a.attempt===0&&!a.kind);
  requireThat(attempt?canonical(attempt)===canonical(first):selection.status==='failed','CONTRACT','Initial attempt differs from complete assessment');
 }
 return {record,value:assessment};
}
export async function readSelectedNeutralViews(ctx,initial){
 const root=ctx.stagePaths.visionRaw,{value:selection}=await readJson(path.join(root,'neutral-selection.json')),{value:manifest}=await readJson(sourceOf(ctx));
 requireThat(selection.schema==='queen.head.neutral-view-selection.v1'&&selection.status==='complete'&&selection.sourceSha256===manifest.source.sha256&&selection.selected?.length===initial.length,'CONTRACT','Complete measured native selection required');
 requireThat(within(root,selection.reference.path),'CONTRACT','Neutral reference escaped its stage');await fileRecord(selection.reference.path,{expected:selection.reference});
 const reference=(await readJson(selection.reference.path)).value,seen=new Set(),rows=[];
 const posePolicy=ctx.runtime.recipe.nativePosePolicy,poseReference=posePolicy?await readPoseFile(ctx,root,selection.poseReference,manifest.source.sha256):undefined;
 requireThat(measureNeutralView(reference,reference,poseReference).accepted,'NATIVE_NEUTRAL_QUALITY','Original expression changed');
 await readInitialNeutralAssessment({root,selection,manifest,initial,reference,poseReference,posePolicy});
 for(const s of selection.selected){
  const row=initial.find(r=>r.pointId===s.pointId);requireThat(row&&!seen.has(s.pointId),'CONTRACT','Unique selected native IDs required');seen.add(s.pointId);
  const rawRgb=s.nativeCorrection?.parent??s.rgb;
  if(s.nativeAcquisition){
   requireThat(ctx.runtime.recipe.nativeAcquisition&&!s.nativeGeneration&&!s.nativeCorrection,'CONTRACT','Acquisition cannot masquerade as raw or stable correction');
   const history=selection.attempts.filter(a=>a.pointId===s.pointId&&a.kind==='native-acquisition');
   requireThat(!Object.hasOwn(s.pose,'correctionStable')&&!Object.hasOwn(history[0]?.pose??{},'correctionStable')&&history.length===1&&history[0].acquisitionAttempt===1&&canonical(history[0].nativeAcquisition)===canonical(s.nativeAcquisition),'CONTRACT','Acquisition budget or binding differs');
   await readAcquisition(ctx,root,manifest.source,s.request,s.nativeAcquisition,s.rgb);
  }else if(s.nativeGeneration){
   const allowed=ctx.runtime.recipe.neutralViewPolicy.retries.find(r=>r.pointId===s.pointId)?.attempts??[];
   // Reconstruct feedback from its hash-bound measurements, not from a claimed
   // accepted flag or an arbitrary prompt stored in the selection file.
   let previous=null,feedback=null,selectedRequest=null;
   for(const attempt of selection.attempts.filter(a=>a.pointId===s.pointId)){
    if(attempt.kind==='native-neutral-correction'||attempt.kind==='native-acquisition'){previous=attempt;continue;}
    if(attempt.attempt===0){previous=attempt;continue;}
    requireThat(previous&&attempt.attempt>=1&&attempt.attempt<=allowed.length,'CONTRACT','Native retry exceeded its declared budget');
    let plan=null;
    if(posePolicy){
     const measured=await readPoseFile(ctx,root,previous.pose?.measurement,previous.rgb.sha256);
     const quality=measureNativePose(measured,poseReference,previous.request,posePolicy);
     let scale=1;
     if(attempt.coverageRetry){
      const basis=[];const previousAttempts=selection.attempts.slice(0,selection.attempts.indexOf(attempt));
      requireThat(ctx.runtime.recipe.observedBank&&Array.isArray(attempt.coverageRetry.basis),'CONTRACT','Coverage retry requires a measured pose bank');
      for(const entry of attempt.coverageRetry.basis){
       const origin=previousAttempts.find(a=>a.pointId===entry.pointId&&a.rgb.sha256===entry.rgbSha256&&canonical(a.pose?.measurement)===canonical(entry.measurement));
       requireThat(origin,'CONTRACT','Coverage retry basis is not an earlier observation');
       const measurement=await readPoseFile(ctx,root,entry.measurement,entry.rgbSha256);
       const measuredQuality=measureNativePose(measurement,poseReference,origin.request,posePolicy);
       requireThat(measuredQuality.accepted,'CONTRACT','Coverage retry basis includes an unusable pose');
       basis.push({...origin,pose:{...origin.pose,quality:measuredQuality}});
      }
      requireThat(basis.length===ctx.runtime.recipe.observedBank.routes.length&&new Set(basis.map(c=>c.pointId)).size===basis.length,'CONTRACT','Complete unique coverage retry basis required');
      const coverage=measuredBankCoverage(basis,ctx.runtime.recipe);
      const expected=coverageRetryPlan({selected:basis,coverage},ctx.runtime.recipe,id=>id===s.pointId?1:0);
      requireThat(expected&&canonical(expected)===canonical(attempt.coverageRetry),'CONTRACT','Coverage retry differs from measured bank deficit');
      scale=expected.scale;
     }
     plan=poseFeedbackRequest(requestOf(row),quality,feedback,attempt.attempt,posePolicy,scale,ctx.runtime.recipe.nativePoseInstructionPolicy);
    }
    const expected=plan?.request??allowed[attempt.attempt-1];feedback=plan?.feedback??null;
    if(ctx.runtime.recipe.nativePromptInstructionPolicy)await verifyNativeCaption(ctx,attempt.promptExpansion,expected,attempt.request,[manifest.source]);
    else requireThat(canonical(attempt.request)===canonical(expected),'CONTRACT','Native retry differs from its measured request');
    requireThat(canonical(attempt.feedback??null)===canonical(feedback),'CONTRACT','Native retry differs from its measured feedback');
    if(attempt.nativeGeneration?.receipt.sha256===s.nativeGeneration.receipt.sha256)selectedRequest=attempt.request;
    previous=attempt;
   }
   requireThat(selectedRequest&&canonical(selectedRequest)===canonical(s.request),'CONTRACT','Selected retry is not bound to the recipe and measurements');
   const m=await fileRecord(s.nativeGeneration.manifest.path,{expected:s.nativeGeneration.manifest}),r=await readJson(s.nativeGeneration.receipt.path);await fileRecord(r.record.path,{expected:s.nativeGeneration.receipt});
   const native=await validateRetry(ctx,manifest.source,s.request,m,r,root,s.nativeGeneration.import);requireThat(native.rgb===rawRgb.path&&native.sha256===rawRgb.sha256,'CONTRACT','Selected retry image differs');
  }else requireThat(canonical(s.request)===canonical(requestOf(row))&&rawRgb.path===row.rgb&&rawRgb.sha256===row.sha256,'CONTRACT','Selected initial image differs');
  if(s.nativeCorrection){requireThat(ctx.runtime.recipe.nativeNeutralCorrection,'CONTRACT','Undeclared native correction');await readNeutralCorrection(ctx,root,manifest.source,{...s.request,rgb:rawRgb.path,sha256:rawRgb.sha256,nativeGeneration:s.nativeGeneration},s.nativeCorrection,s.rgb);}
  requireThat(within(root,s.landmarks.path),'CONTRACT','Selected landmarks escaped their stage');await fileRecord(s.landmarks.path,{expected:s.landmarks});await imageRecord(s.rgb.path,{size:768,expected:s.rgb});
  const measured=posePolicy?await readPoseFile(ctx,root,s.pose?.measurement,s.rgb.sha256):undefined;
  const quality=measureNeutralView((await readJson(s.landmarks.path)).value,reference,measured);requireThat(quality.accepted&&canonical(quality)===canonical(s.quality),'NATIVE_NEUTRAL_QUALITY','Selected neutral expression differs');
  if(posePolicy){const pose=measureNativePose(measured,poseReference,s.request,posePolicy);requireThat(pose.accepted&&canonical(pose)===canonical(s.pose.quality),'NATIVE_POSE_QUALITY','Selected measured head rotation differs');}
  if(s.nativeCorrection){const parent=await readPoseFile(ctx,root,s.nativeCorrection.parentPose,rawRgb.sha256);requireThat(measured&&stableCorrection(parent,measured)&&s.pose.correctionStable===true,'NATIVE_POSE_QUALITY','Neutral correction changed the measured head rotation');}
  rows.push({...s.request,rgb:s.rgb.path,sha256:s.rgb.sha256,...(posePolicy?{nativePoseMeasurement:s.pose.measurement}:{}),...(s.nativeGeneration?{nativeGeneration:s.nativeGeneration}:{}),...(s.nativeCorrection?{nativeCorrection:s.nativeCorrection}:{}),...(s.nativeAcquisition?{nativeAcquisition:s.nativeAcquisition}:{})});
 }
 if(posePolicy&&ctx.runtime.recipe.observedBank){const coverage=measuredBankCoverage(selection.selected,ctx.runtime.recipe);requireThat(coverage.accepted&&canonical(coverage)===canonical(selection.coverage),'NATIVE_POSE_QUALITY','Selected native bank no longer covers the common playback amplitude');}
 return rows;
}
