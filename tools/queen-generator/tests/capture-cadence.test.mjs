import test from 'node:test';import assert from 'node:assert/strict';import {captureCadence} from '../lib/portrait-review/capture-cadence.mjs';
test('a high refresh display cannot submit more video renders than the encoded cadence',()=>{
 for(const hz of [60,90,120,144]){const c=captureCadence(),times=[];for(let i=0;i<=hz;i++){const now=i*1000/hz;if(c.take(now))times.push(now);}assert.ok(times.length>=30&&times.length<=31);for(let i=1;i<times.length;i++)assert.ok(times[i]>times[i-1]);}
});
test('a late animation callback produces one current frame, without catch-up bursts or fabricated timestamps',()=>{
 const c=captureCadence();assert.equal(c.take(0),true);assert.equal(c.take(10),false);assert.equal(c.take(650),true);assert.equal(c.take(651),false);assert.equal(c.take(684),true);assert.throws(()=>c.take(NaN),/Finite/);for(const fps of [0,-1,61,Infinity])assert.throws(()=>captureCadence(fps),/Bounded/);
});
test('60Hz callbacks survive timestamp rounding and bounded jitter without duplicate catch-up frames',()=>{
 for(const offset of [0,1000,1e7])for(const hz of [30,60]){
  const c=captureCadence(hz);let accepted=0;
  for(let i=0;i<180;i++){const t=Math.round((offset+i*1000/hz+(i%2?.15:-.15))*10)/10;assert.equal(c.take(t),true);accepted++;assert.equal(c.take(t),false);}
  assert.equal(accepted,180);
 }
});
