import test from 'node:test';
import assert from 'node:assert/strict';
import {compileMobileLabialMaterialTransport} from '../src/head/stable-appearance/mobile-labial-material-transport.mjs';
const anchors=[{index:0,nodes:[{opening:0},{opening:.25},{opening:1}]},{index:2,nodes:[{opening:0},{opening:.5},{opening:1}]}];
const closed=Float32Array.of(-.5,0,-.4,0,-.1,0,.3,0,.5,0,.3,0,-.1,0,-.4,0);
const live=Float32Array.of(-.6,.01,-.3,-.1,0,-.12,.3,-.1,.6,.01,.3,.1,0,.12,-.3,.1);
const contact=(phases,weights=[1,0,0])=>({ribbon:{},closedContour:closed,sourcePhases:phases,opticalWeights:weights});
test('closed and acquired material are exact identity, including mixed acquired views',()=>{
 const transport=compileMobileLabialMaterialTransport(anchors);
 assert.equal(transport(live,null),live);
 assert.equal(transport(live,{contact:true}),live);
 assert.equal(transport(live,contact([.25,0,1])),live);
 assert.equal(transport(live,contact([.25,0,.5],[.3,0,.7])),live);
});
test('arbitrarily small aperture converges to closed horizontal landmarks; no physical anatomy moves',()=>{
 const transport=compileMobileLabialMaterialTransport(anchors),original=live.slice();
 const atZero=transport(live,contact([0,0,0])),near=transport(live,contact([1e-7,0,0]));
 assert.deepEqual(near,atZero);
 for(let k=0;k<8;k++)assert.equal(near[k*2+1],live[k*2+1]);
 for(const k of [0,4])assert.equal(near[k*2],live[k*2]);
 for(const k of [1,2,3,5,6,7])assert.ok(Math.abs(atZero[k*2]-(-.6+1.2*(closed[k*2]+.5)))<1e-7);
 assert.deepEqual(live,original);assert.equal(contact([0]).closedContour,closed);
});
test('release follows each acquired grid with continuous first derivatives and ordered float32 landmarks',()=>{
 const transport=compileMobileLabialMaterialTransport(anchors);
 const atZero=transport(live,contact([0,0,0])),atHalf=transport(live,contact([.125,0,.25],[.4,0,.6]));
 for(const k of [1,2,3,5,6,7])assert.ok(Math.abs(atHalf[k*2]-(atZero[k*2]+live[k*2])/2)<1e-7);
 for(let j=0;j<=1000;j++){
  const t=j/1000,p=transport(live,contact([t,0,t],[.4,0,.6]));
  for(let k=1;k<5;k++)assert.ok(p[2*k]>p[2*k-2]);
  for(let k=5;k<8;k++)assert.ok(p[2*k]<p[2*k-2]);
 }
 const e=1e-4,start=transport(live,contact([e,0,0])),end=transport(live,contact([.25-e,0,0]));
 assert.ok(Math.abs(start[2]-atZero[2])/e<.01);
 assert.ok(Math.abs(end[2]-live[2])/e<.01);
});
test('reject invalid observations, unavailable views and nonfinite transport rather than widening controls',()=>{
 assert.throws(()=>compileMobileLabialMaterialTransport([{index:0,nodes:[{opening:0}]}]));
 assert.throws(()=>compileMobileLabialMaterialTransport([anchors[0],anchors[0]]));
 const transport=compileMobileLabialMaterialTransport(anchors);
 for(const c of [contact([0],[0]),contact([0],[-1]),contact([NaN]),contact([0,0,0],[0,1,0]),contact([2])])assert.throws(()=>transport(live,c));
 const invalid=live.slice();invalid[3]=NaN;assert.throws(()=>transport(invalid,contact([0])));
});
