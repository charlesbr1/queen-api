import test from 'node:test';import assert from 'node:assert/strict';import{build}from'esbuild';import{resolve}from'node:path';
import {oralTonguePlacement} from '../src/head/stable-appearance/oral-tongue.mjs';
const root=resolve(import.meta.dirname,'../../..');
const result=await build({stdin:{contents:`export {composeStablePortraitControls,stableSpeechContact,shapeStableSpeechPose} from './packages/queen-client/src/head/stable-appearance/speech-controls.ts';`,resolveDir:root},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'source-commons',setup(b){b.onResolve({filter:/^@cercle\/queen-commons\/internal\//},a=>({path:resolve(root,'packages/queen-commons/src',a.path.replace('@cercle/queen-commons/internal/','')+'.ts')}));}}]});
const {composeStablePortraitControls,stableSpeechContact,shapeStableSpeechPose}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const pose={width:0,cornerY:0,opening:.4,stretchY:0,closure:0,rest:false,activity:'speaking',source:'timeline',labiodental:.8,tongueTip:.65};
test('Speech contacts recede for smiles and rounded vowels without changing authored head',()=>{
 const neutral=new Float64Array(19),joy=neutral.slice();joy[8]=.18;joy[9]=.20;const before=joy.slice();
 assert.equal(stableSpeechContact(neutral,pose),1);assert.equal(stableSpeechContact(joy,pose),0);
 assert.equal(stableSpeechContact(neutral,{...pose,width:-.30}),.25);
 const a=composeStablePortraitControls(neutral,pose),b=composeStablePortraitControls(joy,pose,{yaw:9,pitch:9},true,true);
 assert.equal(a.speechLabiodental,.8);assert.equal(a.speechTongueTip,.65);assert.equal(b.speechLabiodental,.8);assert.deepEqual(joy,before);
});
test('Closure and neutral rest remove every new residual and preserve canonical seal',()=>{
 const h=new Float64Array(19);h[3]=3;h[4]=-2;h[8]=.1;
 for(const p of [{...pose,rest:true},{...pose,closure:1}]){const c=composeStablePortraitControls(h,p);assert.equal(c.speechOpening,-.16);assert.equal(c.speechContact,0);assert.equal(c.speechLabiodental,0);assert.equal(c.speechTongueTip,0);assert.equal(c.speechWidth,.2);assert.ok(c.yaw!==0&&c.pitch!==0);}
 assert.equal(stableSpeechContact(h,{...pose,opening:-.1}),0);
 const legacy={...pose};delete legacy.labiodental;delete legacy.tongueTip;
 const c=composeStablePortraitControls(h,legacy);assert.equal(c.speechLabiodental,0);assert.equal(c.speechTongueTip,0);
});
test('A portrait speech profile reinforces separate vowel and labiodental gestures',()=>{
 const profile={spreadOpening:.055,labiodentalGain:.28},head=new Float64Array(19);
 const spread={...pose,width:.36,opening:.26,labiodental:undefined,closure:.14};
 const legacy={...spread},refined={...spread},sealed={...spread,closure:1};
 shapeStableSpeechPose(legacy,0);shapeStableSpeechPose(refined,.14,profile);shapeStableSpeechPose(sealed,.14,profile);
 assert.deepEqual(legacy,spread);
 assert.equal(refined.width,spread.width);
 assert.ok(refined.opening>spread.opening);
 assert.equal(composeStablePortraitControls(head,sealed).speechOpening,-.16);
 const sustained={...spread,closure:0},unchanged={...sustained};
 shapeStableSpeechPose(sustained,.14,profile);
 assert.deepEqual(sustained,unchanged);
 const rounded={...spread,width:-.29};
 shapeStableSpeechPose(rounded,.14,profile);
 assert.ok(rounded.width<-.29);
 assert.equal(rounded.opening,spread.opening);
 const contact={...pose,labiodental:.6},calibrated={...contact};
 shapeStableSpeechPose(contact,0);shapeStableSpeechPose(calibrated,.14,profile);
 assert.ok(calibrated.labiodental>contact.labiodental&&calibrated.opening<contact.opening);
});
test('A native vowel profile calibrates aperture, jaw and stretch independently',()=>{
 const vowels={pucker:.08,roundedOpening:.15,roundedJaw:.057,spread:.08,stretch:.24};
 const profile={spreadOpening:.055,labiodentalGain:.28,vowels};
 const input={...pose,width:-.26,opening:.22,jawOpening:.19,closure:0,labiodental:0,tongueTip:0};
 const u={...input},o={...input,opening:.37},i={...input,width:.42};
 shapeStableSpeechPose(u,.38,profile);shapeStableSpeechPose(o,.38,profile);shapeStableSpeechPose(i,.38,profile);
 assert.ok(u.width<input.width&&u.opening>input.opening&&u.jawOpening>input.jawOpening);
 assert.ok(o.opening>u.opening&&o.opening<1);
 assert.equal(i.opening,input.opening);assert.equal(i.jawOpening,input.jawOpening);
 assert.ok(i.width>.42&&i.stretchY>input.stretchY&&i.cornerY>input.cornerY);
 const seal={...input,closure:1},rest={...input,rest:true};
 for(const p of [seal,rest]){
  const expected={...p};shapeStableSpeechPose(p,.38,profile);assert.deepEqual(p,expected);
 }
});
test('Tongue elevation is bounded, absent at closure and keeps material coordinates fixed',()=>{
 const bank={version:2,anchors:[{oralPartition:{cavityBand:[.2,.4]}}]};
 for(const o of [-.16,0,.05,.2,.6,1])for(const w of [-1,0,1]){
  const old=oralTonguePlacement(bank,o,w),zero=oralTonguePlacement(bank,o,w,0),raised=oralTonguePlacement(bank,o,w,1);assert.deepEqual(old,zero);assert.equal(old.articulation.widthScale,raised.articulation.widthScale);assert.deepEqual(old.band,raised.band);assert.deepEqual(old.geometry,raised.geometry);assert.equal(old.layer,raised.layer);assert.equal(old.articulation.lift,raised.articulation.lift);assert.equal(old.articulation.tip,0);assert.ok(raised.articulation.tip>=0&&raised.articulation.tip<=1);if(o>=.26)assert.equal(raised.articulation.tip,1);if(o<=.06)assert.deepEqual(old,raised);
 }
 for(const t of [-1,1.01,NaN,Infinity])assert.throws(()=>oralTonguePlacement(bank,.4,0,t));
});
