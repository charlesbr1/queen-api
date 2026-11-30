import {pchipSample,pchipSlopes} from './mouth-bank-lower-lip.mjs';

/** Measured outer-lip residual, in interocular-distance units. The inner lip
 * and the dental plane keep their existing articulation. */
export function lowerLipThicknessIOD(profile,opening,width){
 if(!Number.isFinite(opening)||!Number.isFinite(width))throw new TypeError('Finite opening and width required');
 const o=Math.max(0,Math.min(1,opening)),w=Math.max(-1,Math.min(1,width));
 const values=profile.valuesIOD.map(row=>pchipSample(profile.openings,row,pchipSlopes(profile.openings,row,0,0),o));
 return pchipSample(profile.widths,values,pchipSlopes(profile.widths,values,0,0),w);
}

/** C1 inverse from the enlarged lip/adjacent skin back to the old surface. */
export function lowerLipThicknessPhotoY(y,inner,outer,delta,boundary=.72){
 if(delta===0||y<=inner)return y;
 const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
 const nextOuter=outer+delta;
 return y-delta*(y<nextOuter?smooth(inner,nextOuter,y):1-smooth(nextOuter,boundary,y));
}

export const LOWER_LIP_THICKNESS_GLSL=`
uniform float lowerLipThickness;
float lowerThicknessDelta(float x,vec2 live,vec2 outer){
 // Zero value and slope at both commissures; measured central amplitude.
 float radius=max(0.,1.-4.*x*x);
 float requested=lowerLipThickness*radius*radius;
 return clamp(requested,-.5*max(0.,outer.y-live.y),max(0.,min(.5*(outer.y-live.y),.25*(.72-outer.y))));
}
float lowerThicknessPhotoY(float y,float inner,float outer,float delta){
 if(delta==0.||y<=inner)return y;
 float nextOuter=outer+delta;
 return y-delta*(y<nextOuter?smoothstep(inner,nextOuter,y):1.-smoothstep(nextOuter,.72,y));
}`;
