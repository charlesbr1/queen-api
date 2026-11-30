import test from 'node:test';import assert from 'node:assert/strict';
import {speechApertureIncrease} from '../../../packages/queen-client/src/head/stable-appearance/speech-aperture.mjs';
test('Measured aperture preserves closures and independently conditions opening on lip width',()=>{
 for(const width of [-1,-.5,0,.5,1])assert.equal(speechApertureIncrease(-.16,width),0);
 assert.ok(Math.abs(speechApertureIncrease(.25,0)-.0490150921642155)<1e-12);
 assert.ok(Math.abs(speechApertureIncrease(.5,0)-.1401200190389263)<1e-12);
 assert.ok(speechApertureIncrease(.25,-1)<speechApertureIncrease(.25,0));
 assert.ok(speechApertureIncrease(.25,1)>speechApertureIncrease(.25,0));
});
test('Aperture stays monotone and bounded between observed openings, with continuous velocity at interior knots',()=>{
 const knots=[-.16,0,.1,.2,.25,.35,.5,.75,1];
 for(const width of [-1,-.5,0,.5,1]){
  let previous=0;
  for(let i=0;i<=1160;i++){const value=speechApertureIncrease(-.16+i/1000,width);assert.ok(value>=previous-1e-12);assert.ok(value<=.253);previous=value;}
  for(const k of knots.slice(1,-1)){const eps=1e-7,m=speechApertureIncrease(k,width),left=(m-speechApertureIncrease(k-eps,width))/eps,right=(speechApertureIncrease(k+eps,width)-m)/eps;assert.ok(Math.abs(left-right)<1e-5);}
 }
 assert.throws(()=>speechApertureIncrease(NaN,0),/Invalid/);assert.throws(()=>speechApertureIncrease(.4,2),/Invalid/);
});
