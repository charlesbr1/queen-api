import test from 'node:test';import assert from 'node:assert/strict';
import * as api from '../dist/index.js';
const {QueensStablePortrait,QueensPortraitPlayer}=api;
test('only the final public reader is exported and old rendering options are rejected',async()=>{
 for(const name of ['QueensRenderer','QueensObservedHead','QueensObservedExpressions','QueensRuntimeCompatibilityError'])assert.equal(name in api,false,name);
 await assert.rejects(QueensStablePortrait.load(null,new Uint8Array(),{oralDepth:false}),/Unsupported final portrait option/);
 await assert.rejects(QueensStablePortrait.prepare(new Uint8Array(),{oralDepth:false}),/Unsupported final portrait option/);
 await assert.rejects(QueensPortraitPlayer.load(null,new Uint8Array(),{surfaceAppearance:'grid'}),/Unsupported Queen player option/);
});
