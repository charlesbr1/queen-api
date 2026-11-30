import test from 'node:test';
import assert from 'node:assert/strict';
import {proposeJawBoundaryDepth,retainedJawTriangleFraction} from '../lib/portrait-build/jaw-relief.mjs';
function fixture(){
 const landmarks=Array.from({length:478},()=>[.5,.5,0]);landmarks[61]=[.4,.6,0];landmarks[291]=[.6,.6,0];
 for(const [ids,x] of [[[234,93,132,58,172,136],.25],[[454,323,361,288,397,365],.75]])ids.forEach((id,i)=>landmarks[id]=[x,.35+.06*i,0]);
 const reference=new Float64Array(41*41*2),depth=new Float64Array(41*41);for(let y=0;y<41;y++)for(let x=0;x<41;x++){const i=y*41+x;reference[2*i]=x/40;reference[2*i+1]=y/40;depth[i]=.03*x/40+.04*y/40;}
 return {reference,depth,landmarks};
}
test('Jaw preparation preserves affine slopes, the mouth and all exterior support',()=>{
 const f=fixture(),p=proposeJawBoundaryDepth(f.reference,f.landmarks,f.depth);assert.ok(p.delta.every(x=>Math.abs(x)<1e-14));
 const spike=22*41+10;f.depth[spike]+=.04;const q=proposeJawBoundaryDepth(f.reference,f.landmarks,f.depth);assert.ok(q.delta[spike]<0);assert.ok(q.delta.every(x=>Math.abs(x)<=q.cap));assert.equal(q.delta[24*41+20],0);assert.equal(q.delta[0],0);assert.equal(q.passes.length,4);
});
test('Jaw preparation is independent of vertex ordering and mirrors both cheeks',()=>{
 const f=fixture();f.depth[22*41+10]+=.04;f.depth[22*41+30]+=.04;
 const a=proposeJawBoundaryDepth(f.reference,f.landmarks,f.depth);assert.ok(Math.abs(a.delta[22*41+10]-a.delta[22*41+30])<1e-14);
 const xy=Float64Array.from(f.reference,(_,i)=>f.reference[2*(f.depth.length-1-Math.floor(i/2))+i%2]),z=f.depth.slice().reverse(),b=proposeJawBoundaryDepth(xy,f.landmarks,z);
 assert.ok(a.delta.every((v,i)=>Math.abs(v-b.delta[b.delta.length-1-i])<1e-14));
});

test('Pinned anatomical depths cannot move even when a local residual is large',()=>{
 const f=fixture(),id=22*41+10;f.depth[id]+=.04;const fixed=new Uint8Array(f.depth.length);fixed[id]=1;const p=proposeJawBoundaryDepth(f.reference,f.landmarks,f.depth,fixed);assert.equal(p.delta[id],0);assert.ok(p.delta.some(v=>v!==0));
});

test('A folded local proposal can retain a nonzero correction without reversing its triangle',()=>{
 const signed=p=>(p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[1][1]-p[0][1])*(p[2][0]-p[0][0]);
 for(const height of [.00001,.02,.5])for(const movement of [height,2*height,20*height]){
  const before=[[0,0],[.4,0],[.2,height]],proposed=[[0,0],[.4,0],[.2,height-movement]],a=signed(before),b=signed(proposed),fraction=retainedJawTriangleFraction(a,b);
  const retained=[[0,0],[.4,0],[.2,height-movement*fraction]];
  assert.ok(fraction>0&&fraction<1);assert.ok(signed(retained)>0);assert.ok(retained[2][1]<before[2][1]);
  assert.deepEqual(retained.slice(0,2),before.slice(0,2),'unchanged triangle anchors stay fixed');
 }
});

test('Invalid or already-safe triangle comparisons do not create a local bound',()=>{
 for(const pair of [[0,-1],[-1,-2],[1,.1],[NaN,-1],[1,-Infinity]])assert.throws(()=>retainedJawTriangleFraction(...pair),/positive baseline/);
});
