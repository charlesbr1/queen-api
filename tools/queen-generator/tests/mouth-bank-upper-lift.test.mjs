import test from 'node:test';
import assert from 'node:assert/strict';
import {upperLipLiftIOD,upperLipLiftDelta,upperLipLiftPhotoY} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-upper-lift.mjs';
const profile={kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:[-1,0,1],valuesIOD:[[0,0,0],[0,0,.045],[0,0,.008]]};
test('crown evidence preserves exact rest and narrow phoneme, with no overshoot between measured cells',()=>{
 for(let w=-1;w<=1;w+=.025)assert.equal(upperLipLiftIOD(profile,0,w),0);
 for(let o=0;o<=1;o+=.01){assert.equal(upperLipLiftIOD(profile,o,-1),0);for(let w=-1;w<=1;w+=.025){const y=upperLipLiftIOD(profile,o,w);assert.ok(y>=0&&y<=.045);}}
 assert.equal(upperLipLiftIOD(profile,.5,0),0);assert.equal(upperLipLiftIOD(profile,1,0),.045);
 assert.throws(()=>upperLipLiftIOD(profile,NaN,0));
});
test('anatomical bound preserves a nose bridge and fixes the commissures',()=>{
 const live=[-.03,.3],outer=[-.12,.4],nose=-.35;
 assert.equal(upperLipLiftDelta(1,-.5,live,outer,nose),0);assert.equal(upperLipLiftDelta(1,.5,live,outer,nose),0);
 assert.ok(Math.abs(upperLipLiftDelta(1,0,live,outer,nose)-.065)<1e-12);
 assert.equal(upperLipLiftDelta(1,0,live,outer,-.18),0);
});
test('upper skin inverse is C1 and orientation preserving, with rigid enamel coordinates untouched',()=>{
 for(const requested of [.001,.05,1]){
  const live=[-.03,.3],outer=[-.12,.4],nose=-.35,delta=upperLipLiftDelta(requested,0,live,outer,nose);
  const f=y=>upperLipLiftPhotoY(y,live,outer,delta,nose),h=1e-6;
  for(const y of [nose+.10,outer[0]-delta,live[0]-delta,(live[0]+live[1])*.5]){
   assert.ok(Math.abs((f(y)-f(y-h))/h-(f(y+h)-f(y))/h)<.001,'continuous derivative');
  }
  for(let y=nose-.1;y<.7;y+=.001)assert.ok((f(y+h)-f(y))/h>.49,'positive inverse derivative');
  assert.ok(Math.abs(f(outer[0]-delta)-outer[0])<1e-12);assert.ok(Math.abs(f(live[0]-delta)-live[0])<1e-12);
  assert.equal(f(.3),.3);assert.equal(f(nose),nose);
 }
});
