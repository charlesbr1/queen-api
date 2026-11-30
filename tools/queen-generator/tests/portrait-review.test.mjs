import test from 'node:test';import assert from 'node:assert/strict';
import {portraitReviewPlan,validateRenderReport} from '../lib/portrait-review/plan.mjs';
import {resolvedHeadState} from '../lib/portrait-review/resolved-head-state.mjs';
const phrases=Array.from({length:22},(_,i)=>({id:'phrase-'+i}));
const plan=portraitReviewPlan(phrases),task={runId:'new-run',sha256:'a'.repeat(64),clientSha256:'b'.repeat(64)};
const valid=()=>({schema:'queen.browser-render-evidence.v2',runId:task.runId,archiveSha256:task.sha256,clientSha256:task.clientSha256,visualAccepted:false,samples:plan.samples.map((s,i)=>({id:s.id,elapsedMs:i*40,frameIntervalMs:i?40:0,rgbaSha256:s.id==='angle-0-0'||s.group==='rest'?'c'.repeat(64):i.toString(16).padStart(64,'0'),opaquePixels:1234,meanStepDifference:0}))});
test('review includes combined extremes, progressive closure/reopening and every phrase',()=>{
 assert.equal(plan.samples.filter(s=>s.group==='combined').length,12);assert.equal(plan.samples.filter(s=>s.group==='diction').length,66);assert.equal(plan.samples.filter(s=>s.group==='temporal').length,51);
 assert.deepEqual(plan.requestedDegrees,{yaw:16,pitch:9});assert.equal(new Set(plan.samples.map(s=>s.id)).size,plan.samples.length);
});
test('execution proof cannot confer visual approval',()=>{assert.equal(validateRenderReport(valid(),task,plan).visualAccepted,false);const r=valid();r.visualAccepted=true;assert.throws(()=>validateRenderReport(r,task,plan),/visual/);});
test('stale, missing, reordered, empty frames and nonfinite metrics fail closed',()=>{
 for(const mutate of [r=>r.runId='closed-run',r=>r.archiveSha256='0'.repeat(64),r=>r.clientSha256='0'.repeat(64),r=>r.samples[1].elapsedMs=0,r=>r.samples.forEach(s=>s.rgbaSha256='c'.repeat(64)),r=>r.samples.pop(),r=>r.samples.reverse(),r=>r.samples[0].opaquePixels=0,r=>r.samples[0].meanStepDifference=NaN,r=>r.samples.at(-1).rgbaSha256='d'.repeat(64)]){
  const r=valid();mutate(r);assert.throws(()=>validateRenderReport(r,task,plan));
 }
});
const withInputs=()=>{const r=valid();r.runtimeInputPolicy='complete-public-api-v1';r.staticFramePolicy='all-native-plan-v1';for(const[sample,i]of plan.samples.map((s,i)=>[s,i])){const row=r.samples[i];row.runtimeInput=sample.phrase?{api:['setHeadMotionState','setSpeechPose'],headMotion:Array(19).fill(0),speechPose:{width:0,cornerY:0,opening:.3,stretchY:0,closure:0,rest:false,activity:'speaking',source:'timeline'}}:{api:['setControls'],controls:{yaw:0,pitch:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0,...sample.controls}};if(sample.phrase)row.audioSeconds=.04;}return r;};
test('new evidence retains actual raw and semantic APIs without granting visual approval',()=>{const r=withInputs();assert.equal(r.samples.filter(s=>s.runtimeInput.api[0]==='setHeadMotionState').length,66);assert.equal(validateRenderReport(r,task,plan).technicalRenderPassed,true);});
test('semantic pose evidence cannot be replaced by raw flags, missing channels or nonfinite values',()=>{for(const change of [s=>s.runtimeInput={api:['setControls'],controls:{speechContact:1}},s=>s.runtimeInput.headMotion.pop(),s=>s.runtimeInput.headMotion[3]=1,s=>delete s.runtimeInput.speechPose,s=>s.runtimeInput.speechPose.closure=NaN,s=>delete s.audioSeconds]){const r=withInputs();change(r.samples.find(s=>s.runtimeInput.api[0]==='setHeadMotionState'));assert.throws(()=>validateRenderReport(r,task,plan),/semantic/);}});
test('new raw input evidence must match the exact declared public call',()=>{const r=withInputs();r.samples[0].runtimeInput.controls.yaw=.5;assert.throws(()=>validateRenderReport(r,task,plan),/controls/);});
const withResolved=()=>{const r=withInputs();r.resolvedHeadStatePolicy='public-diagnostics-v1';for(const row of r.samples){if(row.runtimeInput.api[0]!=='setControls')continue;const c=row.runtimeInput.controls;row.resolvedHeadState=resolvedHeadState({state:'ready',motion:{controls:{yaw:c.yaw,pitch:c.pitch,roll:0,brow:0,speechOpening:c.speechOpening,speechWidth:c.speechWidth,speechProtrusion:0}},localMouth:{frame:[350,530,100,0]},speechArticulation:null});}return r;};
test('current raw-head evidence binds actual resolved diagnostics without changing166 input coverage',()=>{
 const r=withResolved();assert.equal(r.samples.length,166);assert.equal(validateRenderReport(r,task,plan).technicalRenderPassed,true);
 assert.equal(r.samples.filter(s=>s.resolvedHeadState).length,100);
});
test('declared resolved-state policy rejects missing diagnostics and wrong resolved poses',()=>{
 for(const mutate of [r=>delete r.samples[0].resolvedHeadState,r=>r.samples[0].resolvedHeadState.motionControls.pitch=.5,r=>r.samples[0].resolvedHeadState.semanticArticulation={},r=>r.resolvedHeadStatePolicy='guessed-state']){
  const r=withResolved();mutate(r);assert.throws(()=>validateRenderReport(r,task,plan));
 }
});
