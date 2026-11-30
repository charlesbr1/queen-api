import fs from 'node:fs/promises';
import path from 'node:path';
import {compileContinuousSurface,fitSurfaceBasis} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import {HeadPipelineError} from '../photo-pipeline/lib/errors.mjs';
import {fileRecord,freshJson,readJson,noLinks} from '../photo-pipeline/lib/files.mjs';

const need=(ok,message)=>{if(!ok)throw Error(message);};
const resourceNeed=(ok,message)=>{if(!ok)throw Error('EAR_RELIEF_RESOURCE_LIMIT: '+message+'; no geometry approximation applied');};
async function boundedFreshJson(file,value,limit){
 const payload=JSON.stringify(value)+'\n';resourceNeed(Buffer.byteLength(payload)<=limit,'JSON exceeds byte budget');
 await noLinks(path.dirname(file));await fs.writeFile(file,payload,{flag:'wx',mode:0o600});
}
const options={independentAxes:true,volumetricSpeech:true,roundedSpeech:true,lowerFaceVolume:true,portraitRefinements:{volume:true,tissue:true,oralSpace:true,hairEdges:true},expressiveBrows:true};
function bake(manifest,delta){
 const m=structuredClone(manifest),p=m.motionRig.surfaceDepth,entries=new Map(p.entries),scale=m.size[0]*p.gain;
 delta.forEach((v,i)=>{if(v)entries.set(i,(entries.get(i)??0)+v/scale);});
 p.entries=[...entries].sort((a,b)=>a[0]-b[0]);
 need(p.entries.every(([,v])=>Number.isFinite(v)&&Math.abs(v)<=.35),'Ear relief exceeds the existing depth profile domain');
 return m;
}
function area(xy,tri,k){const a=2*tri[k],b=2*tri[k+1],c=2*tri[k+2];return(xy[b]-xy[a])*(xy[c+1]-xy[a+1])-(xy[b+1]-xy[a+1])*(xy[c]-xy[a]);}
function verifyDelta(result,n,schema){
 need(result.schema===schema&&Array.isArray(result.deltaDepthPx)&&result.deltaDepthPx.length===n&&result.deltaDepthPx.every(v=>Number.isFinite(v)&&v>=0),'Invalid ear relief result');
 return result.deltaDepthPx;
}

/** A fixed bounded line search over the whole already-smooth depth field.
 * Only an actual reader certificate can retain a nonzero trial. No anatomical
 * amplitude, projection tolerance or per-subject cache is substituted. */
export function selectReaderSafeDepth(delta,evaluate){
 if(!Array.isArray(delta)||!delta.every(v=>Number.isFinite(v)&&v>=0)||!delta.some(v=>v>0))throw new HeadPipelineError('PREPARATION_GATE','Ear relief requires a nonzero finite depth candidate');
 const trials=[];
 for(let attempt=0;attempt<8;attempt++){
  const scale=2**-attempt,field=delta.map(v=>v*scale),validation=evaluate(field);
  const accepted=field.some(v=>v>0)&&validation.poses===5202&&validation.projectedFolds===0&&validation.nonfiniteTriangles===0&&
   validation.pivotExact===true&&validation.neutralDeltaPx===0&&Number.isFinite(validation.maximumSecondaryMovementPx)&&validation.maximumSecondaryMovementPx<=.05;
  trials.push({scale,retainedMaximumDepthPx:Math.max(...field),accepted,validation});
  if(accepted)return {delta:field,validation,readerSafety:{kind:'bounded-reader-field-backtracking-v1',maximumTrials:8,sourceMaximumDepthPx:Math.max(...delta),retainedScale:scale,trials}};
 }
 return {delta:null,readerSafety:{kind:'bounded-reader-field-backtracking-v1',maximumTrials:8,sourceMaximumDepthPx:Math.max(...delta),retainedScale:null,trials}};
}

/** Preparation only: preserve the runtime format and its common head rotation.
 * A bending-regularized fit softens added slopes that reverse native ear relief.
 * Final checks use the reader with its lower-face regularization enabled. */
export async function prepareEarRelief({decoded,labels,photo,directory,runPython}){
 const m=decoded.manifest,g=decoded.geometry,n=m.vertices,w=m.size[0],tri=g.indices,limits=m.calibration.requestedDegreesPerUnit;
 const helper=path.join(import.meta.dirname,'python/ear_relief.py');
 const budget=(await readJson(path.join(path.dirname(helper),'ear_limits.json'),{limit:4096})).value;
 resourceNeed(n<=budget.maxVertices&&tri.length<=3*budget.maxTriangles,'mesh exceeds preparation budget');
 const evidence=await Promise.all([fileRecord(labels),fileRecord(photo)]);
 await fs.mkdir(directory,{recursive:false});
 const profile=new Float64Array(n);for(const[i,v]of m.motionRig.surfaceDepth.entries)profile[i]=v;
 const basis=g.surfaceBasis??fitSurfaceBasis(m,g).basis;
 const input=path.join(directory,'input.json'),rawPath=path.join(directory,'proposal.json');
 await boundedFreshJson(input,{reference:Array.from(g.reference),indices:Array.from(tri),landmarks:m.motionRig.landmarks,profile:Array.from(profile),gain:m.motionRig.surfaceDepth.gain,basis:Array.from(basis),labels:evidence[0].path,photo:evidence[1].path},budget.maxInputBytes);
 await runPython(helper,['--input',input,'--output',rawPath]);
 const proposal=(await readJson(rawPath,{limit:budget.maxProposalBytes})).value,raw=verifyDelta(proposal,n,'queen.ear-relief-proposal.v1');
 const audit={schema:'queen.ear-relief-preparation.v1',proposal:proposal.audit,source:evidence,continuousCertificate:false};
 if(!raw.some(Boolean)){
  for(const r of evidence)await fileRecord(r.path,{expected:r});
  audit.status='no-observed-inversion';await freshJson(path.join(directory,'audit.json'),audit);return audit;
 }
 const affected=[];for(let k=0;k<tri.length;k+=3)if([tri[k],tri[k+1],tri[k+2]].some(i=>raw[i]))affected.push(k);
 resourceNeed(raw.filter(Boolean).length<=budget.maxSupportVertices,'support exceeds vertex budget');
 const projectionPoses=[];for(const roll of[-1,0,1])for(let yaw=-1;yaw<=1;yaw+=.25)for(let pitch=-1;pitch<=1;pitch+=.25)projectionPoses.push([yaw,pitch,roll]);
 resourceNeed(projectionPoses.length===budget.projectionPoseCount,'projection lattice differs from budget');
 resourceNeed(affected.length*projectionPoses.length<=budget.maxProjectionConstraints,'projection constraints exceed budget');
 const A=compileContinuousSurface(m,g,m.motionRig,options),plain={...options,lowerFaceVolume:false};
 const P=compileContinuousSurface(m,g,m.motionRig,plain),proposed=bake(m,raw),Q=compileContinuousSurface(proposed,g,proposed.motionRig,plain);
 need(P.headOriginDiagnostics.pivotDepth===Q.headOriginDiagnostics.pivotDepth,'Ear proposal changes the common head pivot');
 const constraints=[];
 for(const [yaw,pitch,roll] of projectionPoses){
  for(const s of[A,P,Q])s.update(yaw*limits.yaw,pitch*limits.pitch,roll,0,{opening:-.16,width:0});
  for(const k of affected){const ids=Array.from(tri.slice(k,k+3));constraints.push({pose:[yaw,pitch,roll],ids,referenceArea:area(g.reference,tri,k)*w*w,base:ids.map(i=>[A.target[2*i]*w,A.target[2*i+1]*w]),direction:ids.map(i=>raw[i]?[(Q.target[2*i]-P.target[2*i])*w/raw[i],(Q.target[2*i+1]-P.target[2*i+1])*w/raw[i]]:[0,0])});}
 }
 const request=path.join(directory,'constraints.json'),resultPath=path.join(directory,'constrained.json');
 await boundedFreshJson(request,{proposal,constraints},budget.maxRequestBytes);await runPython(helper,['--constrain','--input',request,'--output',resultPath]);
 const result=(await readJson(resultPath,{limit:budget.maxResultBytes})).value,delta=verifyDelta(result,n,'queen.ear-relief-constrained.v1');
 need(delta.every((v,i)=>v<=raw[i]),'Constrained ear relief exceeds compact support bounds');
 const selection=selectReaderSafeDepth(delta,field=>{
  const candidate=bake(m,field),B=compileContinuousSurface(candidate,g,candidate.motionRig,options);
  const pivotExact=A.headOriginDiagnostics.pivotDepth===B.headOriginDiagnostics.pivotDepth;
  let poses=0,maximumSecondaryMovementPx=0,neutralDeltaPx=0,minimumPositiveJacobian=Infinity,projectedFolds=0,nonfiniteTriangles=0,firstFold=null;
  for(const roll of[-1,-.75,-.5,-.25,0,.25,.5,.75,1])for(let yaw=-1;yaw<=1;yaw+=.125)for(let pitch=-1;pitch<=1;pitch+=.125)for(const opening of[-.16,1]){
   for(const s of[A,B])s.update(yaw*limits.yaw,pitch*limits.pitch,roll,0,{opening,width:0});poses++;
   for(let i=0;i<n;i++){
    const change=Math.max(Math.abs(B.target[2*i]-A.target[2*i]),Math.abs(B.target[2*i+1]-A.target[2*i+1]))*w;
    if(!field[i])maximumSecondaryMovementPx=Math.max(maximumSecondaryMovementPx,change);
    if(yaw===0&&pitch===0&&roll===0)neutralDeltaPx=Math.max(neutralDeltaPx,change);
   }
   for(let k=0;k<tri.length;k+=3){
    const a=area(A.target,tri,k),b=area(B.target,tri,k);
    if(!Number.isFinite(b))nonfiniteTriangles++;
    if(a>0&&b<=0){projectedFolds++;firstFold??={pose:[yaw,pitch,roll,opening],triangle:k/3,baseAreaPx:a*w*w,candidateAreaPx:b*w*w};}
    if(a>0&&[tri[k],tri[k+1],tri[k+2]].some(i=>field[i]))minimumPositiveJacobian=Math.min(minimumPositiveJacobian,b/area(g.reference,tri,k));
   }
  }
  return {poses,neutralDeltaPx,maximumSecondaryMovementPx,minimumPositiveJacobian:Number.isFinite(minimumPositiveJacobian)?minimumPositiveJacobian:null,pivotExact,projectedFolds,nonfiniteTriangles,firstFold};
 });
 // Preserve every failed trial and keep the input manifest untouched if none
 // passes. A zero field is never silently presented as a completed correction.
 await freshJson(path.join(directory,'reader-safety.json'),selection.readerSafety);
 if(!selection.delta){
  Object.assign(audit,{status:'reader-safety-rejected',fit:result.audit,readerSafety:selection.readerSafety});
  await freshJson(path.join(directory,'audit.json'),audit);
  throw new HeadPipelineError('PREPARATION_GATE','Ear relief has no nonzero field satisfying the unchanged reader geometry checks');
 }
 const candidate=bake(m,selection.delta);
 for(const r of evidence)await fileRecord(r.path,{expected:r});
 decoded.manifest.motionRig.surfaceDepth=candidate.motionRig.surfaceDepth;
 Object.assign(audit,{status:'sampled-reader-checks-passed',fit:result.audit,validation:selection.validation,readerSafety:selection.readerSafety,changedVertices:selection.delta.filter(Boolean).length});
 await freshJson(path.join(directory,'audit.json'),audit);return audit;
}
