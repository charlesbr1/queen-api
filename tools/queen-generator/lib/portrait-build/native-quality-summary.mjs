import path from 'node:path';
import {nativeEyeDiagnostics} from './native-eye-diagnostics.mjs';
import {readJson,fileRecord,canonical,within} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
import {measureNeutralView,readInitialNeutralAssessment} from '../photo-pipeline/lib/neutral-views.mjs';
import {NATIVE_POSE_POLICY,readPoseFile} from '../photo-pipeline/lib/native-pose.mjs';
/** Quality outcomes for required native roles, with an explicit denominator.
 * A selection can fail global angular coverage even when every photo passes.
 * Logical attempts are not an inference counter: cache provenance is separate. */
export function summarizeNativeSelection(selection,expectedRoles){
 const head=selection?.schema==='queen.head.neutral-view-selection.v1';
 if(!head&&selection?.schema!=='queen.expression-selection.v1')throw Error('Native selection report required');
 if(!['complete','failed'].includes(selection.status)||!Array.isArray(expectedRoles)||expectedRoles.length===0||new Set(expectedRoles).size!==expectedRoles.length)throw Error('Explicit unique native roles required');
 const frame=a=>head?a:a.frame,key=f=>head?f.pointId:f.id;
 const accepted=a=>a.quality?.accepted===true&&(!head||!a.pose||a.pose.quality?.accepted===true&&a.pose.correctionStable!==false);
 const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 if(!Array.isArray(selection.attempts))throw Error('Native attempts required');
 const byRole=new Map(expectedRoles.map(k=>[k,[]]));
 for(const a of selection.attempts){const f=frame(a);if(!byRole.has(key(f))||!hash(f.rgb?.sha256)||!hash(f.landmarks?.sha256))throw Error('Unbound or unexpected native attempt');byRole.get(key(f)).push(a);}
 const chosen=head?selection.selected:selection.frames;
 if(!Array.isArray(chosen)||new Set(chosen.map(key)).size!==chosen.length||new Set(chosen.map(f=>f.rgb?.sha256)).size!==chosen.length)throw Error('Ambiguous native selection');
 for(const f of chosen)if(!byRole.has(key(f)))throw Error('Unexpected selected native role');
 const unfinished=selection.unfinished??[];
 if(!Array.isArray(unfinished)||new Set(unfinished).size!==unfinished.length||
    unfinished.some(id=>!byRole.has(id)||chosen.some(f=>key(f)===id))||
    selection.unfinished!==undefined&&(head||selection.status!=='failed'||selection.termination?.kind!=='incomplete'))throw Error('Invalid unfinished native roles');
 const counts={roles:expectedRoles.length,observedRoles:0,firstCandidate:0,afterRetry:0,rejected:0,unfinished:0,logicalAttempts:selection.attempts.length};
 const roles=[];
 for(const id of expectedRoles){
  const attempts=byRole.get(id),selected=chosen.find(f=>key(f)===id);
  // Four raw candidates, each with at most one neutral correction, plus
  // one optional acquisition. Expression observations allow three candidates.
  if(attempts.length>(head?9:3))throw Error('Native attempt budget exceeded');
  if(attempts.length)counts.observedRoles++;
  let outcome='unfinished',selectedAttempt=null;
  if(selected){
   const matches=attempts.flatMap((a,i)=>accepted(a)&&frame(a).rgb.sha256===selected.rgb.sha256&&frame(a).landmarks.sha256===selected.landmarks.sha256?[i]:[]);
   if(matches.length!==1)throw Error('Selected photo lacks unique accepted measurement evidence');
   selectedAttempt=matches[0]+1;outcome=selectedAttempt===1?'firstCandidate':'afterRetry';
  }else if(attempts.length&&selection.status==='failed'&&!unfinished.includes(id))outcome='rejected';
  counts[outcome]++;roles.push({id,outcome,attempts:attempts.length,selectedAttempt,sourceSha256:selected?.rgb.sha256??null});
 }
 if(selection.status==='complete'&&(counts.rejected||counts.unfinished||selection.coverage?.accepted===false))throw Error('Incomplete native selection falsely marked complete');
 return {schema:'queen.native-quality-summary.v1',counts,roles,stagePassed:selection.status==='complete',angularCoveragePassed:head?selection.coverage?.accepted??null:null,inferenceOrigin:'See bound generation receipts; attempt count does not imply new inference',visualAccepted:false};
}

async function boundNativeJson(root,state,stage,name){
 const entry=state.completed.find(row=>row.stage===stage);
 if(!entry||!new RegExp('^stages/'+stage+'/[a-f0-9-]{36}$').test(entry.attempt))throw Error('Native summary upstream is not sealed');
 const expected=entry.files.find(row=>row.file==='output/'+name);
 if(!expected)throw Error('Native summary artifact is not in the accepted inventory');
 return readJson(path.join(root,entry.attempt,'output',name),{expected,limit:16*1024*1024});
}
export async function nativeSelectionRoles(root,state,stage){
 const upstream=stage==='visionRaw'?'rawManifest':stage==='visionExpressions'?'expressionManifest':null;
 if(!upstream)throw Error('Unknown native quality stage');
 const {value,record}=await boundNativeJson(root,state,upstream,'manifest.json');
 if(!Array.isArray(value.frames))throw Error('Native request denominator missing');
 return {roles:value.frames.map(r=>stage==='visionRaw'?r.pointId:r.id),requests:record};
}
export async function readNativeStageQuality(root,state,stage){
 const name=stage==='visionRaw'?'neutral-selection.json':stage==='visionExpressions'?'selection.json':null;
 if(!name)throw Error('Unknown native quality stage');
 const expected=await nativeSelectionRoles(root,state,stage),selection=await boundNativeJson(root,state,stage,name);
 const initialCandidates=stage==='visionRaw'?await readNativeInitialQuality(root,state,selection):null;
 return {...summarizeNativeSelection(selection.value,expected.roles),requests:expected.requests,selection:selection.record,...(initialCandidates?{initialCandidates}:{})};
}
export async function readNativeQuality(root,state){
 const reports={};
 for(const [stage,key]of [['visionRaw','head'],['visionExpressions','expressions']])
  reports[key]=await readNativeStageQuality(root,state,stage);
 return reports;
}

/** Initial capture results have a separate denominator from visited selection
 * routes. An eligible initial photo is not a selected view or a passed stage. */
export async function readNativeInitialQuality(root,state,selection){
 if(!selection.value.initialAssessment)return null;
 const manifest=await boundNativeJson(root,state,'rawManifest','manifest.json');
 const raw=await boundNativeJson(root,state,'fluxRaw','receipt.json');
 const v=selection.value,folder=path.dirname(selection.record.path);
 requireThat(v.schema==='queen.head.neutral-view-selection.v1'&&within(root,folder)&&
  manifest.value.schema==='queen.head.raw-photo-input.v1'&&
  raw.value.status==='complete'&&raw.value.schema==='queen.head.raw-photo-generation.v1'&&
  raw.value.manifestSha256===manifest.record.sha256&&raw.value.sourceSha256===manifest.value.source.sha256&&
  v.sourceSha256===manifest.value.source.sha256,'CONTRACT','Initial report source or upstream receipt differs');
 await fileRecord(manifest.value.source.path,{expected:manifest.value.source});
 const initial=raw.value.frames;
 requireThat(Array.isArray(initial)&&initial.length===manifest.value.frames.length&&new Set(initial.map(r=>r.pointId)).size===initial.length,'CONTRACT','Complete unique initial photographs required');
 for(const row of initial){
  const request=manifest.value.frames.find(r=>r.pointId===row.pointId);
  requireThat(request&&canonical(request)===canonical({pointId:row.pointId,yaw:row.yaw,pitch:row.pitch,prompt:row.prompt}),'CONTRACT','Initial manifest request differs');
 }
 requireThat(within(folder,v.reference.path),'CONTRACT','Initial reference escaped its stage');
 const reference=await readJson(v.reference.path,{expected:v.reference});
 const posePolicy=v.poseReference?NATIVE_POSE_POLICY:undefined;
 const poseReference=posePolicy?await readPoseFile({},folder,v.poseReference,manifest.value.source.sha256):undefined;
 requireThat(measureNeutralView(reference.value,reference.value,poseReference).accepted,'CONTRACT','Initial original expression is not neutral');
 const assessment=await readInitialNeutralAssessment({root:folder,selection:v,manifest:manifest.value,initial,reference:reference.value,poseReference,posePolicy});
 const rows=[];
 for(const r of assessment.value.rows){
  // Keep the admission schema and historic receipts intact. These additional
  // cues use the same authenticated landmarks, never another measurement run.
  const view=await readJson(r.landmarks.path,{expected:r.landmarks});
  rows.push({id:r.pointId,sourceSha256:r.rgb.sha256,neutralAccepted:r.quality.accepted,poseAccepted:r.pose?.quality.accepted??null,
   eligible:r.quality.accepted&&r.pose?.quality.accepted!==false,neutralReasons:r.quality.reasons,poseReasons:r.pose?.quality.reasons??[],
   eyeDiagnostics:{reference:reference.record,view:view.record,...nativeEyeDiagnostics(view.value,reference.value)}});
 }
 return {schema:'queen.native-initial-quality-summary.v1',assessment:assessment.record,
  counts:{roles:rows.length,eligible:rows.filter(r=>r.eligible).length,rejected:rows.filter(r=>!r.eligible).length},rows,
  angularGateUsed:Boolean(posePolicy),selectedByThisSummary:false,visualAccepted:false};
}
