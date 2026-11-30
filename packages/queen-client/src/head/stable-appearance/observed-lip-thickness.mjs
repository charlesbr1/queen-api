import {pchipSample,pchipSlopes} from './mouth-bank-lower-lip.mjs';
export const OBSERVED_LIP_PROFILE_X=Object.freeze([-.4,-.3,-.2,-.1,0,.1,.2,.3,.4]);
export const OBSERVED_LIP_PROFILE_KIND='observed-lip-thickness-profile-v2';
export const OBSERVED_LIP_CONTOUR_KIND='observed-lip-contour-profile-v3';
export const OBSERVED_LIP_CONTOUR_X=Object.freeze(Array.from({length:33},(_,i)=>(i-16)/40));
export const OBSERVED_LIP_SHAPE_KIND='observed-lip-shape-profile-v4';
export const OBSERVED_LIP_REGISTERED_SHAPE_KIND='observed-lip-registered-shape-profile-v5';
export const OBSERVED_LIP_MATERIAL_PROFILE_KIND='observed-lip-material-profile-v6';
export const isObservedLipMaterialProfile=data=>data?.kind===OBSERVED_LIP_MATERIAL_PROFILE_KIND;
export const isObservedLipShape=data=>[OBSERVED_LIP_SHAPE_KIND,OBSERVED_LIP_REGISTERED_SHAPE_KIND,OBSERVED_LIP_MATERIAL_PROFILE_KIND].includes(data?.kind);
export const isObservedLipProfile=data=>[OBSERVED_LIP_PROFILE_KIND,OBSERVED_LIP_CONTOUR_KIND,OBSERVED_LIP_SHAPE_KIND,OBSERVED_LIP_REGISTERED_SHAPE_KIND,OBSERVED_LIP_MATERIAL_PROFILE_KIND].includes(data?.kind);
/** Both branches are measured in the SAME reference addresses as their atlas.
 * The measured physical contact is independent of the texture's inner datum. */
export function observedLipMaterialCoordinates(reference,closedContact){
 if(!Array.isArray(reference?.frame)||!Array.isArray(reference?.outer20)||reference.outer20.length!==20||closedContact?.observations?.length!==3)throw Error('Bound material reference and physical contact required');
 const lower=[reference.outer20[0],...reference.outer20.slice(11).toReversed(),reference.outer20[10]];
 return {kind:'reference-outer-lip-charts-v1',referenceFrame:[...reference.frame],upperX:reference.outer20.slice(0,11).map(p=>p[0]),lowerX:lower.map(p=>p[0]),closedContactBindings:closedContact.observations.map(o=>({width:o.width,sourceRgbSha256:o.sourceRgbSha256,nativeSha256:o.nativeSha256,evidenceSha256:o.evidenceSha256,reviewSha256:o.reviewSha256}))};
}
const spatial=isObservedLipProfile;
function sampleGrid(table,opening,width){const values=table.map(row=>pchipSample([0,.5,1],row,pchipSlopes([0,.5,1],row,0,0),Math.max(0,Math.min(1,opening))));return pchipSample([-1,0,1],values,pchipSlopes([-1,0,1],values,0,0),Math.max(-1,Math.min(1,width)));}
/** Subject measurements, independent of enamel and aperture size. The legacy
 * scalar contract stays exact; spatial profiles also retain the photographed Cupid's bow
 * and left/right thickness differences instead of spreading the centre value. */
export function observedLipThicknessAt(data,opening,width,x=0){
 if(!data)return [0,0];
 if(![opening,width,x].every(Number.isFinite))throw Error('Finite lip sample required');
 const sample=table=>sampleGrid(table,opening,width);
 return [data.upperIOD,data.lowerIOD].map(table=>{
  if(!spatial(data))return sample(table);
  const values=data.x.map((_,i)=>sample(table.map(row=>row.map(profile=>profile[i]))));
  return pchipSample(data.x,values,pchipSlopes(data.x,values,0,0),x);
 });
}
/** C1 knots in the live mouth frame. The dense contract resolves off-centre
 * Cupid notches; v2 retains its original nine samples. No aesthetic offset. */
export function observedLipProfileKnots(data,opening,width,scale,out=new Float32Array(4*(data?.x?.length??0))){
 if(!spatial(data)||![opening,width,scale].every(Number.isFinite)||scale<=0||out.length<4*data.x.length)throw Error('Invalid spatial lip profile');
 const values=data.x.map((_,i)=>[data.upperIOD,data.lowerIOD].map(table=>sampleGrid(table.map(row=>row.map(profile=>profile[i])),opening,width)));
 const slopes=[0,1].map(k=>pchipSlopes(data.x,values.map(v=>v[k]),0,0));
 out.fill(0);
 for(let i=0;i<data.x.length;i++)out.set([values[i][0]*scale,values[i][1]*scale,slopes[0][i]*scale,slopes[1][i]*scale],4*i);
 return out;
}
export function validateObservedLipThickness(data,bank){
 if(data===undefined)return;
 const isSpatial=spatial(data),keys=['kind','referenceRgbSha256','sourceBindings','upperIOD','lowerIOD',...(isSpatial?['x']:[]),...(isObservedLipShape(data)?['upperInnerOffsetIOD']:[]),...(isObservedLipMaterialProfile(data)?['materialCoordinates']:[])];
 if(!data||Object.keys(data).sort().join()!==keys.sort().join()||!['observed-lip-thickness-v1',OBSERVED_LIP_PROFILE_KIND,OBSERVED_LIP_CONTOUR_KIND,OBSERVED_LIP_SHAPE_KIND,OBSERVED_LIP_REGISTERED_SHAPE_KIND,OBSERVED_LIP_MATERIAL_PROFILE_KIND].includes(data.kind)||!bank.observedOralCalibration||data.referenceRgbSha256!==bank.referenceRgbSha256||JSON.stringify(data.sourceBindings)!==JSON.stringify(bank.observedOralCalibration.sourceBindings))throw Error('Unbound observed lip thickness');
 const expectedX=data.kind===OBSERVED_LIP_PROFILE_KIND?OBSERVED_LIP_PROFILE_X:OBSERVED_LIP_CONTOUR_X;
 if(isSpatial&&JSON.stringify(data.x)!==JSON.stringify(expectedX))throw Error('Invalid spatial lip sample locations');
 const valid=v=>Number.isFinite(v)&&v>0&&v<=.4;
 for(const key of ['upperIOD','lowerIOD'])if(!Array.isArray(data[key])||data[key].length!==3||data[key].some(r=>!Array.isArray(r)||r.length!==3||r.some(v=>isSpatial?(!Array.isArray(v)||v.length!==expectedX.length||!v.every(valid)):!valid(v))))throw Error('Unobservable lip thickness samples');
 if(isObservedLipShape(data)){const t=data.upperInnerOffsetIOD;if(!Array.isArray(t)||t.length!==3||t.some(r=>!Array.isArray(r)||r.length!==3||r.some(v=>!Array.isArray(v)||v.length!==33||v[16]!==0||v.some(q=>!Number.isFinite(q)||Math.abs(q)>.4))))throw Error('Unobservable inner lip shape');}
 if(isObservedLipMaterialProfile(data)){
  const c=data.materialCoordinates,expected=observedLipMaterialCoordinates(bank.anchors?.[0]?.reference,bank.observedClosedContact);
  if(!c||Object.keys(c).sort().join()!==Object.keys(expected).sort().join()||JSON.stringify(c)!==JSON.stringify(expected)||data.sourceBindings.length!==9)throw Error('Unbound material lip coordinates');
  for(const xs of [c.upperX,c.lowerX])if(xs.length!==11||xs.some((x,i)=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>.72||(i&&x<=xs[i-1]))||xs[0]>=data.x[0]||xs.at(-1)<=data.x.at(-1))throw Error('Invalid measured lip profile support');
 }
}
/** Spatial samples already contain their measured taper. Keep their support
 * intact; only the unmeasured strip from the last knot to the corner fades.
 * Applying the legacy central bell a second time erased lateral lip lobes. */
export function observedLipInfluence(x,isSpatial=false){
 if(!Number.isFinite(x))throw Error('Finite lip coordinate required');
 if(!isSpatial)return Math.max(0,1-4*x*x)**2;
 const t=Math.max(0,Math.min(1,(Math.abs(x)-OBSERVED_LIP_PROFILE_X.at(-1))/(.5-OBSERVED_LIP_PROFILE_X.at(-1))));
 return 1-t*t*(3-2*t);
}

/** The inner photo profile lets the reader transfer the OUTER shape instead
 * of adding the live aperture's curvature to photographed thickness. The
 * central thickness and every inner/dental coordinate remain unchanged. A
 * flatter live aperture cannot erase the independently measured vermilion. */
export function observedUpperInnerKnots(data,opening,width,scale,out=new Float32Array(66)){
 if(!isObservedLipShape(data)||out.length!==66||![opening,width,scale].every(Number.isFinite)||scale<=0)throw Error('Invalid inner lip shape');
 const values=data.x.map((_,i)=>sampleGrid(data.upperInnerOffsetIOD.map(row=>row.map(profile=>profile[i])),opening,width));
 const slopes=pchipSlopes(data.x,values,0,0);
 for(let i=0;i<33;i++)out.set([values[i]*scale,slopes[i]*scale],2*i);return out;
}
export function observedUpperShapeThickness(thickness,liveInner,liveCentre,photoInnerOffset){
 if(![thickness,liveInner,liveCentre,photoInnerOffset].every(Number.isFinite))throw Error('Finite outer contour transfer required');
 return thickness+Math.max(0,(liveInner-liveCentre)-photoInnerOffset);
}

/** Monotone inverse with unit derivative at both ends, even when a thin
 * projected band must recover a much thicker photographed vermilion. */
export function monotoneLipInverse(y,x0,x1,y0,y1){
 if(y<=x0)return y0;if(y>=x1)return y1;
 const t=(y-x0)/(x1-x0),s=(y1-y0)/(x1-x0),u=t*(1-t);
 return y0+(y1-y0)*(s*t*t+u)/(s+(2-2*s)*u);
}
/** CPU counterpart used to verify composition with the unchanged V1 volume
 * map. A calibrated outer edge moves; every point in the cavity is identity. */
export function observedLipPhotoY(y,live,outer,delta,noseFloor){
 const next=outer.map((v,i)=>v+delta[i]);
 if(y<live[0]&&delta[0]!==0){const edge=noseFloor+.10;if(y<=edge)return y;return y<next[0]?monotoneLipInverse(y,edge,next[0],edge,outer[0]):monotoneLipInverse(y,next[0],live[0],outer[0],live[0]);}
 if(y>live[1]&&delta[1]!==0){if(y>=.72)return y;return y<next[1]?monotoneLipInverse(y,live[1],next[1],live[1],outer[1]):monotoneLipInverse(y,next[1],.72,outer[1],.72);}
 return y;
}
export const OBSERVED_LIP_THICKNESS_GLSL=`
uniform vec2 observedLipThickness;
uniform float observedLipBlend;
uniform bool observedLipProfileEnabled;
uniform vec4 observedLipProfileKnots[33];
uniform int observedLipProfileCount;
uniform bool observedLipShapeEnabled;
uniform bool observedLipRegistrationEnabled;
uniform vec2 observedUpperInnerKnots[33];
vec2 observedLipTarget(float x){
 if(!observedLipProfileEnabled)return observedLipThickness;
 x=clamp(x,-.4,.4);
 float step=.8/float(observedLipProfileCount-1);
 int i=min(observedLipProfileCount-2,int(floor((x+.4)/step)));
 vec4 a=observedLipProfileKnots[i],b=observedLipProfileKnots[i+1];
 float t=clamp((x-(-.4+step*float(i)))/step,0.,1.),t2=t*t,t3=t2*t;
 return clamp((2.*t3-3.*t2+1.)*a.xy+(t3-2.*t2+t)*step*a.zw+(-2.*t3+3.*t2)*b.xy+(t3-t2)*step*b.zw,min(a.xy,b.xy),max(a.xy,b.xy));
}
float observedUpperInnerOffset(float x){
 x=clamp(x,-.4,.4);float step=.025;int i=min(31,int(floor((x+.4)/step)));
 vec2 a=observedUpperInnerKnots[i],b=observedUpperInnerKnots[i+1];
 float t=clamp((x-(-.4+step*float(i)))/step,0.,1.),t2=t*t,t3=t2*t;
 return clamp((2.*t3-3.*t2+1.)*a.x+(t3-2.*t2+t)*step*a.y+(-2.*t3+3.*t2)*b.x+(t3-t2)*step*b.y,min(a.x,b.x),max(a.x,b.x));
}
float observedLipInverse(float y,float x0,float x1,float y0,float y1){
 if(y<=x0)return y0;if(y>=x1)return y1;
 float t=(y-x0)/(x1-x0),s=(y1-y0)/(x1-x0),u=t*(1.-t);
 return y0+(y1-y0)*(s*t*t+u)/(s+(2.-2.*s)*u);
}
vec2 observedLipDelta(float x,vec2 live,vec2 outer,float liveUpperCentre,float upperChartX){
 float radius=max(0.,1.-4.*x*x);
 float influence=observedLipProfileEnabled?1.-smoothstep(${OBSERVED_LIP_PROFILE_X.at(-1)},.5,abs(x)):radius*radius;
 float weight=observedLipBlend*influence;
 vec2 target=observedLipTarget(x);
 // v5 upper measurements share the anatomical chart used by the texture.
 // The lower profile and cavity continue to use their existing coordinates.
 float upperX=observedLipRegistrationEnabled?upperChartX:x;
 if(observedLipRegistrationEnabled)target.x=observedLipTarget(upperX).x;
 // Contour registration may expand the photographed band, but a flatter
 // speech aperture is not evidence that its lateral tissue disappeared.
 if(observedLipShapeEnabled)target.x+=max(0.,live.x-liveUpperCentre-observedUpperInnerOffset(upperX));
 vec2 current=vec2(live.x-outer.x,outer.y-live.y),wanted=(target-current)*weight;
 return vec2(clamp(-wanted.x,-.5*max(0.,outer.x-noseFloor-.10),.5*max(0.,current.x)),clamp(wanted.y,-.5*max(0.,current.y),.25*max(0.,.72-outer.y)));
}
float observedLipPhotoY(float y,vec2 live,vec2 outer,vec2 delta){
 vec2 next=outer+delta;
 if(y<live.x&&delta.x!=0.){float edge=noseFloor+.10;if(y<=edge)return y;return y<next.x?observedLipInverse(y,edge,next.x,edge,outer.x):observedLipInverse(y,next.x,live.x,outer.x,live.x);}
 if(y>live.y&&delta.y!=0.){if(y>=.72)return y;return y<next.y?observedLipInverse(y,live.y,next.y,live.y,outer.y):observedLipInverse(y,next.y,.72,outer.y,.72);}
 return y;
}`;
