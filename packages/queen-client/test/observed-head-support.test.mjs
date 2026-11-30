import test from 'node:test';
import assert from 'node:assert/strict';
import {compileObservedHeadSupports} from '../src/head/stable-appearance/observed-head-support.mjs';

const quadrant=(yawSign,pitchSign,yawFull,pitchFull)=>({kind:'quadrant-c1-saturated-product-v1',yawSign,pitchSign,yawFull,pitchFull});
const axis=(yawSign,yawFull,pitchNegativeFull,pitchPositiveFull)=>({kind:'yaw-axis-c1-bridge-v1',yawSign,yawFull,pitchNegativeFull,pitchPositiveFull});
const quadrants=()=>[quadrant(-1,-1,.75,.6),quadrant(-1,1,1,.9),quadrant(1,-1,.65,.7),quadrant(1,1,.97,.6)];
const stencil=()=>[...quadrants(),axis(-1,.71875,.6,.9),axis(1,.8,.7,.6)];
const ramp=x=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t);};

test('yaw-axis observations fill both joins while the acquired quadrants and neutral stay exact',()=>{
  const input=stencil(),s=compileObservedHeadSupports(input);
  assert.deepEqual([...s.evaluate(0,0)],Array(6).fill(0));
  assert.deepEqual([...s.evaluate(-.71875,0)],[0,0,0,0,1,0]);
  assert.deepEqual([...s.evaluate(.8,0)],[0,0,0,0,0,1]);
  for(let i=0;i<4;i++){
    const q=input[i],weights=s.evaluate(q.yawSign*q.yawFull,q.pitchSign*q.pitchFull);
    assert.deepEqual([...weights],input.map((_,j)=>i===j?1:0));
  }
  assert.ok(s.evaluate(-.85,-.3)[4]>0);assert.ok(s.evaluate(-.85,.3)[4]>0);
});

test('every old quadrant weight is bit exact and the full stencil is a nonnegative subpartition',()=>{
  const input=stencil(),s=compileObservedHeadSupports(input);
  for(let y=-100;y<=100;y++)for(let p=-100;p<=100;p++){
    const yaw=y/100,pitch=p/100,w=s.evaluate(yaw,pitch);
    for(let i=0;i<4;i++){const q=input[i];assert.equal(w[i],ramp(yaw*q.yawSign/q.yawFull)*ramp(pitch*q.pitchSign/q.pitchFull));}
    assert.ok(w.every(x=>x>=0&&x<=1));assert.ok(w.reduce((a,b)=>a+b,0)<=1+Number.EPSILON);
    if(yaw===0)assert.deepEqual([...w],Array(6).fill(0));
    if(yaw<0)assert.equal(w[5],0);if(yaw>0)assert.equal(w[4],0);
  }
});

test('both one-sided derivatives agree at pitch zero, both acquired bounds and the yaw axis',()=>{
  const s=compileObservedHeadSupports(stencil()),h=1e-5;
  const weight=(yaw,pitch,i)=>s.evaluate(yaw,pitch)[i];
  for(const[yaw,pitch]of[[-.85,-.6],[-.85,0],[-.85,.9],[.9,-.7],[.9,0],[.9,.6]])for(let i=0;i<6;i++){
    const left=(weight(yaw,pitch,i)-weight(yaw,pitch-h,i))/h,right=(weight(yaw,pitch+h,i)-weight(yaw,pitch,i))/h;
    assert.ok(Math.abs(left)<1e-3);assert.ok(Math.abs(right)<1e-3);
  }
  for(const pitch of[-.5,0,.5])for(let i=0;i<6;i++){
    assert.ok(Math.abs((weight(h,pitch,i)-weight(0,pitch,i))/h)<1e-3);
    assert.ok(Math.abs((weight(0,pitch,i)-weight(-h,pitch,i))/h)<1e-3);
  }
  for(const[yaw,index]of[[-.71875,4],[.8,5]]){
    assert.ok(Math.abs((weight(yaw,0,index)-weight(yaw-h,0,index))/h)<1e-3);
    assert.ok(Math.abs((weight(yaw+h,0,index)-weight(yaw,0,index))/h)<1e-3);
  }
});

test('an axis cannot invent missing neighbours, borrow different pitch bounds or duplicate a stencil site',()=>{
  for(const input of[
    [axis(-1,.7,.6,.9)], [quadrants()[0],axis(-1,.7,.6,.9)],
    [...quadrants(),axis(-1,.7,.61,.9)], [...quadrants(),axis(-1,.7,.6,.91)],
    [...quadrants(),axis(-1,.7,.6,.9),axis(-1,.8,.6,.9)],
    [...quadrants(),quadrants()[0]], [...stencil(),axis(1,.8,.7,.6)]
  ])assert.throws(()=>compileObservedHeadSupports(input));
});

test('the support envelope rejects nonfinite, foreign, accessor and sparse inputs before evaluation',()=>{
  for(const mutate of[s=>s.extra=1,s=>s.pitchNegativeFull=0,s=>s.pitchPositiveFull=1.01,s=>s.yawFull=NaN,s=>s.yawSign=0,s=>s.kind='inferred-axis']){
    const input=stencil();mutate(input[4]);assert.throws(()=>compileObservedHeadSupports(input));
  }
  const input=stencil();Object.defineProperty(input[4],'yawFull',{get(){assert.fail('support getter invoked');}});assert.throws(()=>compileObservedHeadSupports(input));
  const sparse=stencil();delete sparse[4];assert.throws(()=>compileObservedHeadSupports(sparse));
  const accessor=stencil();Object.defineProperty(accessor,'4',{get(){assert.fail('array getter invoked');}});assert.throws(()=>compileObservedHeadSupports(accessor));
});

test('compiled support data is detached and rejects invalid controls without changing its weights',()=>{
  const input=stencil(),s=compileObservedHeadSupports(input);input[4].yawFull=.1;input[0].pitchFull=.1;
  assert.equal(s.evaluate(-.359375,0)[4],.5);const before=s.weights.slice();
  for(const args of[[NaN,0],[0,Infinity],[1.001,0],[0,-1.001]]){assert.throws(()=>s.evaluate(...args));assert.deepEqual(s.weights,before);}
});

const measured=(yawSign,yawFull,pitchNegativeFull,pitchPositiveFull,pitchCenter)=>({kind:'yaw-bridge-c1-site-v1',yawSign,yawFull,pitchNegativeFull,pitchPositiveFull,pitchCenter});

test('a measured pitch site owns its exact observation while both acquired neighbours stay exact',()=>{
 const input=[...quadrants(),axis(-1,.71875,.6,.9),measured(1,1,.7,.6,-.25)],s=compileObservedHeadSupports(input);
 assert.deepEqual([...s.evaluate(1,-.25)],[0,0,0,0,0,1]);
 for(const index of[2,3]){const q=input[index];assert.deepEqual([...s.evaluate(q.yawSign*q.yawFull,q.pitchSign*q.pitchFull)],input.map((_,i)=>i===index?1:0));}
 assert.ok(s.evaluate(1,0)[5]<1);assert.ok(s.evaluate(1,0)[3]>0);
 assert.deepEqual([...s.evaluate(0,0)],Array(6).fill(0));
});

test('measured-site interpolation remains a subpartition and leaves the opposite sign bit exact',()=>{
 const original=compileObservedHeadSupports(stencil()),s=compileObservedHeadSupports([...quadrants(),axis(-1,.71875,.6,.9),measured(1,1,.7,.6,-.25)]);
 for(let y=-100;y<=100;y++)for(let p=-100;p<=100;p++){
  const yaw=y/100,pitch=p/100,w=[...s.evaluate(yaw,pitch)];assert.ok(w.every(v=>v>=0&&v<=1));assert.ok(w.reduce((a,b)=>a+b,0)<=1+Number.EPSILON);
  if(yaw<=0)assert.deepEqual(w,[...original.evaluate(yaw,pitch)]);
 }
});

test('the actual pitch site and each neighbour join have matching zero one-sided slopes',()=>{
 const s=compileObservedHeadSupports([...quadrants(),measured(1,1,.7,.6,-.25)]),h=1e-6;
 for(const pitch of[-.7,-.25,.6])for(let i=0;i<5;i++){
  const centre=s.evaluate(1,pitch)[i],left=(centre-s.evaluate(1,pitch-h)[i])/h,right=(s.evaluate(1,pitch+h)[i]-centre)/h;
  assert.ok(Math.abs(left)<1e-4);assert.ok(Math.abs(right)<1e-4);
 }
});

test('a zero-centred measured site is numerically identical to the legacy bridge',()=>{
 const legacy=compileObservedHeadSupports(stencil()),s=compileObservedHeadSupports([...quadrants(),axis(-1,.71875,.6,.9),measured(1,.8,.7,.6,0)]);
 for(let y=-20;y<=20;y++)for(let p=-20;p<=20;p++)assert.deepEqual([...s.evaluate(y/20,p/20)],[...legacy.evaluate(y/20,p/20)]);
});

test('measured sites reject detached bounds and preserve compiled data ownership',()=>{
 for(const center of[-.7,.6,NaN,Infinity])assert.throws(()=>compileObservedHeadSupports([...quadrants(),measured(1,1,.7,.6,center)]));
 assert.throws(()=>compileObservedHeadSupports([...quadrants(),measured(1,1,.71,.6,-.25)]));
 const input=[...quadrants(),measured(1,1,.7,.6,-.25)],s=compileObservedHeadSupports(input);input[4].pitchCenter=.4;input[2].pitchFull=.2;
 assert.deepEqual([...s.evaluate(1,-.25)],[0,0,0,0,1]);
});

test('residual measured sites retain every previous support exactly and add a C1 local observation',()=>{
 const prior=[...quadrants(),axis(-1,.71875,.6,.9)],site={...measured(1,1,.7,.6,-.25),kind:'yaw-residual-c1-site-v1'};
 const old=compileObservedHeadSupports(prior),now=compileObservedHeadSupports([...prior,site]);
 for(let y=-50;y<=50;y++)for(let p=-50;p<=50;p++){
  const w=[...now.evaluate(y/50,p/50)];assert.deepEqual(w.slice(0,5),[...old.evaluate(y/50,p/50)]);
  assert.ok(w[5]>=0&&w[5]<=1);if(y<=0||p/50<=-.7||p/50>=.6)assert.equal(w[5],0);
 }
 assert.equal(now.evaluate(1,-.25)[5],1);
 const h=1e-6;for(const pitch of[-.7,-.25,.6]){
  const centre=now.evaluate(1,pitch)[5];assert.ok(Math.abs((centre-now.evaluate(1,pitch-h)[5])/h)<1e-4);assert.ok(Math.abs((now.evaluate(1,pitch+h)[5]-centre)/h)<1e-4);
 }
});

test('standalone measured geometry has finite C1 support without weakening bridge contracts',()=>{
 const site={...measured(1,1,.7,.6,-.25),kind:'yaw-local-c1-site-v1'};
 const input=[site],s=compileObservedHeadSupports(input);
 input[0].pitchCenter=.4;
 assert.equal(s.evaluate(1,-.25)[0],1);
 for(let y=-50;y<=50;y++)for(let p=-50;p<=50;p++){
  const w=s.evaluate(y/50,p/50)[0];assert.ok(w>=0&&w<=1);
  if(y<=0||p/50<=-.7||p/50>=.6)assert.equal(w,0);
 }
 const h=1e-6;
 for(const pitch of[-.7,-.25,.6]){
  const w=s.evaluate(1,pitch)[0];
  assert.ok(Math.abs((w-s.evaluate(1,pitch-h)[0])/h)<1e-4);
  assert.ok(Math.abs((s.evaluate(1,pitch+h)[0]-w)/h)<1e-4);
 }
 for(const kind of['yaw-axis-c1-bridge-v1','yaw-bridge-c1-site-v1','yaw-residual-c1-site-v1']){
  const old={...site,kind};if(kind==='yaw-axis-c1-bridge-v1')delete old.pitchCenter;
  assert.throws(()=>compileObservedHeadSupports([old]),/exact two quadrant bounds/);
 }
 for(const pitchCenter of[-.7,.6,NaN])assert.throws(()=>compileObservedHeadSupports([{...site,pitchCenter}]));
 assert.throws(()=>compileObservedHeadSupports([site,{...site}]),/Duplicate/);
});
