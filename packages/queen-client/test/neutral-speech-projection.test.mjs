import test from 'node:test';
import assert from 'node:assert/strict';
import {createNeutralSpeechProjector} from '../src/head/stable-appearance/neutral-speech-projection.mjs';
import {createSurfaceProjector} from '../src/head/stable-appearance/surface-projection.mjs';

function fixture() {
  const geometry = {reference: new Float32Array([0,0, 1,0, 0,1]), indices: new Uint32Array([0,1,2])};
  const surface = {target: new Float32Array(6), calls: 0, fail: false,
    update(yaw, pitch, roll, brow, speech) {
      this.calls++;
      for (let i=0;i<6;i++) this.target[i] = geometry.reference[i] + [yaw,pitch,roll,brow,speech.opening,0][i] / 100;
      if (this.fail) throw Error('Failed surface');
    }};
  return {geometry, surface, selection: {ids:[0,0,0], weights:[1,0,0]}};
}

test('alternating front/pose and seal/origin projections retain exact target snapshots', () => {
  const {geometry,surface,selection} = fixture(), cached = createNeutralSpeechProjector(surface,geometry,3);
  const reference = fixture(), direct = createSurfaceProjector({...geometry,target:reference.surface.target},3);
  const states = [[0,0,0,0],[16,-9,.3,.2]].flatMap(pose => [0,-.16].map(opening => ({pose,opening})));
  for (let round=0;round<12;round++) for (const {pose,opening} of states) {
    reference.surface.update(...pose,{opening,width:0,protrusion:0,jaw:0});
    for (const point of [[0,0],[768,0],[0,768],[260,300]]) assert.deepEqual(cached(point,pose,opening,selection),direct(point,selection));
  }
  assert.equal(surface.calls,4);
  // More distinct poses evict bounded storage; the regenerated route stays exact.
  for (let yaw=1;yaw<=20;yaw++) {
    const pose=[yaw,0,0,0];reference.surface.update(...pose,{opening:0});
    assert.deepEqual(cached([260,300],pose,0,selection),direct([260,300],selection));
  }
});

test('a failing update cannot poison a retained frame or publish its new key', () => {
  const {geometry,surface,selection} = fixture(), project = createNeutralSpeechProjector(surface,geometry,3), point=[260,300];
  const old=project(point,[0,0,0,0],0,selection);
  surface.fail=true;
  assert.throws(()=>project(point,[16,-9,0,0],0,selection),/Failed surface/);
  assert.deepEqual(project(point,[0,0,0,0],0,selection),old);
  surface.fail=false;
  assert.notDeepEqual(project(point,[16,-9,0,0],0,selection),old);
  assert.equal(surface.calls,3);
});

test('mutable pose values, adjacent floats, and the bounded LRU retain distinct frames', () => {
  const {geometry,surface,selection} = fixture(), project=createNeutralSpeechProjector(surface,geometry,3),point=[260,300],pose=[0,0,0,0];
  for(let i=0;i<4;i++){pose[0]=i;project(point,pose,0,selection);}
  assert.equal(surface.calls,4);
  pose[0]=0;project(point,pose,-0,selection); // Touch the oldest frame.
  pose[0]=4;project(point,pose,0,selection); // Evicts 1, not 0.
  pose[0]=0;for(let i=0;i<20;i++)project(point,pose,0,selection);
  assert.equal(surface.calls,5);
  pose[0]=1;project(point,pose,0,selection);assert.equal(surface.calls,6);
  pose[0]=1+Number.EPSILON;project(point,pose,0,selection);assert.equal(surface.calls,7);
  project(point,pose,Number.MIN_VALUE,selection);assert.equal(surface.calls,8);
  const before=project(point,pose,Number.MIN_VALUE,selection);
  surface.fail=true;assert.throws(()=>project(point,[16,9,0,0],0,selection),/Failed surface/);
  assert.deepEqual(project(point,pose,Number.MIN_VALUE,selection),before);assert.equal(surface.calls,9);
});
