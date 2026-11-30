/** Rate-limit submissions to the encoded cadence, tolerating sub-millisecond
 * timestamp jitter. Late callbacks skip elapsed slots without catch-up bursts
 * or audio retiming. */
export function captureCadence(fps=30){
 if(!Number.isFinite(fps)||fps<=0||fps>60)throw Error('Bounded capture cadence required');
 const period=1000/fps,earlyToleranceMs=.5;let next;
 return {take(now){if(!Number.isFinite(now))throw Error('Finite capture clock required');next??=now;const lag=now-next,rounding=2*Number.EPSILON*Math.max(1,Math.abs(now),Math.abs(next));if(lag< -earlyToleranceMs-rounding)return false;next+=(Math.floor(Math.max(0,lag+earlyToleranceMs)/period)+1)*period;return true;}};
}
