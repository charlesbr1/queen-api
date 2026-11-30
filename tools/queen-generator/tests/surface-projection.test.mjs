import test from 'node:test';
import assert from 'node:assert/strict';
import {createSurfaceProjector} from '../../../packages/queen-client/src/head/stable-appearance/surface-projection.mjs';

test('Feature attachments follow exactly the rendered surface, including cell edges and mixed poses',()=>{
 const reference=new Float32Array([0,0,1,0,1,1,0,1,.5,.5]),indices=new Uint32Array([0,1,4,1,2,4,2,3,4,3,0,4]);
 const target=new Float32Array(30);for(let i=0;i<3;i++){target.set(reference,i*10);target[i*10+8]+=.1*i;target[i*10+9]-=.05*i;}
 const project=createSurfaceProjector({reference,target,indices},5,100);
 const pose={ids:[0,1,2],weights:[.2,.3,.5]};
 for(const [point,expected] of [[[50,50],[63,43.5]],[[50,0],[50,0]],[[0,0],[0,0]],[[25,25],[31.5,21.75]]]){
  const result=project(point,pose);result.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-5));
 }
 // A cached binding must use the current selection, not its first pose.
 assert.deepEqual(project([50,50],{ids:[0,1,2],weights:[1,0,0]}),[50,50]);
 assert.throws(()=>project([101,50],pose),/outside certified/);
});

test('finite certified surface projection keeps the exact weighted arithmetic',()=>{
 const reference=new Float32Array([0,0,1,0,0,1]),indices=new Uint32Array([0,1,2]);
 let seed=852;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 for(let n=0;n<2000;n++){
  const target=Float32Array.from({length:18},()=>random()*4-2),project=createSurfaceProjector({reference,target,indices},3,768);
  const p=n%4===0?[0,0]:n%4===1?[768,0]:n%4===2?[384,384]:[random()*350,random()*350],x=p[0]/768,y=p[1]/768;
  const choices=[[1,0,-0],[0,1,0],[0,0,1],[.2,.3,.5],[1,Number.MIN_VALUE,0]],selection={ids:[0,1,2],weights:choices[n%choices.length]},expected=[0,0],weights=[1-x-y,x,y];
  for(let s=0;s<3;s++)for(let j=0;j<3;j++)for(let d=0;d<2;d++)expected[d]+=selection.weights[s]*weights[j]*target[(selection.ids[s]*3+j)*2+d]*768;
  assert.deepEqual(project(p,selection),expected);
 }
});
