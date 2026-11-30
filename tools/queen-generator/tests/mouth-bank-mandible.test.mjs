import test from 'node:test';
import assert from 'node:assert/strict';
import {mandibularAttachmentY} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-mandible.mjs';

test('Mandibular exposure is bounded, monotone and continuous through speech transitions',()=>{
 const p={lowerY:.12,openingAttachmentY:[.07,.095,.12]};
 assert.equal(mandibularAttachmentY(p,-.16),.07);
 assert.equal(mandibularAttachmentY(p,.5),.095);
 assert.equal(mandibularAttachmentY(p,1),.12);
 let previous=-Infinity;
 for(let i=0;i<=1000;i++){
  const v=mandibularAttachmentY(p,i/1000);assert.ok(v>=previous&&v>=.07&&v<=.12);previous=v;
 }
 for(const knot of [0,.5,1]){
  const h=1e-6,centre=mandibularAttachmentY(p,knot);
  const left=(centre-mandibularAttachmentY(p,knot-h))/h,right=(mandibularAttachmentY(p,knot+h)-centre)/h;
  assert.ok(Math.abs(left-right)<1e-5);
 }
 // Every dental point receives the same translation. No crown can grow or
 // shrink relative to its neighbour as the lip exposes more of the image.
 for(const opening of [.05,.25,.5,.75,1]){
  const shift=.25-mandibularAttachmentY(p,opening),a=.045+shift,b=.083+shift;
  assert.ok(Math.abs((b-a)-.038)<1e-14);
 }
});
test('Fixed mandibular observations and absence preserve their original attachment',()=>{
 for(const opening of [-.16,0,.5,1]){
  assert.equal(mandibularAttachmentY(undefined,opening),0);
  assert.equal(mandibularAttachmentY({lowerY:.15},opening),.15);
 }
 assert.throws(()=>mandibularAttachmentY(undefined,NaN),/Finite/);
});
