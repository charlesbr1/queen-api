import test from 'node:test';
import assert from 'node:assert/strict';
import {refineObservedContactQuantization as refine} from '../lib/portrait-build/observed-contact-quantization.mjs';
const input = () => ({current:new Float32Array([0,0,1,2]),candidates:[{vertex:0,originalX:0,maximumObservationAdjustmentPixels:.01}],supportWeight:1,evaluate:v=>v[0]>0?.8:.4});
test('actual Float32 proposal retains other vertices and vertical components',()=>{const q=input(),r=refine(q);assert.equal(r.selected.probe.requestedStepPixels,.001);assert.deepEqual([...r.selected.values.slice(1)],[0,1,2]);assert.deepEqual([...q.current],[0,0,1,2]);assert.equal(r.fullPoseReplayRequired,true);});
test('native uncertainty cannot be exceeded to reach a passing ratio',()=>{const q=input();q.candidates[0].maximumObservationAdjustmentPixels=.0001;assert.equal(refine(q).selected,null);});
test('invalid or relaxed search contracts are refused',()=>{for(const override of [{targetArea:.49},{stepsPixels:[.1]},{supportWeight:0},{candidates:[{vertex:99,originalX:0,maximumObservationAdjustmentPixels:1}]}])assert.throws(()=>refine({...input(),...override}));});
test('nonfinite evaluator cannot produce a proposal',()=>{assert.throws(()=>refine({...input(),evaluate:()=>NaN}));});
