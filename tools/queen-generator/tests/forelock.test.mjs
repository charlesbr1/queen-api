import test from 'node:test';import assert from 'node:assert/strict';
import {validateForelock,validateForelockDepth} from '../../../packages/queen-client/src/head/stable-appearance/schema.mjs';
const hash='a'.repeat(64),m={version:5,motionRig:{surfaceDepth:{}},sources:[{rgbSha256:hash}]};
const fixture=()=>({kind:'observed-forelock-v1',referenceRgbSha256:hash,evidenceSha256:hash,depthSha256:hash,underlaySha256:hash,foregroundSha256:hash});
test('Independent forelock binds its observed materials and depth to the reference',()=>{
 assert.equal(validateForelock(fixture(),m),3);
 for(const key of ['referenceRgbSha256','evidenceSha256','depthSha256','underlaySha256','foregroundSha256'])assert.throws(()=>validateForelock({...fixture(),[key]:'invalid'},m));
 for(const change of [{version:4},{motionRig:{}},{sources:[{rgbSha256:'b'.repeat(64)}]}])assert.throws(()=>validateForelock(fixture(),{...m,...change}));
 assert.throws(()=>validateForelock({...fixture(),url:'external'},m));
});
test('Forelock depth rejects wrong vertex counts, nonfinite coordinates and excessive clearance',()=>{
 validateForelockDepth(new Float32Array([0,-.018,0,-.01]),4);
 for(const values of [[0,0,0,0],[0,.001,0,0],[0,-.051,0,0],[0,NaN,0,0],[0,-Infinity,0,0],[0,-.01]])assert.throws(()=>validateForelockDepth(new Float32Array(values),4));
 assert.throws(()=>validateForelockDepth([0,-.01,0,0],4));
});
