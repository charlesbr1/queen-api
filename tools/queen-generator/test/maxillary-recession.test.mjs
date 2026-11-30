import test from 'node:test';import assert from 'node:assert/strict';
import {fitMaxillaryRecession} from '../lib/portrait-build/maxillary-recession.mjs';
test('one bilateral depth is recovered without a per-view translation',()=>{
 const wanted=.046,baseline=.018,samples=[-.4,.4].map(yaw=>({yaw,projectedX:Math.sin(yaw)*baseline,observedX:Math.sin(yaw)*wanted,depthDerivativeX:Math.sin(yaw)}));
 const f=fitMaxillaryRecession(samples);assert(Math.abs(f.recess-wanted)<1e-12);assert(f.afterRms<1e-12);assert(f.beforeRms>.005);
 assert.throws(()=>fitMaxillaryRecession(samples.slice(0,1)),/Both lateral/);
 assert.throws(()=>fitMaxillaryRecession(samples.map(s=>({...s,observedX:s.projectedX+s.depthDerivativeX}))),/supported range/);
});
