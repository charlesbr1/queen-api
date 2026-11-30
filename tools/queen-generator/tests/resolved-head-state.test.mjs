import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvedHeadState,validateResolvedHeadState} from '../lib/portrait-review/resolved-head-state.mjs';
const input=()=>({api:['setControls'],controls:{yaw:-1,pitch:0,roll:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0}});
const diagnostics=()=>({state:'ready',motion:{controls:{yaw:-1,pitch:0,roll:0,brow:0,speechOpening:-.16,speechWidth:0,speechProtrusion:0},observedHead:{nodeWeights:[0,.5,0]}},localMouth:{frame:[350,530,100,0],textureBank:{nodes:[{layer:13,weight:1}],sampling:{staleLastOralDraw:true}}},speechArticulation:null});
test('resolved raw-head summary copies current controls/frame and excludes cached oral sampling',()=>{
 const d=diagnostics(),r=resolvedHeadState(d);assert.deepEqual(validateResolvedHeadState(r,input(),{required:true}),{available:true,reuseEligible:true});
 assert.equal(Object.hasOwn(r,'sampling'),false);assert.equal(Object.hasOwn(r,'materialNodes'),false);
 d.motion.controls.yaw=1;d.localMouth.frame.fill(9);d.motion.observedHead.nodeWeights.fill(8);
 assert.equal(r.motionControls.yaw,-1);assert.deepEqual(r.mouthFrame,[350,530,100,0]);assert.deepEqual(r.observedHeadWeights,[0,.5,0]);
});
test('unsupported historical diagnostics remain unavailable and cannot qualify final image reuse',()=>{
 const r=resolvedHeadState({state:'ready'});assert.equal(validateResolvedHeadState(r,input()).reuseEligible,false);
 assert.throws(()=>validateResolvedHeadState(r,input(),{required:true}),/unavailable/);
});
test('wrong resolved controls, semantic carryover and nonfinite frames refuse',()=>{
 for(const mutate of [r=>r.motionControls.yaw=1,r=>r.motionControls.roll=.1,r=>r.motionControls.speechOpening=0,r=>r.motionControls.speechJaw=0,r=>r.semanticArticulation={speechOpening:.5},r=>r.mouthFrame[2]=NaN,r=>r.mouthFrame=[0,0,0,0],r=>r.observedHeadWeights=[Infinity],r=>r.state='disposed']){
  const r=resolvedHeadState(diagnostics());mutate(r);assert.throws(()=>validateResolvedHeadState(r,input(),{required:true}));
 }
});
test('explicit jaw articulation remains distinct from omitted coupling',()=>{
 const i=input();i.controls.speechJaw=.25;const d=diagnostics();d.motion.controls.speechJaw=.25;const r=resolvedHeadState(d);
 assert.equal(validateResolvedHeadState(r,i,{required:true}).reuseEligible,true);assert.throws(()=>validateResolvedHeadState(r,input(),{required:true}),/coupling/);
 assert.throws(()=>validateResolvedHeadState(r,{api:['setHeadMotionState','setSpeechPose'],headMotion:Array(19).fill(0)}),/actual public call/);
});
test('resolved oral controls must match the bound archive response',()=>{
 const raw=input();
 Object.assign(raw.controls,{speechOpening:1,speechWidth:1,speechJaw:1});
 const d=diagnostics();
 Object.assign(d.motion.controls,{speechOpening:.8,speechWidth:.76,speechJaw:.8});
 const articulationResponse={kind:'upper-range-opening-response-v1',unchangedThrough:.5,maximum:.8,
  width:{unchangedThrough:.5,maximum:.76}};
 const state=resolvedHeadState(d);
 assert.equal(validateResolvedHeadState(state,raw,{required:true,articulationResponse}).reuseEligible,true);
 assert.throws(()=>validateResolvedHeadState(state,raw),/speechOpening/);
 state.motionControls.speechWidth=1;
 assert.throws(()=>validateResolvedHeadState(state,raw,{articulationResponse}),/speechWidth/);
});
