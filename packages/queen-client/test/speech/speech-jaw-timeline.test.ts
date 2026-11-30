import test from 'node:test';
import assert from 'node:assert/strict';
import {compileSpeechJawValues} from '../../src/engine/speech/speech-jaw-timeline.ts';
import {compilePhoneticLipTimeline} from '../../src/engine/speech/phonetic-lip-timeline.ts';
import {assertFiniteLipTimeline} from '../../src/buddy/speech/finite-lip-timeline.ts';
import {QueensLipPresentation} from '../../src/buddy/speech/queens-lip-presentation.ts';
import {createQueensSpeechPose,copyQueensSpeechPose,readQueensSpeechPoseInto,writeQueensRestSpeechPose} from '../../src/buddy/speech/speech-pose.ts';
import {composeStablePortraitControls} from '../../src/head/stable-appearance/speech-controls.ts';
import {speechSampleTime as s} from '@cercle/queen-commons/internal/buddy/speech/speech-sample-time';

const compile=()=>compilePhoneticLipTimeline({preparationId:'jaw-fixture',transcript:'test',language:'fr',pcm16k:new Float32Array(16000).fill(.09),relevantSpeechEndSample:s(16000),wordAlignment:[{text:'test',startSample:s(0),endSample:s(16000),phones:[{symbol:'a',startSample:s(0),endSample:s(6400)},{symbol:'m',startSample:s(6400),endSample:s(8000)},{symbol:'a',startSample:s(8000),endSample:s(16000)}]}]}).timeline;

test('Mandibular smoothing is symmetric, bounded and does not edit lip samples',()=>{
 const source=new Float32Array(41*4);for(let i=0;i<41;i++)source[i*4+2]=i===20?.6:0;
 const before=source.slice(),jaw=compileSpeechJawValues(source);
 assert.deepEqual(source,before);assert(jaw[20]!<.6 && jaw[20]!>0);
 for(let i=0;i<20;i++)assert.equal(jaw[i],jaw[40-i]);
 assert(jaw.every(v=>v>=0&&v<=.6));assert.equal(jaw[15],0);assert.equal(jaw[25],0);
 for(let i=0;i<41;i++){source[i*4]=-.34;source[i*4+2]=.6;}
 assert(Math.abs(compileSpeechJawValues(source)[20]!-.39)<1e-6,'held rounding compensation retained');
});

test('Jaw sidecar validates its own grid and survives cloning and transfer',()=>{
 const t=compile();assertFiniteLipTimeline(t);
 assert(t.jawValues instanceof Float32Array);
 for(const bad of [new Float32Array(1),new Float32Array(t.frameCount).fill(NaN),new Float32Array(t.frameCount).fill(-.1),new Float32Array(t.frameCount).fill(1.1),new Float32Array(t.frameCount+1).subarray(1)])assert.throws(()=>assertFiniteLipTimeline({...t,jawValues:bad}),/jaw/);
 const expected=t.jawValues.slice(),cloned=structuredClone(t);assert.deepEqual(cloned.jawValues,expected);
 const moved=structuredClone(t,{transfer:[t.values.buffer,t.activity.buffer,t.articulatorValues!.buffer,t.jawValues.buffer]});
 assert.equal(t.jawValues.byteLength,0);assertFiniteLipTimeline(moved);assert.deepEqual(moved.jawValues,expected);
});

test('Labial sealing remains exact while mandibular accompaniment continues; pauses clear both',()=>{
 const t=compile(),p=new QueensLipPresentation(),pose=createQueensSpeechPose(),head=new Float64Array(19);
 p.stageCompactTimeline('jaw',0,t);p.activateCompactTimeline('jaw',0,{mediaTimeSeconds:0,startSample:s(0),neutralAtSample:s(16000),releaseStartSample:s(14400),mouthGateTransitions:new Uint32Array([9600,10400,11200,12000])});
 p.sampleInto(.415,pose);assert.equal(pose.closure,1);assert(pose.jawOpening!>0);
 const c=composeStablePortraitControls(head,pose);assert.equal(c.speechOpening,-.16);assert.equal(c.speechWidth,0);assert.equal(c.speechLabiodental,0);assert.equal(c.speechTongueTip,0);assert(c.speechJaw!>0);
 p.sampleInto(.68,pose);assert.equal(pose.jawOpening,0);assert.equal(composeStablePortraitControls(head,pose).speechJaw,0);
 p.sampleInto(1,pose);assert.equal(pose.rest,true);assert.equal(composeStablePortraitControls(head,pose).speechJaw,0);
});

test('Legacy timelines and pose reuse cannot retain an independent jaw',()=>{
 const t=compile(),{jawValues:_jaw,...legacy}=t,p=new QueensLipPresentation(),pose=createQueensSpeechPose({jawOpening:.7});
 p.stageCompactTimeline('legacy',0,legacy);p.activateCompactTimeline('legacy',0,{mediaTimeSeconds:0,startSample:s(0)});p.sampleInto(.2,pose);assert.equal(pose.jawOpening,undefined);
 pose.jawOpening=.7;copyQueensSpeechPose(pose,createQueensSpeechPose());assert.equal(pose.jawOpening,undefined);
 pose.jawOpening=.7;readQueensSpeechPoseInto(pose,createQueensSpeechPose());assert.equal(pose.jawOpening,undefined);
 pose.jawOpening=.7;writeQueensRestSpeechPose(pose);assert.equal(pose.jawOpening,undefined);
});

test('Independent jaw sampling is deterministic across seeks and sparse playback',()=>{
 const p=new QueensLipPresentation(),t=compile();p.stageCompactTimeline('j',0,t);p.activateCompactTimeline('j',0,{mediaTimeSeconds:0,startSample:s(0)});
 const a=createQueensSpeechPose(),b=createQueensSpeechPose();for(let i=0;i<40;i++)p.sampleInto(i/60,a);p.sampleInto(.415,a);p.sampleInto(.9,b);p.sampleInto(.415,b);assert.deepEqual(a,b);
});

test('A jaw hint cannot reactivate an idle mouth or change closure ownership',()=>{
 const t=compile();for(let i=0;i<16;i++){t.values.set([0,0,-.1,0],i*4);t.activity[i]=1;t.jawValues![i]=.4;}
 const p=new QueensLipPresentation(),pose=createQueensSpeechPose();p.stageCompactTimeline('rest',0,t);p.activateCompactTimeline('rest',0,{mediaTimeSeconds:0,startSample:s(0)});p.sampleInto(.05,pose);
 assert.equal(pose.rest,true);assert.equal(pose.closure,0);assert.equal(composeStablePortraitControls(new Float64Array(19),pose).speechJaw,0);
});
