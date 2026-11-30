import test from 'node:test';import assert from 'node:assert/strict';
import {drawTimedDictionFrame} from '../lib/portrait-review/diction-frame-timing.mjs';
import {validateDictionVideo} from '../lib/portrait-review/diction-video.mjs';
test('capture timing identifies a slow public render call and preserves the sampled pose exactly',()=>{
 let clock=0;const calls=[],pose={opening:.6,width:.2};
 const result=drawTimedDictionFrame({seconds:.4,now:()=>clock,compiled:{samplePose(seconds){calls.push(['sample',seconds]);clock+=2;return pose;}},player:{setSpeechPose(value){assert.equal(value,pose);calls.push(['pose']);clock+=3;},render(){calls.push(['render']);clock+=250;}}});
 assert.equal(result.pose,pose);assert.deepEqual(calls,[['sample',.4],['pose'],['render']]);assert.deepEqual(result.timing,{samplePoseMs:2,setSpeechPoseMs:3,renderCallMs:250,totalDrawMs:255});
});
test('diagnostic timings cannot turn an audio-clock cadence refusal into a pass',()=>{
 const task={runId:'new',sha256:'archive',clientSha256:'client'},phrase={id:'phrase',pcm16kFrames:16000,audio:{sha256:'audio'},alignment:{sha256:'alignment'}};
 const report={schema:'queen.diction-video-evidence.v1',runId:task.runId,archiveSha256:task.sha256,clientSha256:task.clientSha256,phrase:phrase.id,audioSha256:phrase.audio.sha256,alignmentSha256:phrase.alignment.sha256,audioDuration:1,recordingDuration:1.3,clock:'AudioContext.currentTime',mimeType:'video/webm',visualAccepted:false,captureTimingPolicy:'public-draw-wall-time-v1',frames:Array.from({length:31},(_,i)=>({seconds:i*.04,elapsedMs:i*40,opening:.4,width:0,closure:0,activity:i===30?'idle':'speaking',rest:i===30,captureTiming:{samplePoseMs:0,setSpeechPoseMs:0,renderCallMs:0,totalDrawMs:0,animationWaitMs:0,visibility:'visible'}}))};
 report.frames.splice(4,7);const result=validateDictionVideo(report,task,phrase);assert.equal(result.technicalTimingPassed,false);assert.ok(result.maximumAudioClockGapMs>200);assert.equal(result.diagnosis.regenerateArchive,false);
});

test('output-clock capture binds the preroll and poses to the measured audio timestamps',()=>{
 const task={runId:'run',sha256:'archive',clientSha256:'client'};
 const phrase={id:'phrase',pcm16kFrames:16000,audio:{sha256:'audio'},alignment:{sha256:'alignment'}};
 const origin={startedMs:1000,scheduledSeconds:1.1,contextTime:1,performanceTime:1000};
 const frames=Array.from({length:25},(_,i)=>{
  const seconds=i*.05,rest=i===0||i===24;
  return {seconds,elapsedMs:i*50,opening:rest?-.1:.4,width:0,closure:0,activity:rest?'idle':'speaking',rest,
   ...(i?{audioOutputTimestamp:{contextTime:origin.scheduledSeconds+seconds,performanceTime:1100+i*50}}:{})};
 });
 const report={schema:'queen.diction-video-evidence.v1',runId:task.runId,archiveSha256:task.sha256,
  clientSha256:task.clientSha256,phrase:phrase.id,audioSha256:phrase.audio.sha256,alignmentSha256:phrase.alignment.sha256,
  audioDuration:1,recordingDuration:1.3,clock:'AudioContext.getOutputTimestamp',audioOutputOrigin:origin,
  audioStartOffsetMs:100,mimeType:'video/webm',visualAccepted:false,frames};
 assert.equal(validateDictionVideo(report,task,phrase).technicalTimingPassed,true);
 assert.throws(()=>validateDictionVideo({...report,audioStartOffsetMs:70},task,phrase),/audio output origin differs/);
 frames[7].audioOutputTimestamp.contextTime+=.015;
 assert.throws(()=>validateDictionVideo(report,task,phrase),/frame differs from the audio output clock/);
});

import {nextCaptureFrame} from '../lib/portrait-review/next-capture-frame.mjs';
function fakeFrame() {
 const state={cancelled:[],cleared:[]};return {state,api:{request(fn){state.frame=fn;return 7;},cancel(id){state.cancelled.push(id);},schedule(fn,ms){state.timeout=fn;state.budget=ms;return 9;},unschedule(id){state.cleared.push(id);}}};
}
test('a missing animation callback exhausts its deadline and a late callback cannot succeed',async()=>{
 const {state,api}=fakeFrame(),waiting=nextCaptureFrame(120,api);assert.equal(state.budget,120);state.timeout();state.frame();await assert.rejects(waiting,/deadline exceeded/);assert.deepEqual(state.cancelled,[7]);
});
test('a timely animation callback clears its deadline, while registration errors also clean up',async()=>{
 const {state,api}=fakeFrame(),waiting=nextCaptureFrame(120,api);state.frame();state.timeout();await waiting;assert.deepEqual(state.cleared,[9]);assert.deepEqual(state.cancelled,[]);
 const broken=fakeFrame();broken.api.request=()=>{throw Error('No animation surface');};await assert.rejects(nextCaptureFrame(120,broken.api),/No animation surface/);assert.deepEqual(broken.state.cleared,[9]);assert.throws(()=>nextCaptureFrame(0,api),/Positive/);
});

import {recordDiction,dictionCapturePolicy,dictionCaptureMime} from '../lib/portrait-review/record-diction.mjs';
test('an explicit codec never silently falls back to another recording format',()=>{
 const vp9='video/webm;codecs=vp9,opus',vp8='video/webm;codecs=vp8,opus';
 assert.equal(dictionCaptureMime('auto',()=>true),vp8);
 assert.equal(dictionCaptureMime('vp9',()=>true),vp9);
 assert.equal(dictionCaptureMime('auto',mime=>mime===vp9),vp9);
 assert.throws(()=>dictionCaptureMime('vp9',mime=>mime===vp8),/unavailable/);
 assert.throws(()=>dictionCaptureMime('av1',()=>true),/Unknown/);
});
test('60 Hz review is explicit, preserves per-frame bitrate and never changes the audio clock',()=>{
 assert.deepEqual(dictionCapturePolicy(),{framesPerSecond:30,videoBitsPerSecond:3000000,videoFramePolicy:'audio-clock-30hz-explicit-frame-v1'});
 assert.deepEqual(dictionCapturePolicy(60),{framesPerSecond:60,videoBitsPerSecond:6000000,videoFramePolicy:'audio-clock-60hz-explicit-frame-v1'});
 assert.deepEqual(dictionCapturePolicy(60,8000000),{framesPerSecond:60,videoBitsPerSecond:8000000,videoFramePolicy:'audio-clock-60hz-explicit-frame-v1'});
 for(const value of [0,5999999,8000001,NaN,8000000.5,'8000000'])assert.throws(()=>dictionCapturePolicy(60,value),/bitrate/);
 for(const value of [0,15,29,59,61,NaN,'60'])assert.throws(()=>dictionCapturePolicy(value),/30 or 60/);
});
test('an interrupted frame wait uploads the partial clip and failure before the review rejects it',async()=>{
 const names=['MediaRecorder','MediaStream','FileReader'],prior=names.map(n=>Object.getOwnPropertyDescriptor(globalThis,n));let stops=0,uploads=0;
 class Recorder {static isTypeSupported(){return true;}state='inactive';start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable({data:new Blob(['partial media'])});this.onstop();}}
 class Stream {constructor(tracks){this.tracks=tracks;}getTracks(){return this.tracks;}}
 class Reader {readAsDataURL(){this.result='data:video/webm;base64,cGFydGlhbA==';queueMicrotask(()=>this.onload());}}
 try{
  for(const [i,value]of [Recorder,Stream,Reader].entries())Object.defineProperty(globalThis,names[i],{value,writable:true,configurable:true});
  const track=()=>({requestFrame(){},stop(){stops++;}}),node=()=>({offset:{value:0},connect(){},disconnect(){},start(){},stop(){stops++;}});
  const context={currentTime:0,async resume(){},createBufferSource:node,createConstantSource:node,createMediaStreamDestination:()=>({stream:{getAudioTracks:()=>[track()]},disconnect(){}})};
  const pose={opening:0,width:0,closure:0,activity:'idle',rest:true},task={subject:'fixture',sha256:'archive'},config={runId:'fresh-capture',clientSha256:'reader',phrases:[{id:'phrase',audio:{sha256:'audio'},alignment:{sha256:'alignment'}}]};
  await assert.rejects(recordDiction({context,task,config,canvas:{captureStream:()=>({getVideoTracks:()=>[track()]})},player:{setHeadMotionState(){},setSpeechPose(){},render(){}},phrases:new Map([['phrase',{audio:{duration:1},compiled:{samplePose:()=>pose}}]]),status:{},nextFrame:async()=>{throw Error('Simulated missing animation callback');},upload:async data=>{uploads++;assert.equal(data.report.captureFailure.message,'Simulated missing animation callback');assert.equal(data.report.frames.length,1);assert.equal(data.report.visualAccepted,false);assert.match(data.media,/^data:video/);assert.equal(stops,4);throw Error('Partial capture retained then refused');}}),/Partial capture retained then refused/);
  assert.equal(uploads,1);
 }finally{names.forEach((n,i)=>{if(prior[i])Object.defineProperty(globalThis,n,prior[i]);else delete globalThis[n];});}
});
