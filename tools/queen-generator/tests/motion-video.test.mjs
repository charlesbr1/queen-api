import {holdMotionFrame} from '../lib/portrait-review/hold-motion-frame.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {portraitReviewPlan} from '../lib/portrait-review/plan.mjs';
import {motionSamples,validateMotionVideo,encodedMotionCoverage} from '../lib/portrait-review/motion-video.mjs';
const task={runId:'new',sha256:'archive',clientSha256:'reader'},plan=portraitReviewPlan([]),hash='a'.repeat(64);
const valid=()=>({schema:'queen.motion-video-evidence.v4',capturePolicy:'controls-only-no-pixel-readback-v1',runId:task.runId,archiveSha256:task.sha256,clientSha256:task.clientSha256,visualAccepted:false,clock:'performance.now',mimeType:'video/webm',recordingDurationMs:3200,encodedDurationMs:3000,leadingHoldMs:500,trailingHoldMs:500,holds:{leading:{startedMs:0,firstFrameMs:0,lastFrameMs:500,requestedFrames:16},trailing:{startedMs:2580,firstFrameMs:2580,lastFrameMs:3080,requestedFrames:16}},frames:motionSamples(plan).map((s,i)=>({id:s.id,elapsedMs:500+i*40,displayedMs:i===51?540:40,controls:s.controls}))});
test('motion clip covers rapid combined controls, progressive blink and neutral return without claiming naturalness',()=>{
 const rows=motionSamples(plan);assert.equal(rows.length,52);assert.equal(rows.at(-1).id,'temporal-return-rest');assert.equal(rows[0].controls.blink,0);assert.equal(rows[25].controls.blink,1);assert.ok(rows[49].controls.blink<.01);
 const check=validateMotionVideo(valid(),task,plan);assert.equal(check.renderedSequenceComplete,true);assert.equal(check.technicalMotionTimingPassed,true);assert.equal(check.encodedFramesIndependentlyVerified,false);assert.equal(check.visualAccepted,false);
});
test('motion proof rejects wrong sources, truncated or reordered states and invented timings',()=>{
 for(const change of [r=>r.runId='old',r=>r.archiveSha256='x',r=>r.clientSha256='x',r=>r.visualAccepted=true,r=>r.clock='audio',r=>r.frames.pop(),r=>r.frames.shift(),r=>r.frames.reverse(),r=>r.frames[4].elapsedMs=NaN,r=>r.frames[4].displayedMs=0,r=>r.frames[4].displayedMs=80,r=>r.frames[4].controls={yaw:20},r=>r.leadingHoldMs=0,r=>r.trailingHoldMs=NaN,r=>r.encodedDurationMs=Infinity,r=>r.recordingDurationMs=1000,r=>r.recordingDurationMs=60001,r=>r.frames.at(-1).id='not-rest']){const r=valid();change(r);assert.throws(()=>validateMotionVideo(r,task,plan));}
});
test('motion control proof stays separate from static pixel evidence',()=>{
 const r=valid(),report={samples:r.frames.map(f=>({id:f.id,rgbaSha256:hash}))};
 const check=validateMotionVideo(r,task,plan,report);assert.equal(check.staticStateCoverageVerified,true);assert.equal(check.exactPixelEquivalenceClaimed,false);
 report.samples.splice(10,1);assert.throws(()=>validateMotionVideo(r,task,plan,report),/static rendered state/);
});
test('a complete slow sequence remains a capture refusal, without requesting archive regeneration',()=>{
 const r=valid();r.frames[3].displayedMs=140;for(let i=4;i<r.frames.length;i++)r.frames[i].elapsedMs+=100;r.recordingDurationMs+=100;for(const key of ['startedMs','firstFrameMs','lastFrameMs'])r.holds.trailing[key]+=100;
 const result=validateMotionVideo(r,task,plan);assert.equal(result.renderedSequenceComplete,true);assert.equal(result.technicalMotionTimingPassed,false);assert.equal(result.maximumDisplayIntervalMs,140);assert.equal(result.diagnosis.regenerateArchive,false);
});

test('an encoding shorter than the rendered motion is retained as a capture failure',()=>{const r=valid();r.encodedDurationMs=1674;const c=validateMotionVideo(r,task,plan);assert.equal(c.encodedDurationPassed,false);assert.equal(c.technicalMotionTimingPassed,false);assert.equal(c.diagnosis.reason,'short-motion-encoding');assert.equal(c.diagnosis.regenerateArchive,false);});


test('waiting for a delayed first animation callback cannot satisfy a neutral hold',async()=>{
 let clock=0,calls=0,draws=0;const h=await holdMotionFrame({now:()=>clock,nextFrame:async()=>{clock+=calls++===0?600:100;},draw:()=>draws++,requestFrame:()=>{}});
 assert.equal(h.firstFrameMs,600);assert.equal(h.lastFrameMs,1100);assert.equal(h.requestedFrames,6);assert.equal(draws,6);
});
test('a stalled animation callback exhausts the hold budget before drawing',async()=>{
 let clock=0,draws=0;await assert.rejects(()=>holdMotionFrame({now:()=>clock,nextFrame:async()=>{clock+=2100;},draw:()=>draws++,requestFrame:()=>{}}),/deadline/);assert.equal(draws,0);
});
test('a reported hold containing only initial wait is rejected',()=>{
 const r=valid();r.holds.trailing.firstFrameMs=r.holds.trailing.lastFrameMs;assert.throws(()=>validateMotionVideo(r,task,plan),/500 ms after/);
});
test('an encoding reaching the motion span but stopping before neutral is a capture failure',()=>{
 const r=valid();r.encodedDurationMs=r.frames.at(-1).elapsedMs-1;assert.ok(r.encodedDurationMs>r.frames.at(-1).elapsedMs-r.frames[0].elapsedMs);const c=validateMotionVideo(r,task,plan);assert.equal(c.technicalMotionTimingPassed,false);assert.equal(c.diagnosis.reason,'short-motion-encoding');assert.equal(c.diagnosis.regenerateArchive,false);
 assert.equal(encodedMotionCoverage({encodedDurationMs:2658.042,frames:[{elapsedMs:513.3999998569489},{elapsedMs:2829.899999856949}]}),false);
});
