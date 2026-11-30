import test from 'node:test';
import assert from 'node:assert/strict';
import {upperDentalShifts} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-dental-registration.mjs';

test('Every angular mixture shares one incisal edge, including three-way blends',()=>{
 const registration={sourceY:[.093,.077,.031,.07,.13],targetY:[.095,.073,-.014,.043,.172]};
 for(let i=0;i<=20;i++)for(let j=0;j<=20-i;j++){
  const nodes=[{layer:5,weight:i/20},{layer:23,weight:j/20},{layer:41,weight:1-(i+j)/20}];
  const shifts=upperDentalShifts(registration,nodes),target=nodes.reduce((s,n)=>s+n.weight*registration.targetY[Math.floor(n.layer/9)],0);
  nodes.forEach((n,k)=>assert.ok(Math.abs(registration.sourceY[Math.floor(n.layer/9)]-shifts[k]-target)<1e-8));
  assert.deepEqual(Array.from(shifts.slice(3)),[0,0,0]);
 }
});
test('Missing dental registration clears all previous shifts for legacy archives',()=>{
 const out=new Float32Array(6).fill(.05);
 assert.equal(upperDentalShifts(undefined,[{layer:5,weight:1}],out),out);
 assert.deepEqual(Array.from(out),[0,0,0,0,0,0]);
});
