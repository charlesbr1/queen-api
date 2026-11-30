import test from 'node:test';
import assert from 'node:assert/strict';
import {oralContactRecess} from '../../../packages/queen-client/src/head/stable-appearance/oral-contact.mjs';
const rotation=(yaw,pitch,roll)=>v=>{
 const a=yaw*Math.PI/180,b=pitch*Math.PI/180,r=roll*Math.PI/180;
 const x=Math.cos(a)*v[0]+Math.sin(a)*v[2],y=Math.sin(b)*Math.sin(a)*v[0]+Math.cos(b)*v[1]-Math.sin(b)*Math.cos(a)*v[2];
 return [Math.cos(r)*x-Math.sin(r)*y,Math.sin(r)*x+Math.cos(r)*y];
};
test('Oral contact has no frontal parallax at any image scale',()=>{
 for(const scale of[.5,1,2])assert.deepEqual(oralContactRecess([200,300,120*scale,0],[200,300,100*scale,0],rotation(0,0,0)),[0,0]);
});
test('The inner oral contact stays attached under roll and changes continuously through both head axes',()=>{
 for(const yaw of[-16,-.001,0,.001,16])for(const pitch of[-9,-.001,0,.001,9]){
  const a=oralContactRecess([0,0,120,0],[0,0,100,0],rotation(yaw,pitch,0));
  for(const roll of[-6,6])for(const scale of[.5,1,2]){
   const r=roll*Math.PI/180,b=oralContactRecess([0,0,120*scale,0],[0,0,100*scale*Math.cos(r),100*scale*Math.sin(r)],rotation(yaw,pitch,roll));
   assert.ok(Math.abs(a[0]-b[0])<1e-12);assert.ok(Math.abs(a[1]-b[1])<1e-12);
  }
  assert.ok(Math.hypot(...a)<.012);
  if(pitch!==0)assert.equal(Math.sign(a[1]),-Math.sign(pitch));
 }
});
test('Oral contact rejects degenerate frames and nonfinite projection before GPU upload',()=>{
 assert.throws(()=>oralContactRecess([0,0,120,0],[0,0,0,0],rotation(0,0,0)),/Invalid/);
 assert.throws(()=>oralContactRecess([0,0,NaN,0],[0,0,100,0],rotation(0,0,0)),/Invalid/);
 assert.throws(()=>oralContactRecess([0,0,120,0],[0,0,100,0],()=>[0,NaN]),/Invalid/);
});
