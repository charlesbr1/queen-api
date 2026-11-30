/** Generation and evaluation are successive phases. A reference already listed
 * in the run must not start a capture while its candidate is still generating.
 * This is an ordering guarantee, not a claim about the cause of frame gaps. */
export function capturePhase(state) {
 if(state.error)return 'failed';
 if(state.finished)return 'complete';
 if(!state.started)return 'waiting-start';
 if(typeof state.generationDone!=='boolean')throw Error('Explicit generation completion required before capture');
 return state.generationDone?'ready':'waiting-generation';
}
export function requireCaptureReady(state) {
 if(capturePhase(state)!=='ready')throw Error('Capture requires a started review and completed generation');
}

/** One queue for both reference and candidate tasks; preparation also waits for
 * generation. Terminal failures are inspected before any pending render. */
export async function runCaptureQueue({getState,prepare,render,onState,wait,now,timeoutMs}) {
 if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('Positive capture queue deadline required');
 const seen=new Set(),deadline=now()+timeoutMs;let prepared=false;
 while(now()<deadline){
  const state=await getState(),phase=capturePhase(state);onState(state,phase);
  if(phase==='failed'||phase==='complete')return state;
  if(phase==='ready'){
   if(!prepared){await prepare();prepared=true;}
   for(const task of state.tasks)if(!seen.has(task.key)){await render(task);seen.add(task.key);}
  }
  await wait(1000);
 }
 throw Error('Bounded review wait exhausted');
}
