import test from 'node:test';
import assert from 'node:assert/strict';
import {oralObservationBudget,reviewTimeoutMilliseconds} from '../lib/photo-pipeline/lib/execution-budgets.mjs';
import {generatePortrait} from '../lib/portrait-build/generate.mjs';
test('existing deadlines remain unchanged and a slower run requires an explicit bounded selection',()=>{
 assert.equal(oralObservationBudget().timeoutMs,21600000);assert.equal(reviewTimeoutMilliseconds(),28800000);
 const recipe={oralObservationTimeoutMs:43200000};const before=structuredClone(recipe);
 assert.equal(oralObservationBudget(recipe).timeoutMs,43200000);assert.deepEqual(recipe,before);
 assert.equal(reviewTimeoutMilliseconds('86400000'),86400000);
});
test('invalid or unbounded deadlines fail instead of falling back silently',()=>{
 for(const value of [null,-1,1.5,Infinity,NaN,'43200000',86400001])assert.throws(()=>oralObservationBudget({oralObservationTimeoutMs:value}),{code:'CONFIG'});
 for(const value of [null,0,'0','-1','1.5','Infinity','1e8',' 1000','172800001'])assert.throws(()=>reviewTimeoutMilliseconds(value),{code:'CONFIG'});
});
test('fresh generation validates the oral budget before any native or model work',async()=>{
 await assert.rejects(generatePortrait({photo:'/does-not-exist',outputDir:'/does-not-exist',
  runtime:{recipe:{oralObservationTimeoutMs:-1}}}),{code:'CONFIG'});
});

test('zero explicitly removes the aggregate oral deadline while defaults stay bounded',()=>{assert.equal(oralObservationBudget({oralObservationTimeoutMs:0}).timeoutMs,0);assert.equal(oralObservationBudget().timeoutMs,21600000);});
