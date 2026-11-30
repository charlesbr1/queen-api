import test from 'node:test';import assert from 'node:assert/strict';
import{validateBuccalBoundary,buccalSourcePoint,buccalLiveCoordinate}from'../src/head/stable-appearance/observed-buccal-support.mjs';
const boundary={upper:[[-1,0],[-.4,-.3],[.2,-.2],[1,.1]],lower:[[-1,0],[-.2,.6],[.5,.4],[1,.1]]};
test('soft-source chart preserves orientation over unequal native curve knots and all positive live gaps',()=>{
 validateBuccalBoundary(boundary);
 for(const gap of [1e-24,1e-5,.05,.4,1])for(let i=1;i<99;i++){
  const u=i/100,x=-.7+u*1.4;const uv=buccalLiveCoordinate({left:-.7,right:.7,mean:0,gap},x,gap*.1);
  const a=buccalSourcePoint(boundary,...uv),b=buccalSourcePoint(boundary,u,.61),c=buccalSourcePoint(boundary,u+.0001,.6);
  assert.ok(b[1]>a[1]);assert.ok(c[0]>a[0]);
 }
});
test('closed and unobserved source domains have no material, without closing a small positive aperture',()=>{
 assert.equal(buccalLiveCoordinate({left:-1,right:1,mean:0,gap:0},0,0),null);
 assert.deepEqual(buccalLiveCoordinate({left:-1,right:1,mean:0,gap:1e-24},0,0),[.5,.5]);
 for(const [u,v]of[[0,.5],[1,.5],[-.1,.5],[.5,-.1],[.5,1.1]])assert.equal(buccalSourcePoint(boundary,u,v),null);
});
test('native crossings, source extrapolation and detached commissures are refused',()=>{
 const bad=structuredClone(boundary);bad.lower[1][1]=-1;assert.throws(()=>validateBuccalBoundary(bad),/crosses/);
 bad.lower[1][1]=.4;bad.lower[0][1]=.01;assert.throws(()=>validateBuccalBoundary(bad),/commissures/);
 assert.throws(()=>buccalLiveCoordinate({left:1,right:-1,mean:0,gap:1},0,0),/Ordered/);
});
