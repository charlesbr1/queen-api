import test from 'node:test';import assert from 'node:assert/strict';
import {validateDictionVideo} from '../lib/portrait-review/diction-video.mjs';
const task={runId:'fresh',sha256:'a',clientSha256:'b'},phrase={id:'bilabiales',pcm16kFrames:16000,audio:{sha256:'c'},alignment:{sha256:'d'}};
const valid=()=>({schema:'queen.diction-video-evidence.v1',runId:'fresh',archiveSha256:'a',clientSha256:'b',phrase:'bilabiales',audioSha256:'c',alignmentSha256:'d',visualAccepted:false,audioDuration:1,recordingDuration:1.25,clock:'AudioContext.currentTime',mimeType:'video/webm',frames:Array.from({length:31},(_,i)=>({seconds:i*.04,elapsedMs:i*40,opening:.3,width:0,closure:0,activity:i===30?'idle':'speaking',rest:i===30}))});
test('full audio coverage and neutral ending never grant a perceptual pass',()=>{const r=validateDictionVideo(valid(),task,phrase);assert.equal(r.continuousCoverage,true);assert.equal(r.technicalTimingPassed,true);assert.equal(r.visualAccepted,false);});
test('changed sources, gaps in beginning/end and false neutral endings are rejected',()=>{
 for(const change of [r=>r.runId='old',r=>r.audioSha256='x',r=>r.alignmentSha256='x',r=>r.archiveSha256='x',r=>r.clientSha256='x',r=>r.frames=r.frames.slice(5),r=>r.frames=r.frames.slice(0,10),r=>r.frames.at(-1).rest=false,r=>r.frames[4].elapsedMs=NaN,r=>r.frames[4].seconds=-1,r=>r.frames.reverse(),r=>r.recordingDuration=10,r=>r.visualAccepted=true]){const r=valid();change(r);assert.throws(()=>validateDictionVideo(r,task,phrase));}
});
test('poor actual cadence is retained as a technical failure without speeding up audio',()=>{const r=valid();r.frames.splice(4,7);const check=validateDictionVideo(r,task,phrase);assert.equal(check.continuousCoverage,true);assert.equal(check.technicalTimingPassed,false);assert.ok(check.maximumAudioClockGapMs>200);});

test('a slow complete clip retains the unchanged gate and lets independent phrases be captured',()=>{
 const r=valid();r.frames=r.frames.filter((_,i)=>i%5===0);
 const check=validateDictionVideo(r,task,phrase);
 assert.equal(check.continuousCoverage,true);assert.equal(check.technicalTimingPassed,false);
 assert.equal(check.diagnosis.reason,'insufficient-audio-clock-samples');assert.equal(check.visualAccepted,false);
 assert.equal(check.diagnosis.regenerateArchive,false);
 r.frames=r.frames.slice(0,-1);assert.throws(()=>validateDictionVideo(r,task,phrase),/ending/);
});

test('a recorded capture interruption cannot pass even with apparently complete samples',()=>{
 const r=valid();r.captureFailure={message:'Capture animation callback deadline exceeded'};assert.throws(()=>validateDictionVideo(r,task,phrase),/Diction capture interrupted/);
});

test('the exact 200ms boundary ignores only subtraction roundoff, never a resolved excess',()=>{
 const r=valid();r.frames=r.frames.filter(f=>f.seconds<=.6||f.seconds>=.8);
 assert.ok(.8-.6>.2); // The mathematically exact boundary rounds upwards.
 const exact=validateDictionVideo(r,task,phrase);assert.equal(exact.technicalTimingPassed,true);assert.ok(exact.maximumAudioClockGapMs>200);assert.equal(exact.visualAccepted,false);
 r.frames.find(f=>f.seconds===.8).seconds+=1e-9;
 const failed=validateDictionVideo(r,task,phrase);assert.equal(failed.technicalTimingPassed,false);assert.ok(failed.maximumAudioClockGapMs>200);assert.equal(failed.diagnosis.reason,'audio-clock-sample-gap');
});
