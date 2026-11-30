import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveOralRefinements,oralRefinementVector,lowerDentalReveal} from '../../../packages/queen-client/src/head/stable-appearance/oral-refinements.mjs';

test('Oral refinements preserve independent opt-outs and never enable unsupported charts',()=>{
 const input=Object.freeze({cavity:false,lowerTeeth:false});
 assert.deepEqual(resolveOralRefinements(input),{cavity:false,tongue:true,lowerTeeth:false,corners:true});
 assert.deepEqual(oralRefinementVector(resolveOralRefinements(input,false)),[0,0,0,0]);
 assert.deepEqual(oralRefinementVector(resolveOralRefinements()),[1,1,1,1]);
 for(const key of ['cavity','tongue','lowerTeeth','corners']){
  const allOff={cavity:false,tongue:false,lowerTeeth:false,corners:false};allOff[key]=true;
  assert.equal(oralRefinementVector(resolveOralRefinements(allOff)).reduce((a,b)=>a+b),1);
 }
});
test('Malformed oral options fail before renderer allocation, even for unsupported charts',()=>{
 for(const invalid of[null,false,[],1,'all',{tongue:1},{cavity:null},{other:true}]){
  assert.throws(()=>resolveOralRefinements(invalid),TypeError);
  assert.throws(()=>resolveOralRefinements(invalid,false),TypeError);
 }
});
test('The lower dental row stays fixed at closure and reveals at most one percent of mouth width',()=>{
 let last=0,maxStep=0;
 for(let i=-160;i<=1100;i++){
  const opening=i/1000,shift=lowerDentalReveal(opening,true);
  assert.ok(shift>=last&&shift<=.010);if(opening<=.25)assert.equal(shift,0);
  maxStep=Math.max(maxStep,shift-last);last=shift;
  assert.equal(lowerDentalReveal(opening,false),0);
 }
 assert.ok(maxStep<.000026);assert.equal(last,.010);
 // Both reveal endpoints have zero slope, avoiding a closure or exposure pop.
 assert.ok(lowerDentalReveal(.250001,true)<1e-12);
 assert.ok(.010-lowerDentalReveal(.849999,true)<1e-12);
 for(const value of[NaN,Infinity,-Infinity])assert.throws(()=>lowerDentalReveal(value,true),TypeError);
});
