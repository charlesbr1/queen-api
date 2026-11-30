import test from 'node:test';
import assert from 'node:assert/strict';
import {oralSoftGeometry,oralTonguePlacement} from '../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';
test('Procedural soft geometry excludes closure, stays bounded, and meets both gate endpoints with zero velocity',()=>{
 for(const opening of[-.16,0,.1,.18])assert.deepEqual(oralSoftGeometry(opening),[.11,.21,.065,0]);
 let last=[0,0,0,0];
 for(let i=0;i<=1000;i++){
  const q=oralSoftGeometry(i/1000);q.forEach((v,k)=>{assert.ok(Number.isFinite(v)&&v>=last[k]&&v<=[.11,.21,.065,1][k]);});last=q;
 }
 const epsilon=1e-6;
 assert.ok(oralSoftGeometry(.18+epsilon)[3]/epsilon<.001);
 assert.ok((1-oralSoftGeometry(.70-epsilon)[3])/epsilon<.001);
 assert.deepEqual(oralSoftGeometry(1),oralSoftGeometry(.70));
 for(const x of[NaN,Infinity,-Infinity])assert.throws(()=>oralSoftGeometry(x),TypeError);
});
test('Soft geometry is independent of native source band and cannot mutate oral material registration',()=>{
 const bank={version:2,anchors:[{oralPartition:{cavityBand:[.11,.20]}}]},snapshot=structuredClone(bank);
 for(const [opening,width]of[[.7,-1],[1,1],[0,0],[.4,.5],[.7,-1]]){
  const p=oralTonguePlacement(bank,opening,width);assert.deepEqual(p.geometry,oralSoftGeometry(opening));assert.deepEqual(p.band,[.11,.20]);assert.equal(p.layer,4);
 }
 assert.deepEqual(bank,snapshot);
});
