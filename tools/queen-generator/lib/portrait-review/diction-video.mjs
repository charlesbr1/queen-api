/** Continuous audio-clock proof. This certifies timing/coverage, never naturalness. */
export function validateDictionVideo(report, task, phrase) {
  if (report?.schema !== 'queen.diction-video-evidence.v1' || report.runId !== task.runId ||
      report.archiveSha256 !== task.sha256 || report.clientSha256 !== task.clientSha256 ||
      report.phrase !== phrase.id || report.audioSha256 !== phrase.audio.sha256 ||
      report.alignmentSha256 !== phrase.alignment.sha256 || report.visualAccepted !== false)
    throw Error('Diction video belongs to another recording, archive, reader or run');
  if(report.captureFailure)throw Error('Diction capture interrupted: '+String(report.captureFailure.message??'unknown capture failure'));
  const duration = phrase.pcm16kFrames / 16000;
  const outputClock=report.clock==='AudioContext.getOutputTimestamp',origin=report.audioOutputOrigin;
  if(outputClock&&(!origin||![origin.startedMs,origin.scheduledSeconds,origin.contextTime,origin.performanceTime,report.audioStartOffsetMs].every(Number.isFinite)||
      origin.performanceTime<=0||Math.abs(origin.performanceTime-origin.startedMs+(origin.scheduledSeconds-origin.contextTime)*1000-report.audioStartOffsetMs)>1e-6))
    throw Error('Diction audio output origin differs');
  if (!Number.isFinite(report.audioDuration) || Math.abs(report.audioDuration - duration) > .02 ||
      !Number.isFinite(report.recordingDuration) || report.recordingDuration < duration ||
      report.recordingDuration > duration + 2 || (!outputClock&&report.clock !== 'AudioContext.currentTime') ||
      !['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm','video/mp4'].includes(report.mimeType))
    throw Error('Diction video duration or clock differs');
  if (!Array.isArray(report.frames) || report.frames.length < 2 || report.frames.length > duration * 180 + 180)
    throw Error('Incomplete or unbounded diction video frames');
  let maximumGap = 0, excessiveGap = false;
  for (const [i, frame] of report.frames.entries()) {
    if (![frame.seconds,frame.elapsedMs,frame.opening,frame.width,frame.closure].every(Number.isFinite) ||
        frame.seconds < 0 || frame.seconds > duration + 1 || frame.elapsedMs < 0 ||
        (i && (frame.seconds < report.frames[i-1].seconds || frame.elapsedMs <= report.frames[i-1].elapsedMs)))
      throw Error('Invalid diction audio-clock sample');
    if (i) {
      const stamp=frame.audioOutputTimestamp;
      if(outputClock&&(!stamp||![stamp.contextTime,stamp.performanceTime].every(Number.isFinite)||stamp.performanceTime<=0||
          Math.abs(frame.seconds-Math.max(0,stamp.contextTime-origin.scheduledSeconds))>1e-9))
        throw Error('Diction frame differs from the audio output clock');
      const previous=report.frames[i-1].seconds,gap=frame.seconds-previous;
      maximumGap=Math.max(maximumGap,gap);
      // Subtracting independently rounded double timestamps can put an exact
      // 200ms interval a few ULPs above .2. Account only for those operand ULPs;
      // retain the raw interval, the .2s gate and every resolved timing failure.
      const rounding=2*Number.EPSILON*Math.max(1,Math.abs(frame.seconds),Math.abs(previous));
      if(gap-.2>rounding)excessiveGap=true;
    }
  }
  if (report.frames[0].seconds > .1 || report.frames.at(-1).seconds < duration ||
      (report.frames.at(-1).activity !== 'idle' || report.frames.at(-1).rest !== true)) throw Error('Diction beginning or neutral ending missing');
  // A complete but slow clip is a recorded technical failure, not malformed
  // evidence. Keep the ten-per-second gate and allow the remaining phrases to
  // be captured; an empty/truncated clip still fails the coverage checks above.
  const sufficientSamples=report.frames.length>=duration*10;
  const timingPassed=sufficientSamples&&!excessiveGap;
  return {continuousCoverage: true, technicalTimingPassed: timingPassed,
    diagnosis: timingPassed ? null : {stage:'capture',reason:sufficientSamples?'audio-clock-sample-gap':'insufficient-audio-clock-samples',regenerateArchive:false},
    maximumAudioClockGapMs: maximumGap * 1000, frames: report.frames.length,
    phrase: phrase.id, visualAccepted: false};
}
