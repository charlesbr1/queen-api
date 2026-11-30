import assert from 'node:assert/strict';
import test from 'node:test';
import {binocularGazeOffset} from '../src/head/stable-appearance/ocular-optics.mjs';

const pupils=[[290,340],[453,347]];
const left=[287,342,70,0],right=[456,345,74,0];
const gaze=(x,y,frame,pair=pupils)=>[...binocularGazeOffset(x,y,frame,pair,new Float64Array(2))];

test('a common target preserves the measured resting vergence',()=>{
 assert.deepEqual(gaze(0,0,left).map(v=>v+0),[0,0]);
 assert.deepEqual(gaze(0,0,right).map(v=>v+0),[0,0]);
 const a=gaze(.8,.2,left),b=gaze(.8,.2,right);
 assert.ok(a[0]<b[0],'The eye farther from a rightward target rotates less from its reference');
 assert.ok(b[0]-a[0]<.025,'Vergence is a refinement, not a unilateral glance');
 assert.ok(a[1]<0&&b[1]<0,'Both eyes retain the shared vertical target');
});

test('binocular transport is bounded and does not depend on portrait scale or pupil order',()=>{
 for(const x of[-1,0,1])for(const y of[-1,0,1]){
  const a=gaze(x,y,left),b=gaze(x,y,left.map(v=>v*2),pupils.map(p=>p.map(v=>v*2)).reverse());
  assert.deepEqual(a,b);
  assert.ok(a.every(Number.isFinite)&&Math.hypot(...a)<.26);
 }
 assert.deepEqual(gaze(1,1,null),[.2,-.14]);
});
