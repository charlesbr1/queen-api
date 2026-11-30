/** CPU wall-clock bounds of one public submission. These are neither GPU
 * timestamps nor an embedded identifier in the encoded video. */
export function submitTimedMotionFrame({player,controls,requestFrame,now}){
 const controlsStartedMs=now();player.setControls(controls);const controlsAppliedMs=now();
 player.render();const renderReturnedMs=now(),requestFrameInvokedMs=now();
 requestFrame();const requestFrameReturnedMs=now();
 return {controlsStartedMs,controlsAppliedMs,renderReturnedMs,requestFrameInvokedMs,requestFrameReturnedMs};
}

/** Additional evidence only: the existing motion cadence/coverage validator
 * remains unchanged and old reports retain their original recorded times. */
export function validateMotionSubmissionTimes(report){
 if(report.captureTimingPolicy===undefined)return {available:false,exactEncodedToDrawAssociation:false};
 if(report.captureTimingPolicy!=='public-motion-submit-wall-time-v1')throw Error('Unknown motion submission timing policy');
 for(const [i,row]of report.frames.entries()){
  const t=row.captureTiming,keys=['controlsStartedMs','controlsAppliedMs','renderReturnedMs','requestFrameInvokedMs','requestFrameReturnedMs','loggedAtMs'];
  if(!t||t.commandIndex!==i||t.loggedAtMs!==row.elapsedMs||keys.some((key,j)=>!Number.isFinite(t[key])||t[key]<0||j&&t[key]<t[keys[j-1]])||i&&t.controlsStartedMs<report.frames[i-1].elapsedMs)
   throw Error('Invalid motion submission timing bounds');
 }
 return {available:true,commands:report.frames.length,clock:'performance.now',elapsedMsDefinition:'after-render-and-requestFrame-unchanged',gpuTimingClaimed:false,exactEncodedToDrawAssociation:false};
}
