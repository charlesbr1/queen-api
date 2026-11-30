import test from 'node:test';import assert from 'node:assert/strict';
import {submitTimedMotionFrame,validateMotionSubmissionTimes} from '../lib/portrait-review/motion-submit-timing.mjs';
import {motionSamples,validateMotionVideo} from '../lib/portrait-review/motion-video.mjs';import {portraitReviewPlan} from '../lib/portrait-review/plan.mjs';

test('submission bounds isolate control, render and request delays without altering the passed controls',()=>{
 let clock=400;const controls={yaw:.5,speechOpening:.4},calls=[];
 const times=submitTimedMotionFrame({controls,now:()=>clock,player:{setControls(value){assert.equal(value,controls);calls.push('controls');clock+=2;},render(){calls.push('render');clock+=8;}},requestFrame(){calls.push('request');clock+=1;}});
 assert.deepEqual(calls,['controls','render','request']);assert.deepEqual(times,{controlsStartedMs:400,controlsAppliedMs:402,renderReturnedMs:410,requestFrameInvokedMs:410,requestFrameReturnedMs:411});
 const report={captureTimingPolicy:'public-motion-submit-wall-time-v1',frames:[{elapsedMs:411,captureTiming:{commandIndex:0,...times,loggedAtMs:411}}]};
 assert.equal(validateMotionSubmissionTimes(report).available,true);assert.equal(validateMotionSubmissionTimes(report).exactEncodedToDrawAssociation,false);
 for(const change of [r=>r.frames[0].captureTiming.controlsStartedMs=NaN,r=>r.frames[0].captureTiming.renderReturnedMs=401,r=>r.frames[0].captureTiming.commandIndex=1,r=>r.frames[0].captureTiming.loggedAtMs=410]){const invalid=structuredClone(report);change(invalid);assert.throws(()=>validateMotionSubmissionTimes(invalid),/bounds/);}
});
test('legacy timing facts remain available unchanged, without invented submission bounds',()=>{
 assert.deepEqual(validateMotionSubmissionTimes({frames:[{elapsedMs:649}]}),{available:false,exactEncodedToDrawAssociation:false});
});
test('additional submission timestamps cannot turn an existing cadence refusal into a pass',()=>{
 const plan=portraitReviewPlan([]),task={runId:'new',sha256:'archive',clientSha256:'reader'};
 const frames=motionSamples(plan).map((s,i)=>({id:s.id,controls:s.controls,elapsedMs:500+i*40+(i>=4?100:0),displayedMs:i===3?140:i===51?540:40}));
 for(const [i,f]of frames.entries())f.captureTiming={commandIndex:i,controlsStartedMs:f.elapsedMs-2,controlsAppliedMs:f.elapsedMs-1,renderReturnedMs:f.elapsedMs-.5,requestFrameInvokedMs:f.elapsedMs-.5,requestFrameReturnedMs:f.elapsedMs,loggedAtMs:f.elapsedMs};
 const report={schema:'queen.motion-video-evidence.v4',capturePolicy:'controls-only-no-pixel-readback-v1',captureTimingPolicy:'public-motion-submit-wall-time-v1',runId:task.runId,archiveSha256:task.sha256,clientSha256:task.clientSha256,visualAccepted:false,clock:'performance.now',mimeType:'video/webm',recordingDurationMs:3300,encodedDurationMs:3100,leadingHoldMs:500,trailingHoldMs:500,holds:{leading:{startedMs:0,firstFrameMs:0,lastFrameMs:500,requestedFrames:16},trailing:{startedMs:2680,firstFrameMs:2680,lastFrameMs:3180,requestedFrames:16}},frames};
 assert.equal(validateMotionSubmissionTimes(report).available,true);assert.equal(validateMotionVideo(report,task,plan).technicalMotionTimingPassed,false);assert.equal(validateMotionVideo(report,task,plan).maximumDisplayIntervalMs,140);
});
