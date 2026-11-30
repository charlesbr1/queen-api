import {pchipSample,pchipSlopes} from './mouth-bank-lower-lip.mjs';

export function upperLipLiftIOD(profile,opening,width){
 if(!Number.isFinite(opening)||!Number.isFinite(width))throw new TypeError('Finite opening and width required');
 const o=Math.max(0,Math.min(1,opening)),w=Math.max(-1,Math.min(1,width));
 const values=profile.valuesIOD.map(row=>pchipSample(profile.openings,row,pchipSlopes(profile.openings,row,0,0),o));
 return pchipSample(profile.widths,values,pchipSlopes(profile.widths,values,0,0),w);
}
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};

/** Lift both vermilion edges without moving rigid oral material. Retain half
 * the philtrum bridge and a positive inverse derivative across the cavity. */
export function upperLipLiftDelta(requested,x,live,outer,noseFloor){
 const radius=Math.max(0,1-4*x*x);
 return Math.max(0,Math.min(requested*radius*radius,.5*(live[1]-live[0]),.5*(outer[0]-noseFloor-.10)));
}
export function upperLipLiftPhotoY(y,live,outer,delta,noseFloor){
 const middle=(live[0]+live[1])*.5;
 if(delta<=0||y>=middle)return y;
 const inner=live[0]-delta,edge=outer[0]-delta;
 if(y>inner)return y+delta*(1-smooth(inner,middle,y));
 if(y>=edge)return y+delta;
 return y+delta*smooth(noseFloor+.10,edge,y);
}
export const UPPER_LIP_LIFT_GLSL=`
uniform float upperLipLift;
float upperLiftDelta(float x,vec2 live,vec2 outer){
 float radius=max(0.,1.-4.*x*x);
 return max(0.,min(upperLipLift*radius*radius,min(.5*(live.y-live.x),.5*(outer.x-noseFloor-.10))));
}
float upperLiftPhotoY(float y,vec2 live,vec2 outer,float delta){
 float middle=(live.x+live.y)*.5;
 if(delta<=0.||y>=middle)return y;
 float inner=live.x-delta,edge=outer.x-delta;
 if(y>inner)return y+delta*(1.-smoothstep(inner,middle,y));
 if(y>=edge)return y+delta;
 return y+delta*smoothstep(noseFloor+.10,edge,y);
}`;
