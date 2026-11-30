import test from 'node:test';import assert from 'node:assert/strict';
import {localC1Sample,prepareLocalC1Sampler} from '../src/head/stable-appearance/local-c1.mjs';
import {observedAperture,preparePhotographicAperture} from '../src/head/stable-appearance/observed-oral-calibration.mjs';

test('prepared C1 responses retain exact values at joins, endpoints, plateaus and tiny openings',()=>{
 for(const ys of [[0,.12,.3],[0,0,.3],[0,.2,.2],[0,.2,.1]])for(const closed of [false,true]){
  const xs=[0,.5,1],sample=prepareLocalC1Sampler(xs,ys,.04,closed);
  for(const x of [-.16,0,Number.MIN_VALUE,1e-20,.04-Number.EPSILON,.04,.46,.5,.54,.96,1,...Array.from({length:1001},(_,i)=>i/1000)])assert.equal(sample(x),localC1Sample(xs,ys,x,.04,closed));
  const expected=sample(.23);xs[1]=.4;const old=ys[1];ys[1]=.01;assert.equal(sample(.23),expected);ys[1]=old;
 }
});

test('prepared photographic aperture preserves the complete calibrated grid and rejects invalid requests',()=>{
 const increasesIOD=[[0,.025,.1],[0,.12,.3],[0,.15,.34]],data={increasesIOD};
 for(const width of [-1,-.99,-.92,-.6,-.08,0,.08,.5,.92,1]){
  const sample=preparePhotographicAperture(increasesIOD,width);
  for(const opening of [-.16,0,1e-25,.04,.46,.5,.54,.96,1,...Array.from({length:501},(_,i)=>i/500)])assert.equal(sample(opening),observedAperture(data,opening,width));
  assert.throws(()=>sample(NaN));assert.throws(()=>sample(1.01));
 }
 assert.throws(()=>preparePhotographicAperture(increasesIOD,NaN));
 const sample=preparePhotographicAperture(increasesIOD,.25),expected=sample(.3);increasesIOD[1][1]=.01;assert.equal(sample(.3),expected);
});
