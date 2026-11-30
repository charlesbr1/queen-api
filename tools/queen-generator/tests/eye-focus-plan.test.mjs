import test from 'node:test';import assert from 'node:assert/strict';
import {eyeFocusPlan} from '../lib/portrait-authoring/eye-focus-plan.mjs';
const view=()=>({imageSize:[768,768],regions:{leftEye:[[250,300],[290,310]],rightEye:[[400,300],[450,310]],leftEyebrow:[[240,270],[300,280]],rightEyebrow:[[395,270],[455,280]],noseCrest:[[350,300],[350,350]]}});
test('eye crop contains bilateral measured context and cannot authorize archive import',()=>{
 const v=view(),p=eyeFocusPlan(v),[x,y,w,h]=p.box;
 assert.equal(w,h);for(const ps of Object.values(v.regions))for(const [a,b] of ps)assert.ok(a>=x&&a<=x+w&&b>=y&&b<=y+h);
 assert.equal(p.maximumNewPhotographs,2);assert.equal(p.sequentialOnly,true);assert.equal(p.automaticImportEnabled,false);
 assert.equal(p.visualAccepted,false);
});
test('eye crop follows measured translation rather than a portrait-specific offset',()=>{
 const a=view(),b=view();for(const ps of Object.values(b.regions))for(const p of ps){p[0]+=12;p[1]+=20;}
 const before=eyeFocusPlan(a).box,after=eyeFocusPlan(b).box;
 assert.deepEqual(after,[before[0]+12,before[1]+20,before[2],before[3]]);
});
test('missing eye or clipped eyebrow is a preparation failure, never a partial reference',()=>{
 const missing=view();delete missing.regions.leftEye;assert.throws(()=>eyeFocusPlan(missing),/bilateral/);
 const clipped=view();clipped.regions.leftEyebrow[0][0]=0;assert.throws(()=>eyeFocusPlan(clipped),/Unclipped/);
 const malformed=view();malformed.regions.noseCrest[0][1]=NaN;assert.throws(()=>eyeFocusPlan(malformed),/bilateral/);
});
