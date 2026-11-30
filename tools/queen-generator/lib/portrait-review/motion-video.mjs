/** Bound temporal capture evidence. Drawing every state does not prove that
 * an encoder retained every frame, or that the motion looks natural. */
export function motionSamples(plan){return plan.samples.filter(s=>s.group==='temporal'||s.id==='temporal-return-rest');}
export function validateMotionVideo(report,task,plan,renderReport){
 const expected=motionSamples(plan);
 if(report?.schema!=='queen.motion-video-evidence.v4'||report.runId!==task.runId||report.archiveSha256!==task.sha256||
    report.clientSha256!==task.clientSha256||report.capturePolicy!=='controls-only-no-pixel-readback-v1'||report.visualAccepted!==false||report.clock!=='performance.now'||
    !['video/webm;codecs=vp8','video/webm;codecs=vp9','video/webm','video/mp4'].includes(report.mimeType))
  throw Error('Motion video belongs to another run, archive or reader');
 if(!expected.length||!Array.isArray(report.frames)||report.frames.length!==expected.length||
    ![report.leadingHoldMs,report.trailingHoldMs].every(v=>Number.isFinite(v)&&v>=500&&v<=2000)||
    !Number.isFinite(report.encodedDurationMs)||report.encodedDurationMs<=0||report.encodedDurationMs>60000||
    !Number.isFinite(report.recordingDurationMs)||report.recordingDurationMs<=0||report.recordingDurationMs>60000)
  throw Error('Incomplete or unbounded motion recording');
 if(report.captureFailure)throw Error('Motion capture failed: '+String(report.captureFailure.message));
 for(const key of ['leading','trailing']){
  const h=report.holds?.[key];
  if(!h||![h.startedMs,h.firstFrameMs,h.lastFrameMs].every(Number.isFinite)||h.startedMs<0||h.firstFrameMs<h.startedMs||h.lastFrameMs-h.firstFrameMs<500||h.lastFrameMs-h.startedMs>2000||!Number.isSafeInteger(h.requestedFrames)||h.requestedFrames<2||h.requestedFrames>1000||Math.abs(h.lastFrameMs-h.startedMs-report[key+'HoldMs'])>1)
   throw Error('Motion hold must include 500 ms after its first rendered frame');
 }
 let maximumGapMs=0;
 for(const [i,f]of report.frames.entries()){
  if(f.id!==expected[i].id||!Number.isFinite(f.elapsedMs)||f.elapsedMs<0||!Number.isFinite(f.displayedMs)||f.displayedMs<=0||
     JSON.stringify(f.controls)!==JSON.stringify(expected[i].controls)||i&&f.elapsedMs<=report.frames[i-1].elapsedMs)
   throw Error('Invalid motion sample order or timing');
  if(i&&Math.abs(f.elapsedMs-report.frames[i-1].elapsedMs-report.frames[i-1].displayedMs)>1)
   throw Error('Motion display intervals differ');
  if(i<expected.length-1)maximumGapMs=Math.max(maximumGapMs,f.displayedMs);
  if(renderReport&&!/^[a-f0-9]{64}$/.test(renderReport.samples.find(s=>s.id===f.id)?.rgbaSha256??''))
   throw Error('Corresponding static rendered state is missing');
 }
 const first=report.frames[0],last=report.frames.at(-1);
 if(Math.abs(first.elapsedMs-report.leadingHoldMs)>200||last.displayedMs<report.trailingHoldMs||last.id!=='temporal-return-rest'||last.elapsedMs+last.displayedMs>report.recordingDurationMs+1)
  throw Error('Motion beginning or held neutral ending missing');
 if(first.elapsedMs<report.holds.leading.lastFrameMs||first.elapsedMs-report.holds.leading.lastFrameMs>200||report.holds.trailing.startedMs<last.elapsedMs||report.holds.trailing.lastFrameMs>last.elapsedMs+last.displayedMs+1)throw Error('Motion hold timestamps differ from the recorded sequence');
 // 40 ms is the prescribed sequence spacing. More than one missed interval
 // fails cadence; retain the clip as evidence rather than regenerating a pack.
 const timingPassed=maximumGapMs<=2*plan.frameSpacingMs,encodedDurationPassed=encodedMotionCoverage(report);
 const reason=!encodedDurationPassed?'short-motion-encoding':!timingPassed?'motion-display-interval':null;
 return {renderedSequenceComplete:true,encodedFramesIndependentlyVerified:false,exactPixelEquivalenceClaimed:false,staticStateCoverageVerified:Boolean(renderReport),
  renderedHoldTimingVerified:true,technicalMotionTimingPassed:timingPassed&&encodedDurationPassed,encodedDurationPassed,maximumDisplayIntervalMs:maximumGapMs,frames:report.frames.length,
  diagnosis:reason?{stage:'capture',reason,regenerateArchive:false}:null,visualAccepted:false};
}

/** The initial waiting interval cannot be subtracted from the endpoint. This
 * conservative clock check still does not certify decoded frame content. */
export function encodedMotionCoverage(report){
 const last=report.frames?.at(-1);return Number.isFinite(last?.elapsedMs)&&Number.isFinite(report.encodedDurationMs)&&report.encodedDurationMs>=last.elapsedMs;
}
