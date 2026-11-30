import {waitMotionDeadline} from './wait-motion-deadline.mjs';
import {holdMotionFrame,nextMotionFrame} from './hold-motion-frame.mjs';
import {motionSamples} from './motion-video.mjs';
import {submitTimedMotionFrame} from './motion-submit-timing.mjs';
export function motionCapturePolicy(framesPerSecond=30,videoBitsPerSecond=100000*framesPerSecond){
 if(![30,60].includes(framesPerSecond))throw Error('Motion capture requires 30 or 60 frames per second');
 if(!Number.isSafeInteger(videoBitsPerSecond)||videoBitsPerSecond<100000*framesPerSecond||videoBitsPerSecond>8000000)throw Error('Motion bitrate must retain the default quality and stay within8Mb/s');
 return {framesPerSecond,videoBitsPerSecond,videoFramePolicy:`motion-controls-${framesPerSecond}hz-request-frame-v1`};
}
export function motionCaptureMime(codec,isSupported){
 if(!['auto','vp8','vp9'].includes(codec))throw Error('Unknown motion capture codec');
 const choices=codec==='auto'?['video/webm;codecs=vp8','video/webm;codecs=vp9','video/webm','video/mp4']:[`video/webm;codecs=${codec}`];
 const mimeType=choices.find(isSupported);
 if(!mimeType)throw Error('Requested motion capture codec unavailable: '+codec);
 return mimeType;
}
export function validateMotionCaptureDeclaration(report,policy){
 if(report.requestedCodec!==policy.codec||report.requestedCaptureFramesPerSecond!==policy.framesPerSecond||report.requestedVideoBitsPerSecond!==policy.videoBitsPerSecond||report.requestedControlPeriodMs!==policy.controlPeriodMs||report.videoFramePolicy!==policy.videoFramePolicy)
  throw Error('Motion recording capture policy differs from the bound request');
 if(policy.codec!=='auto'&&report.mimeType!==`video/webm;codecs=${policy.codec}`)throw Error('Motion recording codec differs from the bound request');
 return true;
}
/** Silent clip of the existing rapid head/oral/blink plan. Diction keeps its
 * separate audio clock and unmodified source recordings. */
export async function recordMotion({player,canvas,task,config,defaults,status,upload,codec='auto',framesPerSecond=30,videoBitsPerSecond}){
 const policy=motionCapturePolicy(framesPerSecond,videoBitsPerSecond);
 if(!canvas.captureStream||typeof MediaRecorder==='undefined')throw Error('Motion recording unavailable');
 const mimeType=motionCaptureMime(codec,type=>MediaRecorder.isTypeSupported(type));
 const samples=motionSamples(config.plan),stream=canvas.captureStream(policy.framesPerSecond),chunks=[],frames=[];
 let recorder,stopped,started,failure;
 try{
  recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:policy.videoBitsPerSecond});
  stopped=new Promise((resolve,reject)=>{recorder.onstop=resolve;recorder.onerror=e=>{failure=e.error??Error('Motion recording failed');reject(failure);};});
  stopped.catch(()=>{}); // A failed startup must not await a recorder that never started.
  recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
  status.textContent=task.subject+' · séquence rapide tête, bouche et clignement';
  player.setControls({...defaults,...samples[0].controls});player.render();recorder.start();started=performance.now();
 }catch(error){
  // Preserve the initiating exception, including when cleanup itself throws.
  try{if(recorder&&recorder.state!=='inactive')recorder.stop();}catch{}
  for(const track of stream.getTracks()){try{track.stop();}catch{}}
  throw error;
 }
 const hold=()=>holdMotionFrame({draw:()=>player.render(),requestFrame:()=>stream.getVideoTracks()[0].requestFrame?.(),now:()=>performance.now()-started,nextFrame:nextMotionFrame});
 let leadingHoldMs,trailingHoldMs,leadingHold,trailingHold,captureFailure;
 try{
  leadingHold=await hold();leadingHoldMs=leadingHold.lastFrameMs-leadingHold.startedMs;
  for(const sample of samples){
   if(failure)throw failure;if(performance.now()-started>60000)throw Error('Motion recording deadline exceeded');
   const captureTiming=submitTimedMotionFrame({player,controls:{...defaults,...sample.controls},requestFrame:()=>stream.getVideoTracks()[0].requestFrame?.(),now:()=>performance.now()-started});
   const at=performance.now()-started;if(frames.length)frames.at(-1).displayedMs=at-frames.at(-1).elapsedMs;
   // Do not synchronize GPU pixels or hash them during motion. Static captures
   // certify those states separately; the clip records actual display timing.
   frames.push({id:sample.id,elapsedMs:at,controls:sample.controls,captureTiming:{commandIndex:frames.length,...captureTiming,loggedAtMs:at}});
   // The prescribed period includes synchronous setControls/render work.
   // Waiting a full period after submission adds that cost a second time and
   // slows the same sequence. Overruns remain in the actual timestamps and
   // still fail the unchanged display-interval gate.
   frames.at(-1).schedulerDiagnostic={...await waitMotionDeadline({deadlineMs:captureTiming.controlsStartedMs+config.plan.frameSpacingMs,now:()=>performance.now()-started,nextFrame:nextMotionFrame}),visibility:document.visibilityState};
  }
  trailingHold=await hold();trailingHoldMs=trailingHold.lastFrameMs-trailingHold.startedMs;
  // Give the final requested frame a paint opportunity before stopping the track.
  await nextMotionFrame();
  frames.at(-1).displayedMs=performance.now()-started-frames.at(-1).elapsedMs;
 }catch(error){captureFailure={message:error.message};}finally{
  try{if(recorder.state!=='inactive')recorder.stop();await stopped;}finally{for(const track of stream.getTracks())track.stop();}
 }
 const recordingDurationMs=performance.now()-started,blob=new Blob(chunks,{type:mimeType});
 if(!blob.size||blob.size>8*1024*1024)throw Error('Empty or oversized motion recording');
 const encodedDurationMs=await new Promise((resolve,reject)=>{const video=document.createElement('video'),url=URL.createObjectURL(blob);const done=(error)=>{clearTimeout(timer);URL.revokeObjectURL(url);error?reject(error):resolve(video.duration*1000);};const timer=setTimeout(()=>done(Error('Motion metadata deadline exceeded')),15000);video.preload='metadata';video.onloadedmetadata=()=>done();video.onerror=()=>done(Error('Motion encoding unreadable'));video.src=url;});
 const media=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
 await upload({key:task.key,media,report:{schema:'queen.motion-video-evidence.v4',schedulerPolicy:'raf-relative-command-deadline-v2',capturePolicy:'controls-only-no-pixel-readback-v1',captureTimingPolicy:'public-motion-submit-wall-time-v1',runId:config.runId,archiveSha256:task.sha256,clientSha256:config.clientSha256,clock:'performance.now',mimeType,requestedCodec:codec,requestedCaptureFramesPerSecond:policy.framesPerSecond,requestedVideoBitsPerSecond:policy.videoBitsPerSecond,requestedControlPeriodMs:config.plan.frameSpacingMs,videoFramePolicy:policy.videoFramePolicy,recordingDurationMs,encodedDurationMs,leadingHoldMs,trailingHoldMs,holds:{leading:leadingHold,trailing:trailingHold},...(captureFailure?{captureFailure}:{}),frames,visualAccepted:false}});
}
