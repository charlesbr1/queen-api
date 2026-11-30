import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cornealReflectionOffset,CornealReflectionResponse,CORNEAL_REFLECTION_GLSL} from '../src/head/stable-appearance/corneal-reflection.mjs';
import {fromFeaturePoint} from '../src/head/nodal2d/local-features.mjs';

const close=(a,b)=>a.forEach((value,i)=>assert.ok(Math.abs(value-b[i])<1e-9,`${a} != ${b}`));

test('the catchlight travels halfway with the eye in image space',()=>{
  const reference=[200,200,80,0];
  const referencePupil=[.07,-.02,.23],livePupil=new Float32Array([.07,-.02]);
  close(cornealReflectionOffset(reference,[0,0],reference,[0,0]),[0,0]);
  const start=fromFeaturePoint(referencePupil,reference);
  for(const frame of [[206,204,80,0],[196,210,75,15],[201,193,78,-9]]){
    const displacement=cornealReflectionOffset(reference,referencePupil,frame,livePupil);
    const anchor=fromFeaturePoint(livePupil,frame);
    const catchlight=fromFeaturePoint([...livePupil].map((value,i)=>value+displacement[i]),frame);
    close(catchlight,start.map((value,i)=>(value+anchor[i])*.5));
  }
  assert.ok(!CORNEAL_REFLECTION_GLSL.includes('gazeOffset'));
});

test('very wide poses bound the local reflection displacement',()=>{
  const frame=[200,200,80,0],pupil=[0,0];
  const wide=cornealReflectionOffset(frame,pupil,[380,380,80,0],pupil);
  assert.ok(Math.abs(Math.hypot(...wide)-.16)<1e-9);
  assert.throws(()=>cornealReflectionOffset(frame,[NaN,0],frame,pupil),/Finite/);
  assert.throws(()=>cornealReflectionOffset(frame,pupil,[0,0,0,0],pupil),/Finite/);
});

test('a glance dims only the catchlight gently and recovers after the eye settles',()=>{
  const response=new CornealReflectionResponse(),gains=[];
  for(let time=0;time<=200;time+=20)gains.push(response.sample([.24*time/200,0],[0,0],time));
  assert.equal(gains[0],1);
  assert.ok(Math.min(...gains)>=.83&&Math.min(...gains)<.93);
  assert.ok(gains.every((value,i)=>i===0||Math.abs(value-gains[i-1])<.045));
  let gain;
  for(let time=220;time<=3000;time+=20)gain=response.sample([.24,0],[0,0],time);
  assert.ok(gain>.99,'A held glance regains nearly its original light');

  const turning=new CornealReflectionResponse();
  turning.sample([0,0],[0,0],0);
  for(let time=20;time<=200;time+=20)gain=turning.sample([0,0],[.12*time/200,0],time);
  assert.ok(gain>.9&&gain<.99,'A head turn alone gently dims the reflection');
  for(let time=220;time<=2000;time+=20)gain=turning.sample([0,0],[.12,0],time);
  assert.ok(gain>.999,'The reflection recovers in a held head pose');
});

test('the second eye shares the same response and a hidden-page pause adds no false movement',()=>{
  const response=new CornealReflectionResponse();
  response.sample([0,0],[0,0],0);
  const first=response.sample([.2,0],[0,0],50);
  assert.equal(response.sample([.2,0],[0,0],51),first);
  const resumed=response.sample([0,0],[0,0],100000);
  assert.equal(resumed,1);
  assert.throws(()=>response.sample([NaN,0],[0,0],100050),/Finite/);
});

test('rolling the head dims both catchlights even with an unchanged gaze and head normal',()=>{
  const response=new CornealReflectionResponse();
  const frame=angle=>[200,200,64*Math.cos(angle),64*Math.sin(angle)];
  response.sample([0,0],[0,0],0,frame(.10));
  let gain;
  for(let time=20;time<=640;time+=20)
    gain=response.sample([0,0],[0,0],time,frame(.10-.07*time/1000));
  assert.ok(gain>.95&&gain<.99);
  for(let time=660;time<=2400;time+=20)
    gain=response.sample([0,0],[0,0],time,frame(.10-.07*.64));
  assert.ok(gain>.999);
});

test('the intensity envelope is consistent at low and high render cadence',()=>{
  const sample=fps=>{
    const response=new CornealReflectionResponse();
    for(let time=0;time<300;time+=1000/fps)response.sample([time/300*.3,0],[0,0],time);
    return response.sample([.3,0],[0,0],300);
  };
  assert.ok(Math.abs(sample(8)-sample(60))<.005);
});
