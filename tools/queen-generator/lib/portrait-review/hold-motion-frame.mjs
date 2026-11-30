/** Hold time starts at the first rendered frame, never while waiting for it.
 * A delayed first animation callback must not consume the neutral ending. */
export async function holdMotionFrame({draw,requestFrame,now,nextFrame,minimumMs=500,maximumMs=2000}){
 const startedMs=now();let firstFrameMs,lastFrameMs,requestedFrames=0;
 do{
  const remaining=maximumMs-(now()-startedMs);if(remaining<=0)throw Error('Motion hold deadline exceeded');
  await nextFrame(remaining);
  if(now()-startedMs>maximumMs)throw Error('Motion hold deadline exceeded');
  draw();requestFrame();lastFrameMs=now();firstFrameMs??=lastFrameMs;requestedFrames++;
 }while(requestedFrames<2||lastFrameMs-firstFrameMs<minimumMs);
 return {startedMs,firstFrameMs,lastFrameMs,requestedFrames};
}
/** rAF can stop in an inactive browser surface; keep that wait bounded too. */
export function nextMotionFrame(maximumMs=2000){
 return new Promise((resolve,reject)=>{let timer;const id=requestAnimationFrame(()=>{clearTimeout(timer);resolve();});timer=setTimeout(()=>{cancelAnimationFrame(id);reject(Error('Motion animation callback deadline exceeded'));},maximumMs);});
}
