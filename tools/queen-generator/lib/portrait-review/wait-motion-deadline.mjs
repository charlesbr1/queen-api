/** Wait for the same relative command deadline on visible rendering callbacks.
 * Callers supply the existing bounded nextMotionFrame; no timer fallback,
 * skipped commands, catch-up or altered validation threshold. */
export async function waitMotionDeadline({deadlineMs,now,nextFrame,maximumWaitMs=2000}){
 if(!Number.isFinite(deadlineMs)||deadlineMs<0||typeof now!=='function'||typeof nextFrame!=='function'||!Number.isFinite(maximumWaitMs)||maximumWaitMs<=0)throw Error('Invalid motion deadline');
 const waitStartedMs=now();if(!Number.isFinite(waitStartedMs)||waitStartedMs<0)throw Error('Invalid motion clock');
 let at=waitStartedMs;const callbacks=[];
 while(at<deadlineMs){const remaining=maximumWaitMs-(at-waitStartedMs);if(remaining<=0)throw Error('Motion deadline wait exceeded');await nextFrame(remaining);const next=now();if(!Number.isFinite(next)||next<at)throw Error('Motion clock moved backwards');if(next-waitStartedMs>maximumWaitMs)throw Error('Motion deadline wait exceeded after callback');at=next;callbacks.push(at);}
 return {kind:'raf-relative-command-deadline-v2',deadlineMs,waitStartedMs,wokeMs:at,callbacks};
}
