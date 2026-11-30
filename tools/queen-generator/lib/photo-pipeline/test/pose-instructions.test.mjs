import test from 'node:test';import assert from 'node:assert/strict';
import {rawRequests} from '../lib/manifest.mjs';
import {poseFeedbackRequest} from '../lib/pose-feedback.mjs';
import {NATIVE_POSE_POLICY,measureNativePose} from '../lib/native-pose.mjs';
import {NATIVE_POSE_INSTRUCTION_POLICY as wording,ADAPTIVE_POSE_INSTRUCTION_POLICY as adaptive,PERSPECTIVE_POSE_INSTRUCTION_POLICY as perspective,CARDINAL_POSE_INSTRUCTION_POLICY as cardinal,poseInstruction} from '../lib/pose-instructions.mjs';
const base={nativePromptInstructionPolicy:'bfl-i2i-native-scene-v1',flux:{model:'black-forest-labs/flux-3-image-klein'}};
const requests=[{pointId:5,yaw:-22,pitch:0,prompt:'Left original.'},{pointId:13,yaw:22,pitch:0,prompt:'Right original.'},{pointId:10,yaw:0,pitch:-14,prompt:'Up original.'},{pointId:1,yaw:0,pitch:14,prompt:'Look toward the chest, bow 15 degrees, pupils at viewer.'}];

test('separated instructions preserve every pose coordinate and the original recipe, and use its numeric target',()=>{
 const recipe={...base,nativePoseInstructionPolicy:wording,rawRequests:structuredClone(requests)},snapshot=structuredClone(recipe);
 const rows=rawRequests(recipe);
 assert.deepEqual(recipe,snapshot);assert.deepEqual(rows.map(({prompt,...r})=>r),requests.map(({prompt,...r})=>r));
 assert.match(rows[0].prompt,/22 degrees toward the LEFT/);assert.match(rows[1].prompt,/22 degrees toward the RIGHT/);
 assert.match(rows[2].prompt,/upward at the neck by approximately 14 degrees/);
 assert.match(rows[3].prompt,/forward at the neck by approximately 14 degrees/);assert.doesNotMatch(rows[3].prompt,/15 degrees|look toward the chest/);
 for(const row of rows){assert.match(row.prompt,/Independently of the head orientation/);assert.match(row.prompt,/pupils directed at the viewer/);assert.doesNotMatch(row.prompt,/NEARLY FRONTAL|midpoint between both eyes/);}
});
test('legacy requests remain verbatim and unknown or incomplete policy selection fails',()=>{
 assert.equal(rawRequests({...base,rawRequests:requests}),requests);
 for(const patch of [{nativePoseInstructionPolicy:'unknown'},{nativePromptInstructionPolicy:undefined},{flux:{model:'flux2'}},{rawRequests:[{pointId:1,yaw:4,pitch:14,prompt:'Diagonal'}]}])
  assert.throws(()=>rawRequests({...base,nativePoseInstructionPolicy:wording,rawRequests:requests,...patch}),e=>e.code==='CONFIG');
});
test('new retry wording does not change measured feedback, counter-axis correction or target coordinates',()=>{
 for(const target of requests)for(let attempt=1;attempt<=3;attempt++){
  const quality={delta:{yaw:target.yaw?Math.sign(target.yaw)*6:2,pitch:target.pitch?Math.sign(target.pitch)*5:3,roll:1}};
  const prior=poseFeedbackRequest(target,quality,null,attempt,NATIVE_POSE_POLICY,1.1);
  const next=poseFeedbackRequest(target,quality,null,attempt,NATIVE_POSE_POLICY,1.1,wording);
  assert.deepEqual(next.feedback,prior.feedback);
  assert.deepEqual({...next.request,prompt:''},{...prior.request,prompt:''});
  assert.match(next.request.prompt,/pupils directed at the viewer/);
  assert.doesNotMatch(next.request.prompt,/NEARLY FRONTAL|nose stays close to the midpoint|small turn|subtle controlled/);
  if(target.yaw){assert.equal(next.feedback.commandedAxisDegrees,30);assert.match(next.request.prompt,/30 degrees toward the/);assert.match(next.request.prompt,/HIGHER/);}
 }
 assert.throws(()=>poseFeedbackRequest(requests[0],{delta:{yaw:-3,pitch:0,roll:0}},null,1,NATIVE_POSE_POLICY,1,'unknown'),e=>e.code==='CONFIG');
});

// Synthetic response curves exercise saturation and overshoot independently
// of any subject. They do not claim the image model follows the wider command.
test('explicit adaptive instructions escape low-response saturation while keeping photographic gates',()=>{
 const recipe={...base,nativePoseInstructionPolicy:adaptive,nativePosePolicy:NATIVE_POSE_POLICY,rawRequests:requests};
 assert.deepEqual(rawRequests(recipe),rawRequests({...recipe,nativePoseInstructionPolicy:wording}));
 const target=requests[0],pose=yaw=>({faces:1,angles:{yaw,pitch:0,roll:0}});
 const under=measureNativePose(pose(-8),pose(0),target);
 assert.equal(under.accepted,false);
 const old=poseFeedbackRequest(target,under,{commandedAxisDegrees:30},2,NATIVE_POSE_POLICY,1,wording);
 const next=poseFeedbackRequest(target,under,{commandedAxisDegrees:30},2,NATIVE_POSE_POLICY,1,adaptive);
 assert.equal(old.feedback.commandedAxisDegrees,30);assert.equal(next.feedback.commandedAxisDegrees,60);
 assert.equal(next.feedback.proposedCommandedAxisDegrees,82.5);assert.equal(next.feedback.commandSaturated,true);
 assert.deepEqual({...next.request,prompt:''},{...target,prompt:''});assert.match(next.request.prompt,/60 degrees toward the LEFT/);
 // A larger instruction never allows a 40-degree photograph through the gate.
 const overshoot=measureNativePose(pose(-40),pose(0),target);assert.equal(overshoot.accepted,false);assert.ok(overshoot.reasons.includes('excessive-yaw'));
 const correction=poseFeedbackRequest(target,overshoot,next.feedback,3,NATIVE_POSE_POLICY,1,adaptive);
 assert.equal(correction.feedback.commandedAxisDegrees,33);assert.equal(correction.feedback.commandSaturated,false);
 assert.equal(measureNativePose(pose(-22),pose(0),target).accepted,true);
});
test('adaptive commands stay finite for missing response and need an explicit measured recipe',()=>{
 assert.throws(()=>rawRequests({...base,nativePoseInstructionPolicy:adaptive,rawRequests:requests}),e=>e.code==='CONFIG');
 for(const target of requests){
  let feedback=null;
  for(let attempt=1;attempt<=3;attempt++){
   const next=poseFeedbackRequest(target,{delta:{yaw:0,pitch:0,roll:0}},feedback,attempt,NATIVE_POSE_POLICY,1,adaptive);
   assert.ok(Number.isFinite(next.feedback.commandedAxisDegrees)&&next.feedback.commandedAxisDegrees<=60);
   feedback=next.feedback;
  }
 }
 assert.throws(()=>poseInstruction({axis:'yaw',direction:'LEFT',command:60.5,correction:'Keep level.',instructionPolicy:adaptive}),e=>e.code==='CONFIG');
 assert.throws(()=>poseInstruction({axis:'yaw',direction:'LEFT',command:60,correction:'Keep level.',attempt:4,instructionPolicy:adaptive}),e=>e.code==='CONFIG');
});


test('perspective recovery is restricted to the first pure under-yaw refusal on either side',()=>{
 const pose=(yaw,pitch=0,roll=0)=>({faces:1,angles:{yaw,pitch,roll}});
 for(const target of requests.slice(0,2)){
  const sign=Math.sign(target.yaw),quality=measureNativePose(pose(sign*8),pose(0),target);
  const next=poseFeedbackRequest(target,quality,null,1,NATIVE_POSE_POLICY,1,perspective);
  assert.equal(next.feedback.instructionKind,'nose-cheek-perspective');
  assert.equal(next.feedback.commandedAxisDegrees,null);assert.equal(next.feedback.commandRange,null);
  assert.equal(next.feedback.counterAxisDegrees,0);assert.equal(next.feedback.numericFeedbackBasis,null);
  assert.match(next.request.prompt,/nose is seen from the side and the far cheek is partly hidden/);
  assert.ok(next.request.prompt.includes('frame-'+(sign<0?'left':'right')));
  assert.doesNotMatch(next.request.prompt,/degrees/);
  assert.deepEqual({...next.request,prompt:''},{...target,prompt:''});
  for(const measured of [pose(sign*2),pose(-sign*8),pose(sign*40),pose(sign*22),pose(sign*8,12),pose(sign*8,0,8)]){
   const q=measureNativePose(measured,pose(0),target);
   assert.equal(poseFeedbackRequest(target,q,null,1,NATIVE_POSE_POLICY,1,perspective).feedback.instructionKind,'numeric-head-and-gaze');
  }
  for(const attempt of [2,3])assert.equal(poseFeedbackRequest(target,quality,null,attempt,NATIVE_POSE_POLICY,1,perspective).feedback.instructionKind,'numeric-head-and-gaze');
 }
});
test('failed qualitative pose restarts a numeric target without inventing a command response',()=>{
 const target=requests[0],pose=yaw=>({faces:1,angles:{yaw,pitch:0,roll:0}});
 const first=poseFeedbackRequest(target,measureNativePose(pose(-8),pose(0),target),null,1,NATIVE_POSE_POLICY,1,perspective);
 // Both a near-frontal result and an over-rotation lack a numerical command.
 for(const yaw of [-2,-40]){
  const second=poseFeedbackRequest(target,measureNativePose(pose(yaw),pose(0),target),first.feedback,2,NATIVE_POSE_POLICY,1,perspective);
  assert.equal(second.feedback.commandedAxisDegrees,22);assert.equal(second.feedback.proposedCommandedAxisDegrees,22);
  assert.equal(second.feedback.numericFeedbackBasis,'target-after-qualitative');
  const third=poseFeedbackRequest(target,measureNativePose(pose(-8),pose(0),target),second.feedback,3,NATIVE_POSE_POLICY,1,perspective);
  assert.equal(third.feedback.commandedAxisDegrees,60);assert.equal(third.feedback.numericFeedbackBasis,'numeric-response');
  assert.throws(()=>poseFeedbackRequest(target,measureNativePose(pose(-8),pose(0),target),third.feedback,4,NATIVE_POSE_POLICY,1,perspective),e=>e.code==='CONFIG');
 }
});
test('perspective policy preserves initial and vertical instructions and requires measured FLUX 3 captions',()=>{
 const recipe={...base,nativePoseInstructionPolicy:perspective,nativePosePolicy:NATIVE_POSE_POLICY,rawRequests:requests};
 assert.deepEqual(rawRequests(recipe),rawRequests({...recipe,nativePoseInstructionPolicy:adaptive}));
 for(const patch of [{nativePosePolicy:undefined},{nativePromptInstructionPolicy:undefined},{flux:{model:'flux2'}}])
  assert.throws(()=>rawRequests({...recipe,...patch}),e=>e.code==='CONFIG');
 for(const target of requests.slice(2)){
  const quality={accepted:false,reasons:['wrong-or-insufficient-pitch'],delta:{yaw:0,pitch:Math.sign(target.pitch)*5,roll:0}};
  const next=poseFeedbackRequest(target,quality,null,1,NATIVE_POSE_POLICY,1,perspective);
  const prior=poseFeedbackRequest(target,quality,null,1,NATIVE_POSE_POLICY,1,adaptive);
  assert.deepEqual(next.request,prior.request);assert.equal(next.feedback.commandedAxisDegrees,prior.feedback.commandedAxisDegrees);
  assert.equal(next.feedback.instructionKind,'numeric-head-and-gaze');
 }
});


test('downward cue is confined to a directed isolated refusal and one slot',()=>{
 const target=requests[3],pose=(pitch,yaw=0,roll=0)=>({faces:1,angles:{pitch,yaw,roll}}),ref=pose(0);
 const quality=measureNativePose(pose(2.1),ref,target);
 const next=poseFeedbackRequest(target,quality,null,1,NATIVE_POSE_POLICY,1,cardinal);
 assert.equal(next.feedback.schema,'queen.native-pose-feedback.v6');
 assert.equal(next.feedback.instructionKind,'bowed-head-perspective');
 assert.equal(next.feedback.commandedAxisDegrees,null);assert.equal(next.feedback.commandRange,null);assert.equal(next.feedback.commandSaturated,null);
 assert.equal(next.feedback.numericFeedbackBasis,null);assert.equal(next.feedback.counterAxisDegrees,0);
 assert.deepEqual({...next.request,prompt:''},{...target,prompt:''});
 assert.match(next.request.prompt,/chin very close to the chest/);assert.match(next.request.prompt,/neck and shoulders visible/);assert.doesNotMatch(next.request.prompt,/degrees/);
 for(const p of [pose(-2),pose(0),pose(30),pose(14),pose(5,9),pose(5,0,7)]){
  const q=measureNativePose(p,ref,target);
  assert.equal(poseFeedbackRequest(target,q,null,1,NATIVE_POSE_POLICY,1,cardinal).feedback.instructionKind,'numeric-head-and-gaze');
 }
 for(const attempt of [2,3])assert.equal(poseFeedbackRequest(target,quality,null,attempt,NATIVE_POSE_POLICY,1,cardinal).feedback.instructionKind,'numeric-head-and-gaze');
 // A qualitative response cannot become a fictitious response/degree ratio.
 for(const pitch of [2,30]){
  const second=poseFeedbackRequest(target,measureNativePose(pose(pitch),ref,target),next.feedback,2,NATIVE_POSE_POLICY,1,cardinal);
  assert.equal(second.feedback.commandedAxisDegrees,14);assert.equal(second.feedback.numericFeedbackBasis,'target-after-qualitative');
  assert.throws(()=>poseFeedbackRequest(target,quality,second.feedback,4,NATIVE_POSE_POLICY,1,cardinal),e=>e.code==='CONFIG');
 }
});
test('cardinal policy requires the framing guard and preserves initial, horizontal and upward requests',()=>{
 const recipe={...base,nativePoseInstructionPolicy:cardinal,nativeCaptionGuardPolicy:'preserve-head-framing-v1',nativePosePolicy:NATIVE_POSE_POLICY,rawRequests:requests};
 assert.deepEqual(rawRequests(recipe),rawRequests({...recipe,nativePoseInstructionPolicy:perspective}));
 for(const patch of [{nativeCaptionGuardPolicy:undefined},{nativeCaptionGuardPolicy:'unknown'},{nativePosePolicy:undefined},{nativePromptInstructionPolicy:undefined},{flux:{model:'flux2'}}])
  assert.throws(()=>rawRequests({...recipe,...patch}),e=>e.code==='CONFIG');
 for(const target of requests.slice(0,3)){
  const q={accepted:false,reasons:[target.yaw?'wrong-or-insufficient-yaw':'wrong-or-insufficient-pitch'],delta:{yaw:target.yaw?Math.sign(target.yaw)*7:0,pitch:target.pitch?-5:0,roll:0}};
  const a=poseFeedbackRequest(target,q,null,1,NATIVE_POSE_POLICY,1,perspective),b=poseFeedbackRequest(target,q,null,1,NATIVE_POSE_POLICY,1,cardinal);
  assert.deepEqual(a.request,b.request);assert.deepEqual({...a.feedback,schema:null,instructionPolicy:null},{...b.feedback,schema:null,instructionPolicy:null});
 }
});


test('authored direct head prompts retain all measured targets and preserve the original recipe',()=>{
 const old={...base,nativePoseInstructionPolicy:wording,rawRequests:structuredClone(requests)},next={...old,nativePromptInstructionPolicy:'fixed-native-instructions-v1'};
 const before=structuredClone(next),expanded=rawRequests(old),fixed=rawRequests(next);
 assert.deepEqual(fixed.map(({prompt,...r})=>r),expanded.map(({prompt,...r})=>r));assert.deepEqual(next,before);
 for(let i=0;i<fixed.length;i++)assert.notEqual(fixed[i].prompt,expanded[i].prompt);
});
