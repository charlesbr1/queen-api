import test from 'node:test';
import assert from 'node:assert/strict';
import {measureNativePose,NATIVE_POSE_POLICY} from '../lib/native-pose.mjs';
import {poseFeedbackRequest} from '../lib/pose-feedback.mjs';
const pose=(pitch,yaw=0,roll=0)=>({faces:1,angles:{pitch,yaw,roll}});
test('Measured pose rejects the four visually failed R98 downward views',()=>{
 for(const [neutral,down] of [[2.1,1.4],[2.2,1],[-2.2,-1.1],[2.8,1.2]]){
  const r=measureNativePose(pose(down),pose(neutral),{yaw:0,pitch:10});assert.equal(r.accepted,false);assert.ok(r.reasons.includes('wrong-or-insufficient-pitch'));
 }
 assert.equal(measureNativePose(pose(.1),pose(2.8),{yaw:0,pitch:-12}).accepted,false);
});
test('Real nods and turns pass; a wrong direction, oversized nod or off-axis drift fails',()=>{
 const neutral=pose(4.2,-2.1,3.2);
 assert.equal(measureNativePose(pose(18.2,-.1,1.2),neutral,{yaw:0,pitch:14}).accepted,true);
 assert.equal(measureNativePose(pose(-9.6,-1.3,1.9),neutral,{yaw:0,pitch:-20}).accepted,true);
 assert.equal(measureNativePose(pose(2.9,19.9,3.9),neutral,{yaw:22,pitch:0}).accepted,true);
 for(const p of [pose(-10),pose(36),pose(15,13),pose(15,0,13),{faces:0},pose(NaN)])assert.equal(measureNativePose(p,neutral,{yaw:0,pitch:10}).accepted,false);
 assert.throws(()=>measureNativePose(pose(15),{faces:0},{yaw:0,pitch:10}),/Original head pose/);
 assert.throws(()=>measureNativePose(pose(15),neutral,{yaw:10,pitch:10}),/cardinal/);
});

test('per-photo usability bounds are independent of the complete bank coverage certificate',()=>{
 assert.equal(measureNativePose(pose(-6.327,-17.375),pose(0),{yaw:-22,pitch:0}).accepted,true);
 for(const yaw of [-24,-22,-20,20,22,24])assert.equal(measureNativePose(pose(1,yaw),pose(0),{yaw:Math.sign(yaw)*22,pitch:0}).accepted,true);
 for(const yaw of [8,15,33,45])assert.equal(measureNativePose(pose(0,yaw),pose(0),{yaw:22,pitch:0}).accepted,false);
 assert.equal(measureNativePose(pose(9,24),pose(0),{yaw:22,pitch:0}).accepted,false);
 for(const pitch of [-16,-14,-12,12,14,16])assert.equal(measureNativePose(pose(pitch,1),pose(0),{yaw:0,pitch:Math.sign(pitch)*14}).accepted,true);
});

test('measured overshoot reduces the next text command and counteracts the orthogonal drift',()=>{
 const target={pointId:5,yaw:-22,pitch:0,prompt:'original request'};
 const quality=measureNativePose(pose(-4.31,-31.83,1.53),pose(0),target);
 const next=poseFeedbackRequest(target,quality,null,1,NATIVE_POSE_POLICY);
 assert.equal(next.request.yaw,-22);assert.equal(next.request.pitch,0);
 assert.equal(next.feedback.commandedAxisDegrees,15);
 assert.equal(next.feedback.counterAxisDegrees,3.5);
 assert.match(next.request.prompt,/15 degrees/);assert.match(next.request.prompt,/LOWER/);
 const again=poseFeedbackRequest(target,measureNativePose(pose(-1,-25),pose(0),target),next.feedback,2,NATIVE_POSE_POLICY);
 assert.equal(again.feedback.commandedAxisDegrees,13);
 assert.notEqual(again.request.prompt,next.request.prompt);
 assert.equal(poseFeedbackRequest(target,{delta:null},null,1,NATIVE_POSE_POLICY),null);
});

test('the primary nod precedes counter-drift and gaze cannot ask for an opposite head direction',()=>{
 const target={pointId:1,yaw:0,pitch:14,prompt:'original'};
 const next=poseFeedbackRequest(target,measureNativePose(pose(-5,2),pose(0),target),null,2,NATIVE_POSE_POLICY);
 assert.ok(next.request.prompt.indexOf('Lower the entire face')<next.request.prompt.indexOf('tiny amount'));
 assert.doesNotMatch(next.request.prompt,/pupils looking upward/);
 assert.equal(next.request.pitch,14);
});
