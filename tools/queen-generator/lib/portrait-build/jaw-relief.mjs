import path from 'node:path';
import fs from 'node:fs/promises';
import {compileLowerFaceVolume} from '../../../../packages/queen-client/src/head/stable-appearance/lower-face-volume.mjs';
import {compileContinuousSurface,fitSurfaceBasis} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import {regularizeJawContourDepth} from '../../../../packages/queen-client/src/head/stable-appearance/lower-face-volume.mjs';
import {freshJson} from '../photo-pipeline/lib/files.mjs';
import {HeadPipelineError} from '../photo-pipeline/lib/errors.mjs';

const options={independentAxes:true,volumetricSpeech:true,roundedSpeech:true,lowerFaceVolume:true,expressiveBrows:true,portraitRefinements:{volume:true,tissue:true,oralSpace:true,hairEdges:true}};
const need=(ok,message)=>{if(!ok)throw new RangeError(message);};
const area=(xy,tri,k)=>{const a=2*tri[k],b=2*tri[k+1],c=2*tri[k+2];return (xy[b]-xy[a])*(xy[c+1]-xy[a+1])-(xy[b+1]-xy[a+1])*(xy[c]-xy[a]);};

/** Bound a proposed local step using its observed positive-area margin.
 * Keep ten percent of that margin in the linear estimate; the complete reader
 * sweep below still checks the resulting nonlinear pose, with unchanged gates. */
export function retainedJawTriangleFraction(before,after){
 need(Number.isFinite(before)&&before>0&&Number.isFinite(after)&&after<=0&&Number.isFinite(before-after),'A positive baseline and folded proposal are required');
 return .9*before/(before-after);
}

/** Generalize V1's bounded tangent fit over the subject's own jaw outline.
 * This changes rest depth only, not XY, a jaw hinge or an animation field.
 * Four synchronous passes avoid vertex-order dependence. The cumulative cap
 * is the existing reader's single-pass cap; repetitions never increase it.
 */
export function proposeJawBoundaryDepth(reference,landmarks,depth,fixed=new Uint8Array(depth.length)){
 const n=depth.length,length=Math.hypot(landmarks[291][0]-landmarks[61][0],landmarks[291][1]-landmarks[61][1]);
 need(reference.length===2*n&&n>0&&depth.every(Number.isFinite)&&Number.isFinite(length)&&length>0,'Finite measured jaw geometry required');
 need(fixed.length===n&&fixed.every(v=>v===0||v===1),'Binary jaw anchor support required');
 const cap=.055*length,delta=new Float64Array(n),passes=[];
 for(let pass=0;pass<4;pass++){
  const field=Float64Array.from(depth,(z,i)=>z+delta[i]),step=regularizeJawContourDepth(reference,landmarks,field,length);
  let maximumStep=0;
  for(let i=0;i<n;i++){
   const next=fixed[i]?0:Math.max(-cap,Math.min(cap,delta[i]+step[i]));maximumStep=Math.max(maximumStep,Math.abs(next-delta[i]));delta[i]=next;
  }
  passes.push({pass,maximumStep});
 }
 return {delta,cap,passes};
}
/** Pin every measured anatomical anchor and its incident elements. The reader
 * derives its pivot, speech hinge and midline depth from these sites. Moving
 * them would move distant hair/face even if the raw proposal is local. */
export function protectJawAnchors(reference,indices,landmarks){
 const n=reference.length/2,fixed=new Uint8Array(n);
 for(const p of landmarks){let best=Infinity,id=-1;for(let i=0;i<n;i++){const d=(reference[2*i]-p[0])**2+(reference[2*i+1]-p[1])**2;if(d<best){best=d;id=i;}}need(id>=0,'Finite jaw anchors required');fixed[id]=1;}
 const nearest=fixed.slice();
 for(let k=0;k<indices.length;k+=3)if([0,1,2].some(j=>nearest[indices[k+j]]))for(let j=0;j<3;j++)fixed[indices[k+j]]=1;
 return fixed;
}
function bake(manifest,delta){
 const m=structuredClone(manifest),profile=m.motionRig.surfaceDepth,map=new Map(profile.entries);
 delta.forEach((v,i)=>{if(v)map.set(i,(map.get(i)??0)+v/profile.gain);});
 profile.entries=[...map].sort((a,b)=>a[0]-b[0]);
 need(profile.entries.every(([,v])=>Number.isFinite(v)&&Math.abs(v)<=.35),'Jaw correction exceeds existing depth domain');return m;
}

/** Experimental preparation: all trials are certified against the actual
 * continuous reader, including its existing lower-face correction. A sampled
 * certificate is not a perceptual acceptance or a continuous-domain proof.
 */
export async function prepareJawBoundaryRelief({decoded,directory}){
 await fs.mkdir(directory,{recursive:false});
 const {manifest:m,geometry:g}=decoded,w=m.size[0],n=m.vertices,tri=g.indices,limits=m.calibration.requestedDegreesPerUnit;
 const A=compileContinuousSurface(m,g,m.motionRig,options);A.update(0,0,0,0,{opening:-.16,width:0});
 const fixed=protectJawAnchors(g.reference,g.indices,m.motionRig.landmarks),basis=g.surfaceBasis??fitSurfaceBasis(m,g).basis;
 const rawDepth=Float64Array.from({length:n},(_,i)=>basis[3*i+2]*m.motionRig.surfaceDepth.gain);
 for(const[i,v] of m.motionRig.surfaceDepth.entries)rawDepth[i]+=v*m.motionRig.surfaceDepth.gain;
 const body=compileLowerFaceVolume(g.reference,m.motionRig.landmarks,rawDepth,options.portraitRefinements);
 // A depth change on an articulated vertex changes its frontal jaw trajectory.
 // Keep that source geometry exact; this repair owns the exterior transition.
 for(let i=0;i<n;i++)if(body.jaw[2*i]||body.jaw[2*i+1])fixed[i]=1;
 const proposal=proposeJawBoundaryDepth(g.reference,m.motionRig.landmarks,A.projectedDepth,fixed);
 const audit={schema:'queen.jaw-boundary-relief.v1',kind:'bounded-subject-jaw-tangent-fit-v1',maximumPasses:4,maximumTrials:8,protectedVertices:fixed.filter(Boolean).length,source:'current subject reference geometry and measured landmarks',acceptedArchiveInput:false,referenceXYChanged:false,maximumDepthDeltaPx:proposal.cap*w,passes:proposal.passes.map(p=>({...p,maximumStepPx:p.maximumStep*w})),trials:[],visualAccepted:false,continuousCertificate:false};
 const maximum=Math.max(...proposal.delta.map(Math.abs))*w;
 if(maximum<.5){audit.status='no-resolved-depth-correction';audit.sourceMaximumDeltaPx=maximum;await freshJson(path.join(directory,'audit.json'),audit);return audit;}
 let retainedScale=1;
 const vertexScale=new Float64Array(n).fill(1);
 for(let trial=0;trial<8;trial++){
  const scale=retainedScale,delta=Float64Array.from(proposal.delta,(v,i)=>v*scale*vertexScale[i]),candidate=bake(m,delta),B=compileContinuousSurface(candidate,g,candidate.motionRig,options),refusedVertices=new Set(),indirectFoldVertices=new Set(),localReduction=new Map();
  const check={poses:0,pivotExact:A.headOriginDiagnostics.pivotDepth===B.headOriginDiagnostics.pivotDepth,neutralDeltaPx:0,maximumSecondaryMovementPx:0,newProjectedFolds:0,nonfiniteTriangles:0,firstFold:null,maximumDepthDeltaPx:Math.max(...delta.map(Math.abs))*w};
  for(const roll of[-1,-.75,-.5,-.25,0,.25,.5,.75,1])for(let y=-8;y<=8;y++)for(let p=-8;p<=8;p++)for(const opening of[-.16,1]){
   for(const s of[A,B])s.update(y*limits.yaw/8,p*limits.pitch/8,roll,0,{opening,width:0});check.poses++;
   for(let i=0;i<n;i++){
    const change=Math.max(Math.abs(B.target[2*i]-A.target[2*i]),Math.abs(B.target[2*i+1]-A.target[2*i+1]))*w;
    if(!delta[i])check.maximumSecondaryMovementPx=Math.max(check.maximumSecondaryMovementPx,change);
    if(y===0&&p===0&&roll===0)check.neutralDeltaPx=Math.max(check.neutralDeltaPx,change);
   }
   for(let k=0;k<tri.length;k+=3){const a=area(A.target,tri,k),b=area(B.target,tri,k);if(!Number.isFinite(b))check.nonfiniteTriangles++;if(a>0&&b<=0){
    const ratio=retainedJawTriangleFraction(a,b);
    for(let j=0;j<3;j++)if(delta[tri[k+j]])localReduction.set(tri[k+j],Math.min(localReduction.get(tri[k+j])??1,ratio));
    check.newProjectedFolds++;for(let j=0;j<3;j++){if(delta[tri[k+j]])refusedVertices.add(tri[k+j]);else indirectFoldVertices.add(tri[k+j]);}check.firstFold??={yaw:y*limits.yaw/8,pitch:p*limits.pitch/8,roll,opening,triangle:k/3};}}
  }
  // The reader's tangent filters can propagate a depth change to an adjacent
  // element. Halve contributors within its largest existing local radius,
  // rather than changing the tolerance for an indirectly affected fold.
  const influence=.34*Math.hypot(m.motionRig.landmarks[291][0]-m.motionRig.landmarks[61][0],m.motionRig.landmarks[291][1]-m.motionRig.landmarks[61][1]);
  for(const i of indirectFoldVertices)for(let j=0;j<n;j++)if(delta[j]&&Math.hypot(g.reference[2*i]-g.reference[2*j],g.reference[2*i+1]-g.reference[2*j+1])<influence){refusedVertices.add(j);localReduction.set(j,Math.min(localReduction.get(j)??1,.5));}
  const accepted=check.poses===5202&&check.pivotExact&&check.neutralDeltaPx===0&&check.maximumSecondaryMovementPx<=.05&&check.newProjectedFolds===0&&check.nonfiniteTriangles===0&&check.maximumDepthDeltaPx>=.5;
  audit.trials.push({scale,accepted,protectedVertices:fixed.filter(Boolean).length,refusedVertices:[...refusedVertices],localReductions:[...localReduction],...check});
  if(accepted){
   decoded.manifest.motionRig.surfaceDepth=candidate.motionRig.surfaceDepth;
   audit.status='sampled-reader-checks-passed';audit.retainedScale=scale;audit.changedVertices=delta.filter(Boolean).length;
   await freshJson(path.join(directory,'retained-depth.json'),{deltaDepthPx:Array.from(delta,v=>v*w)});await freshJson(path.join(directory,'audit.json'),audit);return audit;
  }
  // Retain a bounded portion of each local correction instead of discarding
  // whole contributing vertices and losing all resolved relief. The original
  // proposal and pinned anchors remain fixed. Eight attempts maximum;
  // every accepted result must still satisfy all the original reader gates.
  if(!check.pivotExact||check.neutralDeltaPx!==0||check.nonfiniteTriangles)break;
  if(refusedVertices.size){for(const i of refusedVertices)vertexScale[i]*=localReduction.get(i)??.5;}
  else if(check.newProjectedFolds===0&&check.maximumSecondaryMovementPx>.05)retainedScale*=.5;
  else break;
 }
 audit.status='reader-safety-rejected';await freshJson(path.join(directory,'audit.json'),audit);
 throw new HeadPipelineError('PREPARATION_GATE','Jaw boundary has no resolved correction satisfying the unchanged reader checks');
}
