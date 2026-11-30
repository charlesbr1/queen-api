import test from 'node:test';
import assert from 'node:assert/strict';
import {compilePhoneticLipTimeline} from '../../src/engine/speech/phonetic-lip-timeline.ts';
import {assertFiniteLipTimeline} from '../../src/buddy/speech/finite-lip-timeline.ts';
import {QueensLipPresentation} from '../../src/buddy/speech/queens-lip-presentation.ts';
import {createQueensSpeechPose,copyQueensSpeechPose,readQueensSpeechPoseInto,writeQueensRestSpeechPose,assertQueensSpeechPose} from '../../src/buddy/speech/speech-pose.ts';
import {composeStablePortraitControls} from '../../src/head/stable-appearance/speech-controls.ts';
import {speechSampleTime as s} from '@cercle/queen-commons/internal/buddy/speech/speech-sample-time';
const compile=(language='fr',phoneTiming:'emission'|'interval'='emission')=>compilePhoneticLipTimeline({preparationId:'rounded-closure',transcript:'pou',language,phoneTiming,pcm16k:new Float32Array(16000).fill(.09),relevantSpeechEndSample:s(16000),wordAlignment:[{text:'pou',startSample:s(0),endSample:s(16000),phones:[{symbol:'a',startSample:s(1000),endSample:s(1400)},{symbol:'p',startSample:s(4400),endSample:s(4800)},{symbol:'u',startSample:s(5600),endSample:s(6000)}]}]}).timeline;
function presentation(t=compile()){const p=new QueensLipPresentation();p.stageCompactTimeline('r',0,t);p.activateCompactTimeline('r',0,{mediaTimeSeconds:0,startSample:s(0),neutralAtSample:s(16000),releaseStartSample:s(14400),mouthGateTransitions:new Uint32Array([9600,10400,11200,12000])});return p;}

test('Only French emission timelines opt into closed-lip rounding; validation and clone preserve policy',()=>{
 const t=compile();assert.equal(t.preserveLabialRounding,true);assertFiniteLipTimeline(structuredClone(t));
 assert.equal(compile('fr','interval').preserveLabialRounding,undefined);assert.equal(compile('en').preserveLabialRounding,undefined);
 for(const invalid of [false,0,1,'true'])assert.throws(()=>assertFiniteLipTimeline({...t,preserveLabialRounding:invalid}),/rounding/);
});
test('Vowel preparation does not open a seal or change jaw, texture, tongue, teeth contact or timing',()=>{
 const head=new Float64Array(19);
 for(const closure of [0,.25,.5,.75,1])for(const width of [-.5,-.2,0,.2]){
  const pose=createQueensSpeechPose({source:'timeline',rest:false,activity:'speaking',opening:.24,width,closure,jawOpening:.2});
  const before=composeStablePortraitControls(head,pose),after=composeStablePortraitControls(head,{...pose,labialRounding:Math.max(0,Math.min(1,-width/.34))});
  for(const key of Object.keys(before))if(!['speechWidth','speechProtrusion'].includes(key))assert.equal(after[key as keyof typeof after],before[key as keyof typeof before],key);
  if(closure===0||width===0)assert.deepEqual(after,before);
  else if(width>0){assert(after.speechWidth!>before.speechWidth!);assert(after.speechWidth!-before.speechWidth!<=.140001);assert.equal(after.speechProtrusion,before.speechProtrusion);}
  else {assert(after.speechWidth!<before.speechWidth!);assert(after.speechProtrusion!>before.speechProtrusion!);assert(before.speechWidth!-after.speechWidth!<=.140001);}
  if(closure===1){assert.equal(after.speechOpening,-.16);assert.equal(after.jawOpen,0);}
 }
});
test('Sampling, pause and EOS keep rounding on the same timeline without retained state after reuse',()=>{
 const p=presentation(),a=createQueensSpeechPose(),b=createQueensSpeechPose();p.sampleInto(.28,a);const saved={...a};p.sampleInto(.8,b);p.sampleInto(.28,b);assert.deepEqual(b,saved);
 p.sampleInto(.68,a);assert.equal(a.labialRounding??0,0);p.sampleInto(1,a);assert(a.rest);assert.equal(composeStablePortraitControls(new Float64Array(19),a).speechProtrusion,0);
 const legacy={...compile()};delete legacy.preserveLabialRounding;const old=presentation(legacy);a.labialRounding=1;old.sampleInto(.3,a);assert.equal(a.labialRounding,undefined);
});
test('Pose ownership resets, copies and bounds the optional rounding hint',()=>{
 const p=createQueensSpeechPose({labialRounding:.4});copyQueensSpeechPose(p,createQueensSpeechPose());assert.equal(p.labialRounding,undefined);
 readQueensSpeechPoseInto(p,createQueensSpeechPose({labialRounding:2}));assert.equal(p.labialRounding,1);writeQueensRestSpeechPose(p);assert.equal(p.labialRounding,undefined);
 for(const invalid of [-.1,1.1,NaN,Infinity])assert.throws(()=>assertQueensSpeechPose(createQueensSpeechPose({labialRounding:invalid})),/rounding/);
});
