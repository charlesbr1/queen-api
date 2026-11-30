import test from 'node:test';import assert from 'node:assert/strict';
import {oralTonguePlacement} from '../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';
const bank={version:2,anchors:[{oralPartition:{cavityBand:[.11,.20]}}]};
test('Tongue articulation stays neutral at closure and normal width, including out-of-range finite input',()=>{
 for(const width of[-10,-.4,-.1,0,.1,.4,10])for(const opening of[-10,-.16,0,.08,.12])assert.deepEqual(oralTonguePlacement(bank,opening,width).articulation,{lift:0,widthScale:1,tip:0});
 for(const opening of[-.16,.2,.5,.85,1,10])assert.deepEqual(oralTonguePlacement(bank,opening,0).articulation,{lift:0,widthScale:1,tip:0});
 assert.throws(()=>oralTonguePlacement(bank,.5,NaN),/Finite/);assert.throws(()=>oralTonguePlacement(bank,.5,Infinity),/Finite/);
});
test('Tongue deformation is bounded and continuous across spread, neutral and rounded articulation',()=>{
 for(const opening of[0,.15,.3,.5,.85,1]){
  let previous;
  for(let i=-1000;i<=1000;i++){
   const width=i/1000,p=oralTonguePlacement(bank,opening,width),a=p.articulation;
   assert.ok(a.lift>=-.012&&a.lift<=.016);assert.ok(a.widthScale>=.95&&a.widthScale<=1.025);
   assert.equal(p.height,oralTonguePlacement(bank,opening).height);
   if(previous){assert.ok(Math.abs(a.lift-previous.lift)<.0001);assert.ok(Math.abs(a.widthScale-previous.widthScale)<.00025);}
   previous=a;
  }
 }
});
test('Seeking or repeating speech does not retain tongue motion from a previous pose',()=>{
 const copy=structuredClone(bank),poses=[[.85,.4],[.4,-.4],[1,0],[.1,.3],[.5,-.2]];
 const expected=poses.map(([o,w])=>oralTonguePlacement(bank,o,w));
 for(const i of[4,0,3,1,2,0,4])assert.deepEqual(oralTonguePlacement(bank,...poses[i]),expected[i]);
 assert.deepEqual(bank,copy);assert.equal(oralTonguePlacement({version:1},.8,.4),null);
});
