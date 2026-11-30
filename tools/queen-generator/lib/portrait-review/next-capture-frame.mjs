/** Bound an animation callback wait even when the page stops refreshing.
 * A late callback cannot resurrect a failed capture. Timers are injectable for
 * tests; this observes no process, hardware resource or renderer internals. */
export function nextCaptureFrame(maximumMs=2000,{request=requestAnimationFrame,cancel=cancelAnimationFrame,schedule=setTimeout,unschedule=clearTimeout}={}) {
 if(!Number.isFinite(maximumMs)||maximumMs<=0)throw Error('Positive capture frame deadline required');
 return new Promise((resolve,reject)=>{
  let id,settled=false;
  const timer=schedule(()=>{if(settled)return;settled=true;if(id!==undefined)cancel(id);reject(Error('Capture animation callback deadline exceeded'));},maximumMs);
  try{id=request(()=>{if(settled)return;settled=true;unschedule(timer);resolve();});}
  catch(error){settled=true;unschedule(timer);reject(error);}
 });
}
