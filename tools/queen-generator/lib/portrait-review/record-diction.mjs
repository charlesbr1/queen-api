import {captureCadence} from './capture-cadence.mjs';
import {nextCaptureFrame} from './next-capture-frame.mjs';
import {drawTimedDictionFrame} from './diction-frame-timing.mjs';
export function dictionCapturePolicy(framesPerSecond=30,videoBitsPerSecond=100000*framesPerSecond){
  if(![30,60].includes(framesPerSecond))throw Error('Diction capture requires 30 or 60 frames per second');
  if(!Number.isSafeInteger(videoBitsPerSecond)||videoBitsPerSecond<100000*framesPerSecond||videoBitsPerSecond>8000000)throw Error('Diction bitrate must retain the default quality and stay within8Mb/s');
  return {framesPerSecond,videoBitsPerSecond,videoFramePolicy:`audio-clock-${framesPerSecond}hz-explicit-frame-v1`};
}
export function dictionCaptureMime(codec,isSupported){
  if(!['auto','vp8','vp9'].includes(codec))throw Error('Unknown diction capture codec');
  const choices=codec==='auto'?['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm','video/mp4']:[`video/webm;codecs=${codec},opus`];
  const mime=choices.find(isSupported);
  if(!mime)throw Error('Requested diction capture codec unavailable: '+codec);
  return mime;
}
/** Capture unmodified recordings and the V1 public renderer on the same audio clock. */
export async function recordDiction({player,canvas,task,config,phrases,context,status,upload,nextFrame=nextCaptureFrame,framesPerSecond=30,codec='auto',videoBitsPerSecond}) {
  const policy=dictionCapturePolicy(framesPerSecond,videoBitsPerSecond);
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') throw Error('Continuous browser recording unavailable');
  await context.resume();
  const outputClock=typeof context.getOutputTimestamp==='function'&&context.destination;
  const mimeType=dictionCaptureMime(codec,type=>MediaRecorder.isTypeSupported(type));
  for (const row of config.phrases) {
    status.textContent = task.subject + ' · lecture continue · ' + row.id;
    const {audio,compiled} = phrases.get(row.id);
    const destination = context.createMediaStreamDestination(),source = context.createBufferSource();
    source.buffer = audio; source.connect(destination);
    // Keep a zero-valued source connected until the recorder has drained, so
    // the captured audio track includes the same pre-roll and silent ending.
    const silence=context.createConstantSource();silence.offset.value=0;silence.connect(destination);silence.start();
    if(outputClock){
      // Keep the output clock active without playing the capture through the speakers.
      silence.connect(context.destination);
      try{
        let stamp=context.getOutputTimestamp();
        for(let i=0;i<20&&!(stamp.performanceTime>0);i++){
          await nextFrame(2000);
          stamp=context.getOutputTimestamp();
        }
        if(!(stamp.performanceTime>0))throw Error('Audio output clock unavailable');
      }catch(error){
        source.disconnect();silence.stop();silence.disconnect();destination.disconnect();
        for(const track of destination.stream.getAudioTracks())track.stop();
        throw error;
      }
    }
    const video = canvas.captureStream(0),stream = new MediaStream([...video.getVideoTracks(),...destination.stream.getAudioTracks()]);
    const videoTrack=video.getVideoTracks()[0];
    if(typeof videoTrack?.requestFrame!=='function'){for(const track of stream.getTracks())track.stop();source.disconnect();silence.stop();silence.disconnect();destination.disconnect();throw Error('Explicit video frame capture unavailable');}
    const cadence=captureCadence(policy.framesPerSecond);
    const recorder = new MediaRecorder(stream,{mimeType,videoBitsPerSecond:policy.videoBitsPerSecond,audioBitsPerSecond:96000});
    const chunks=[],frames=[];let recordingError;
    const stopped=new Promise((resolve,reject)=>{recorder.onstop=resolve;recorder.onerror=e=>{recordingError=e.error??Error('Recording failed');reject(recordingError);};});
    stopped.catch(()=>{}); // Awaited during cleanup; do not leak an early recorder rejection.
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    player.setHeadMotionState(new Float64Array(19));
    const draw=seconds=>drawTimedDictionFrame({seconds,compiled,player,now:()=>performance.now()});
    const initial=draw(0).pose;recorder.start();videoTrack.requestFrame();
    const started=performance.now(),recordingClockStart=context.currentTime,scheduled=recordingClockStart+.08;
    const initialOutput=outputClock?context.getOutputTimestamp():null;
    const audioStartOffsetMs=initialOutput?
      initialOutput.performanceTime-started+(scheduled-initialOutput.contextTime)*1000:
      (scheduled-recordingClockStart)*1000;
    frames.push({seconds:0,elapsedMs:0,opening:initial.opening,width:initial.width,closure:initial.closure??0,activity:initial.activity,rest:initial.rest});
    source.start(scheduled);
    let captureFailure;
    try {
      while ((outputClock?context.getOutputTimestamp().contextTime:context.currentTime)<scheduled+audio.duration+.25) {
        const waitStarted=performance.now(),remaining=(audio.duration+3)*1000-(waitStarted-started);
        await nextFrame(Math.min(2000,remaining));const callbackAt=performance.now();
        if(performance.now()-started>(audio.duration+3)*1000)throw Error('Continuous audio clock stalled');
        if(!cadence.take(callbackAt))continue;
        const output=outputClock?context.getOutputTimestamp():null;
        const seconds=Math.max(0,(output?.contextTime??context.currentTime)-scheduled),{pose,timing}=draw(seconds);videoTrack.requestFrame();
        frames.push({seconds,elapsedMs:performance.now()-started,opening:pose.opening,width:pose.width,closure:pose.closure??0,activity:pose.activity,rest:pose.rest,
          ...(output?{audioOutputTimestamp:output}:{}),captureTiming:{...timing,animationWaitMs:callbackAt-waitStarted,visibility:document.visibilityState}});
        if(recordingError)throw recordingError;
      }
      // Let the final explicit frame reach a paint before closing its track.
      // The original audio and the neutral ending have already completed.
      await nextFrame(2000);
    } catch(error) {captureFailure={message:error.message};} finally {
      source.stop();source.disconnect();
      if(recorder.state!=='inactive')recorder.stop();
      await stopped;silence.stop();silence.disconnect();
      for(const track of stream.getTracks())track.stop();destination.disconnect();
    }
    const recordingDuration=(performance.now()-started)/1000;
    const blob=new Blob(chunks,{type:mimeType});
    if(blob.size===0||blob.size>8*1024*1024)throw Error('Empty or oversized continuous recording');
    const media=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
    const report={schema:'queen.diction-video-evidence.v1',runId:config.runId,archiveSha256:task.sha256,
      clientSha256:config.clientSha256,phrase:row.id,audioSha256:row.audio.sha256,alignmentSha256:row.alignment.sha256,
      audioDuration:audio.duration,recordingDuration,audioStartOffsetMs,clock:outputClock?'AudioContext.getOutputTimestamp':'AudioContext.currentTime',
      ...(initialOutput?{audioOutputOrigin:{startedMs:started,scheduledSeconds:scheduled,...initialOutput}}:{}),
      captureTimingPolicy:'public-draw-wall-time-v1',videoFramePolicy:policy.videoFramePolicy,mimeType,requestedCodec:codec,requestedVideoBitsPerSecond:policy.videoBitsPerSecond,frames,...(captureFailure?{captureFailure}:{}),visualAccepted:false};
    await upload({key:task.key,report,media});
  }
}
