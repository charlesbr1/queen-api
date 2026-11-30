import test from 'node:test';import assert from 'node:assert/strict';
import {validateFaceAppearance}from'../../../packages/queen-client/src/head/stable-appearance/schema.mjs';
const hash='a'.repeat(64),manifest={version:5,motionRig:{surfaceDepth:{}},sources:[{rgbSha256:hash}]};
const fixture=()=>({kind:'registered-face-v1',referenceRgbSha256:hash,evidenceSha256:'b'.repeat(64),gain:.65,views:[1,3].map(index=>({index,imageSha256:'c'.repeat(64)}))});
test('Registered face is opt-in and binds two ordered lateral materials to its own reference',()=>{
 assert.equal(validateFaceAppearance(fixture(),manifest),2);
 assert.throws(()=>validateFaceAppearance(fixture(),{...manifest,version:4}),/shared-depth/);
 assert.throws(()=>validateFaceAppearance(fixture(),{...manifest,motionRig:{}}),/shared-depth/);
 assert.throws(()=>validateFaceAppearance(fixture(),{...manifest,sources:[{rgbSha256:'d'.repeat(64)}]}),/lineage/);
});
test('Face metadata rejects unbound material, arbitrary payloads, and invalid blending strength',()=>{
 for(const gain of [0,-1,1.01,NaN,Infinity])assert.throws(()=>validateFaceAppearance({...fixture(),gain},manifest),/gain/);
 for(const views of [[],[fixture().views[0]],fixture().views.toReversed(),[...fixture().views,fixture().views[0]]])assert.throws(()=>validateFaceAppearance({...fixture(),views},manifest));
 const bad=fixture();bad.views[1].imageSha256='x'.repeat(64);assert.throws(()=>validateFaceAppearance(bad,manifest),/material/);
 assert.throws(()=>validateFaceAppearance({...fixture(),url:'https://example.invalid/face'},manifest),/Unknown/);
});
