import test from 'node:test';
import assert from 'node:assert/strict';
import {measuredUpperLipLift} from '../lib/portrait-build/calibrate-rig.mjs';
import {upperLipLiftDelta} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-upper-lift.mjs';

test('projected lift exposes the observed median without spending uncertainty as occlusion',()=>{
  for(const scale of [.8,1,1.15]){
    const input={top:.06,incisal:.075,heightPixels:11,sourceMouthWidth:128,scale,length:120,iod:160};
    const fitted=measuredUpperLipLift(input);
    const requested=fitted.liftIOD*input.iod/input.length;
    const applied=upperLipLiftDelta(requested,0,[.06,.30],[-.03,.4],-.5);
    assert.equal(applied,requested);
    const exposed=(input.incisal-(input.top-applied*scale))*input.sourceMouthWidth;
    assert.ok(Math.abs(exposed-11)<1e-12);
  }
});
test('already visible enamel is not moved and unsupported lifts fail closed',()=>{
  const input={top:-.02,incisal:.075,heightPixels:8,sourceMouthWidth:128,scale:1,length:120,iod:160};
  assert.equal(measuredUpperLipLift(input).liftIOD,0);
  assert.throws(()=>measuredUpperLipLift({...input,top:.9}),/Unresolved/);
  assert.throws(()=>measuredUpperLipLift({...input,scale:0}),/Invalid/);
});

test('unchanged V1 interpolation never exposes more than the measured lower crown',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {mandibularAttachmentY}=await import('../../../packages/queen-client/src/head/stable-appearance/mouth-bank-mandible.mjs');
  const {lowerDentalReveal}=await import('../../../packages/queen-client/src/head/stable-appearance/oral-refinements.mjs');
  const dir=new URL('../lib/portrait-build/python/',import.meta.url).pathname;
  const values=JSON.parse(execFileSync('python3',['-B','-c',`import sys,json;sys.path.insert(0,sys.argv[1]);from lower_registration import lower_registration;print(json.dumps([dict(height=h,registration=lower_registration(dict(incisalY=.2,visibleHeight=h))) for h in [.018,.020947940213633248,.03,.065]]))`,dir],{encoding:'utf8'}));
  for(const {height,registration} of values){
    let prior;
    for(let i=0;i<=1000;i++){
      const o=i/1000,t=Math.min(1,o/.6),recession=.025*t*t*(3-2*t);
      const exposed=mandibularAttachmentY(registration,o)-recession+lowerDentalReveal(o,true)*1.25-.2;
      assert.ok(exposed<=height+1e-12,'no extrapolated enamel');
      if(prior!==undefined)assert.ok(Math.abs(exposed-prior)<.001,'continuous tooth attachment');
      prior=exposed;
    }
    assert.ok(Math.abs(prior-height)<1e-12);
  }
});
