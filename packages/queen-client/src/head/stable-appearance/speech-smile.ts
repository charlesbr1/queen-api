import type { QueensSpeechPose } from '../../buddy/speech/speech-pose.js';
const finite=(v:unknown):number=>Number.isFinite(Number(v))?Number(v):0;
const clamp=(v:number):number=>Math.max(0,Math.min(1,v));
const smooth=(v:number):number=>{const t=clamp(v);return t*t*(3-2*t);};
/** An authored smile remains present during speech. Rounding temporarily owns
 * the lips; seals and rest recover the same smile without a playback latch.
 * These gains never change opening, closure, timing, or negative attitudes.
 */
export function stableSpeechSmileGains(pose:Readonly<QueensSpeechPose>, output={width:1,corners:1}):Readonly<{width:number;corners:number}>{
 if(pose.rest){output.width=1;output.corners=1;return output;}
 const live=1-clamp(finite(pose.closure));
 const round=smooth(Math.max(0,-finite(pose.width))*live/.30);
 const opening=smooth(Math.max(0,finite(pose.opening))*live/.65);
 output.width=(1-round)*(1-.35*opening);output.corners=(1-round)*(1-.25*opening);return output;
}
export function blendStableSpeechSmileHead(head:ArrayLike<unknown>,pose:Readonly<QueensSpeechPose>, output:Float64Array=new Float64Array(19), gains={width:1,corners:1}):ArrayLike<unknown>{
 if(pose.rest||(finite(head[8])<=0&&finite(head[9])<=0&&finite(head[17])<=0&&finite(head[18])<=0))return head;
 const gain=stableSpeechSmileGains(pose,gains),next=output;
 for(let i=0;i<19;i++)next[i]=finite(head[i]);
 if(next[8]!>0)next[8]=next[8]!*gain.width;
 if(next[9]!>0)next[9]=next[9]!*gain.corners;
 if(next[17]!>0)next[17]=next[17]!*gain.corners;
 if(next[18]!>0)next[18]=next[18]!*gain.corners;
 return next;
}
