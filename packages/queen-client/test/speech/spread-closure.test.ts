import test from 'node:test';
import assert from 'node:assert/strict';
import {compilePhoneticLipTimeline} from '../../src/engine/speech/phonetic-lip-timeline.ts';
import {QueensLipPresentation} from '../../src/buddy/speech/queens-lip-presentation.ts';
import {createQueensSpeechPose} from '../../src/buddy/speech/speech-pose.ts';
import {composeStablePortraitControls} from '../../src/head/stable-appearance/speech-controls.ts';
import {speechSampleTime as s} from '@cercle/queen-commons/internal/buddy/speech/speech-sample-time';

function prepared(vowel:string,gap=800,language:'fr'|'en'='fr',phoneTiming:'emission'|'interval'='emission') {
 const input={preparationId:'vowel-seal',transcript:'test',language,phoneTiming,pcm16k:new Float32Array(16000).fill(.09),relevantSpeechEndSample:s(16000),wordAlignment:[{text:'test',startSample:s(0),endSample:s(16000),phones:[{symbol:'a',startSample:s(1000),endSample:s(1400)},{symbol:'p',startSample:s(4400),endSample:s(4800)},{symbol:vowel,startSample:s(4800+gap),endSample:s(5200+gap)}]}]};
 const saved=structuredClone(input.wordAlignment),result=compilePhoneticLipTimeline(input);
 assert.deepEqual(input.wordAlignment,saved,'Acoustic anchors are read-only');
 const p=new QueensLipPresentation();p.stageCompactTimeline('seal',0,result.timeline);p.activateCompactTimeline('seal',0,{mediaTimeSeconds:0,startSample:s(0),neutralAtSample:s(16000)});
 return (t:number)=>{const out=createQueensSpeechPose();p.sampleInto(t,out);return out;};
}

test('French p+i/e prepares spread width before release while p+u stays rounded',()=>{
 const head=new Float64Array(19),round=prepared('u')(.26);
 for(const vowel of ['i','e']) {
  const p=prepared(vowel)(.26),c=composeStablePortraitControls(head,p);
  assert.equal(p.closure,1);assert(p.width>.02,'the upcoming vowel already prepares its spread');
  assert(c.speechWidth!>.015&&c.speechWidth!<=.14);assert.equal(c.speechOpening,-.16);assert.equal(c.jawOpen,0);assert.equal(c.speechProtrusion,0);
  assert.equal(p.closure,round.closure);
 }
 assert(round.width<-.18);assert(composeStablePortraitControls(head,round).speechWidth!<0);
});

test('Spread anticipation does not bridge a pause or change interval/non-French closure policy',()=>{
 for(const vowel of ['i','e']) {
  assert(prepared(vowel,3200)(.24).width<0);
  for(const [language,timing] of [['en','emission'],['fr','interval']] as const) {
   const p=prepared(vowel,800,language,timing)(.26);
   assert.equal(p.labialRounding,undefined);
  }
 }
});

test('Prepared spreading is continuous, bounded and cannot lift teeth or smile corners at a seal',()=>{
 const p=prepared('i'),head=new Float64Array(19);let previous;
 for(let ms=190;ms<=390;ms++) {
  const pose=p(ms/1000),c=composeStablePortraitControls(head,pose);
  const plain=composeStablePortraitControls(head,{...pose,labialRounding:undefined});
  for(const key of ['speechOpening','jawOpen','speechJaw','mouthCorner','mouthStretch','speechLabiodental','speechTongueTip'] as const)assert.equal(c[key],plain[key],key);
  assert(c.speechWidth!>=plain.speechWidth!&&c.speechWidth!-plain.speechWidth!<=.140001);
  if(previous!==undefined)assert(Math.abs(c.speechWidth!-previous)<.02,'no one-millisecond width jump');
  previous=c.speechWidth;
 }
 const rest=createQueensSpeechPose({labialRounding:0,width:.3,closure:1});assert.equal(composeStablePortraitControls(head,rest).speechWidth,0);
});
