import test from 'node:test';
import assert from 'node:assert/strict';
import {compareObservedHeadPoseAreas} from '../lib/portrait-build/observed-head-area.mjs';
const original=Float32Array.of(.2,.2,.8,.2,.2,.8),indices=Uint32Array.of(0,1,2);
const options={depthOffsets:[0,0,0],yaw:16,pitch:9,roll:1,fadeYawDegrees:1.6,strandDepth:.8};
const pose=rear=>({target:original.slice(),rearTarget:rear});
test('a rear-only fold is rejected even when every front pixel position is unchanged',()=>{
 const folded=original.slice();folded[5]=.1;
 assert.throws(()=>compareObservedHeadPoseAreas(pose(folded),pose(original),indices,options),/rear correction folds/);
 const tooSmall=original.slice();tooSmall[5]=.4;
 assert.throws(()=>compareObservedHeadPoseAreas(pose(tooSmall),pose(original),indices,options),/rear correction folds/);
});
test('rear depth projection is qualified independently of the unextruded mesh',()=>{
 const contracted=original.slice();contracted[5]=.6;
 const projected={...options,yaw:0,pitch:9,roll:0,depthOffsets:[0,0,3]};
 assert.throws(()=>compareObservedHeadPoseAreas(pose(contracted),pose(original),indices,projected),/rear body correction folds/);
 const result=compareObservedHeadPoseAreas(pose(contracted),pose(original),indices,options);
 assert.equal(result.trianglesChecked,3);assert.ok(result.minimumRetainedBaselineArea>.5);
});
test('unchanged poses preserve historical baseline and do not invent a correction gate',()=>{
 const result=compareObservedHeadPoseAreas(pose(original.slice()),pose(original),indices,options);
 assert.equal(result.trianglesChecked,0);assert.equal(result.minimumRetainedBaselineArea,1);
});
