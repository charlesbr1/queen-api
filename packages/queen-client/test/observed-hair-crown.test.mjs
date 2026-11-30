import test from 'node:test';
import assert from 'node:assert/strict';
import {applyObservedHairCrown,compileObservedHairCrown,validateObservedHairCrown} from '../src/head/stable-appearance/observed-hair-crown.mjs';
const sources=Array.from({length:5},(_,i)=>({rgbSha256:String(i).repeat(64)}));
const crown={kind:'observed-bilateral-hair-crown-v1',centre:[.5,.5],evidenceSha256:'a'.repeat(64),views:[1,3].map((i,k)=>({index:i,angle:16,sourceRgbSha256:sources[i].rgbSha256,rows:Array.from({length:5},(_,j)=>[(k===0?-100:-160)+20*j,.24,.37,[0,.018,.025,.016,0][j]])}))};
const point=(angle,r)=>[.5+r*Math.cos(angle*Math.PI/180),.5+r*Math.sin(angle*Math.PI/180)];
const reference=Float32Array.from([...point(-60,.37),...point(-120,.37),...point(-60,.20),...point(-120,.20)]);

test('binds the bilateral crown to two exact photographic views and rejects unsafe extents',()=>{
 assert.equal(validateObservedHairCrown(crown,sources),true);
 for(const edit of [d=>d.views[0].sourceRgbSha256='f'.repeat(64),d=>d.views[1].rows[2][3]=.2,d=>d.views[0].rows[0][3]=.01,d=>d.views.reverse()]){
  const d=structuredClone(crown);edit(d);assert.equal(validateObservedHairCrown(d,sources),false);
 }
});

test('moves the measured side on both shells, keeps skin and frontal coordinates exact',()=>{
 const profile=compileObservedHairCrown(crown,reference);
 for(const yaw of [-16,0,16]){
  const front=reference.slice(),rear=reference.slice();
  applyObservedHairCrown(profile,front,rear,yaw,0,0);
  assert.deepEqual(front,rear);
  assert.deepEqual(front.slice(4),reference.slice(4));
  if(yaw===0)assert.deepEqual(front,reference);
  else {
   const i=yaw<0?0:2,j=2-i;
   assert.ok(front[i+1]<reference[i+1]);
   assert.equal(front[j],reference[j]);
   const single=reference.slice();applyObservedHairCrown(profile,single,single,yaw,0,0);
   assert.deepEqual(single,front);
  }
 }
});
