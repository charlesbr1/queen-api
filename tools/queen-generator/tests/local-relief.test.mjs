import test from 'node:test';import assert from 'node:assert/strict';
import{hairVolumePose,hairSpatialPose}from'../../../packages/queen-client/src/head/stable-appearance/hair-volume.mjs';
test('Spatial hair activation preserves the existing volume projection and remains finite at every full diagonal',()=>{
 for(const y of[-16,-8,0,8,16])for(const p of[-9,-4.5,0,4.5,9])for(const r of[-6,0,6]){
  const a=hairSpatialPose(y,p,r,1.6),b=hairVolumePose(y,p,r,1.6);
  assert.deepEqual(a.projection,b.projection);assert.ok(a.opacity>=0&&a.opacity<=1);assert.ok(a.layer>=0&&a.layer<=1);
  assert.ok(a.rimDirection.every(Number.isFinite));
 }
 assert.equal(hairSpatialPose(0,0,0,1.6).opacity,0);
 assert.equal(hairSpatialPose(0,9,0,1.6).opacity,1);
});
test('Crossing the frontal yaw at nonzero pitch never switches rear material abruptly',()=>{
 for(const pitch of[-9,-4.5,4.5,9])for(const yaw of[-1.6,0,1.6]){
  const a=hairSpatialPose(yaw-1e-6,pitch,0,1.6),b=hairSpatialPose(yaw+1e-6,pitch,0,1.6);
  assert.ok(Math.abs(a.layer-b.layer)<2e-6);assert.ok(Math.hypot(...a.rimDirection.map((v,i)=>v-b.rimDirection[i]))<1e-5);
 }
});
test('Hair rim displacement follows vertical tilt without coupling the head yaw amplitude',()=>{
 for(const yaw of[-16,16]){
  const samples=Array.from({length:37},(_,i)=>hairSpatialPose(yaw,-9+i*.5,0,1.6));
  for(const a of samples)assert.equal(a.projection[0],samples[0].projection[0]);
  assert.equal(Math.abs(samples[18].rimDirection[1]),0);
  assert.ok(samples[0].rimDirection[1]>0);assert.ok(samples[36].rimDirection[1]<0);
 }
});
