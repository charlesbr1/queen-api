import path from 'node:path';
import {neutralJson,resumedNeutralFile} from './neutral-resume.mjs';
import {readJson,fileRecord,freshJson,canonical,within} from './files.mjs';
import {requireThat} from './errors.mjs';

// Per-photo limits bound usable observations; they do not certify the reader's
// range. The complete measured bank must independently enclose ±16° / ±9°.
export const NATIVE_POSE_POLICY = Object.freeze({schema:'queen.native-pose-policy.v3',minimumPitchDelta:10,maximumPitchDelta:24,minimumYawDelta:16,maximumYawDelta:32,maximumOffAxisDelta:8,maximumRollDelta:6,targetYawDelta:22,targetPitchDelta:14,commonDegreesPerUnit:{yaw:16,pitch:9},retryStrategy:'measured-bank-feedback-v1'});
const MODEL_SHA='64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';

export function validateNativePosePolicy(policy,runtime){
 requireThat(canonical(policy)===canonical(NATIVE_POSE_POLICY),'CONFIG','Pin the measured native pose policy');
 requireThat(runtime.recipe.neutralViewPolicy&&runtime.executables.pythonEyelids&&runtime.sources.poseMeasure&&runtime.sources.eyelidModel,'CONFIG','Native pose validation needs neutral selection, CPU landmark runtime and pinned model');
 for(const r of runtime.recipe.rawRequests)requireThat((r.yaw===0)!==(r.pitch===0),'CONFIG','Native pose policy currently requires cardinal head requests');
 return policy;
}
export function measureNativePose(view,reference,request,policy=NATIVE_POSE_POLICY){
 const valid=r=>r?.faces===1&&r.angles&&['pitch','yaw','roll'].every(k=>typeof r.angles[k]==='number'&&Number.isFinite(r.angles[k])&&Math.abs(r.angles[k])<=180);
 requireThat(valid(reference),'NATIVE_POSE_QUALITY','Original head pose is not measurable');
 requireThat(request&&[request.yaw,request.pitch].every(Number.isFinite)&&((request.yaw===0)!==(request.pitch===0)),'CONFIG','A cardinal head request is required');
 const reasons=[];let delta=null;
 if(!valid(view))reasons.push('pose-not-observable');
 else{
  const wrap=x=>((x+540)%360)-180;delta=Object.fromEntries(['pitch','yaw','roll'].map(k=>[k,wrap(view.angles[k]-reference.angles[k])]));
  const axis=request.yaw===0?'pitch':'yaw',other=axis==='pitch'?'yaw':'pitch',prefix=axis==='pitch'?'Pitch':'Yaw',signed=delta[axis]*Math.sign(request[axis]);
  if(signed<policy['minimum'+prefix+'Delta'])reasons.push('wrong-or-insufficient-'+axis);
  if(signed>policy['maximum'+prefix+'Delta'])reasons.push('excessive-'+axis);
  if(Math.abs(delta[other])>policy.maximumOffAxisDelta)reasons.push('off-axis-drift');
  if(Math.abs(delta.roll)>policy.maximumRollDelta)reasons.push('roll-drift');
 }
 return {schema:'queen.native-pose.quality.v1',delta,accepted:reasons.length===0,reasons,limits:policy,visualAccepted:false};
}
export async function measurePoseFile(ctx,out,id,rgb){
 const input=path.join(out,id+'.pose-input.json'),output=path.join(out,id+'.pose.json');
 await neutralJson(ctx,input,{schema:'queen.native-pose.input.v1',images:[{id,rgb}]});
 if(!await resumedNeutralFile(ctx,output))await ctx.run({executable:'pythonEyelids',args:[ctx.runtime.sources.poseMeasure,'--manifest',input,'--model',ctx.runtime.sources.eyelidModel,'--output',output]},{out});
 const record=await fileRecord(output);return {record,value:await readPoseFile(ctx,out,record,rgb.sha256)};
}
export async function readPoseFile(ctx,root,record,imageSha){
 requireThat(record&&typeof record.path==='string','CONTRACT','Bound native pose measurement is missing');
 requireThat(within(root,record.path),'CONTRACT','Native pose measurement escaped its stage');await fileRecord(record.path,{expected:record});
 const {value}=await readJson(record.path);
 requireThat(value.schema==='queen.native-pose.measurements.v1'&&value.modelSha256===MODEL_SHA&&value.mediapipeVersion==='0.10.21'&&value.sourceRgbEdited===false&&value.rows?.length===1&&value.rows[0].imageSha256===imageSha,'CONTRACT','Native pose image/model binding differs');
 return value.rows[0];
}
