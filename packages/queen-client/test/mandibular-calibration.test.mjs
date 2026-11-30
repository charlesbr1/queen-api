import test from 'node:test';
import assert from 'node:assert/strict';
import {mandibularAttachmentY,calibratedMandibularAttachmentY} from '../src/head/stable-appearance/mouth-bank-mandible.mjs';

// Retained shallow native aperture: generic opening=1 corresponds to only
// ~0.38 in the historical surface basis. Teeth must share that lip domain.
const plane={lowerY:.100949740576749,openingAttachmentY:[.041149740576749,.064549740576749,.100949740576749]};
const native={kind:'observed-oral-calibration-v1',increasesIOD:[[0,.0240799259,.0432724860],[0,.0663403179,.1153976362],[0,.0789598081,.1014998503]]};

test('Shallow native opening no longer cancels lower-incisor descent',()=>{
 const old=mandibularAttachmentY(plane,1),actual=calibratedMandibularAttachmentY(plane,1,0,native);
 assert.ok(old-actual>.04&&old-actual<.05);
 assert.equal(calibratedMandibularAttachmentY(plane,0,0,native),plane.openingAttachmentY[0]);
 for(const width of [-1,-.5,0,.5,1]){
  let last=plane.openingAttachmentY[0];
  for(let i=1;i<=200;i++){
   const value=calibratedMandibularAttachmentY(plane,i/200,width,native);
   assert.ok(value>=last-1e-12&&value<=plane.lowerY);last=value;
  }
 }
});

test('Legacy, endpoint-normalized narrow banks and closed lips retain their attachment',()=>{
 for(const calibration of [undefined,{...native,kind:'observed-narrow-oral-calibration-v2'}])for(const width of [-1,0,1])for(const opening of [-.16,0,.02,.25,.5,.75,1]){
  assert.equal(calibratedMandibularAttachmentY(plane,opening,width,calibration),mandibularAttachmentY(plane,opening));
 }
 for(const opening of [-.16,-.08,0])assert.equal(calibratedMandibularAttachmentY(plane,opening,0,native),mandibularAttachmentY(plane,opening));
 assert.equal(calibratedMandibularAttachmentY(undefined,1,0,native),0);
});

import {sharedMandibularDatum,constrainMandibularExposure} from '../src/head/stable-appearance/mouth-bank-mandible.mjs';
test('Common mandibular datum stays bounded and joins closure with continuous velocity',()=>{
 for(const raw of [-10,-.2,0,.2,10])for(const jaw of [0,.00001,.11999,.12,.12001,.5,1]){
  const value=sharedMandibularDatum({lowerY:raw+.1,attachmentY:.02,restLowerY:.1,restAttachmentY:.02,jaw});
  assert.ok(Number.isFinite(value.delta)&&Math.abs(value.delta)<.120000001);
  if(jaw===0)assert.equal(value.delta,0);
  assert.equal(value.shiftY,value.restShiftY+value.delta);
 }
 for(const raw of [-.1,.1]){
  const f=jaw=>sharedMandibularDatum({lowerY:raw+.1,attachmentY:0,restLowerY:.1,restAttachmentY:0,jaw}).delta;
  for(const center of [0,.12]){const h=1e-6;assert.ok(Math.abs((f(center)-f(Math.max(0,center-h)))/h-(f(center+h)-f(center))/h)<.0001);}
 }
});
test('Common jaw cannot uncover lower crowns beyond the accepted lip envelope',()=>{
 for(const prior of [-.1,0,.1])for(const proposed of [-.15,0,.15])for(const jaw of [0,.00001,.11999,.12,.5,1]){
  const value=constrainMandibularExposure(prior,proposed,jaw);
  assert.ok(value>=prior-1e-14&&value<=Math.max(prior,proposed)+.00150001);
  if(jaw===0)assert.equal(value,prior);
 }
 for(const proposed of [-.1,.1])for(const center of [0,.12]){
  const f=jaw=>constrainMandibularExposure(0,proposed,jaw),h=1e-6;
  assert.ok(Math.abs((f(center)-f(Math.max(0,center-h)))/h-(f(center+h)-f(center))/h)<.0002);
 }
});
