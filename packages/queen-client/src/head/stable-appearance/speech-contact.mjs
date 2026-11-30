import {observedUpperTissueBoundary,observedUpperCrownRuns} from './upper-crown-observation.mjs';
import {pchipSample,pchipSlopes} from './mouth-bank-lower-lip.mjs';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};

/** Read the delivered enamel's incisal edge once. This observes existing
 * pixels; it never completes, recolours or moves a tooth. Missing central
 * support disables the labiodental residual instead of inventing a datum. */
export function incisorContactKnots(bank,upperPixels){
 if(bank.version!==2||!bank.upperDentalRegistration)return null;
 const edge=observedUpperTissueBoundary(bank,upperPixels),xs=[-.32,-.22,-.11,0,.11,.22,.32];
 const end=Math.min(255,Math.ceil(128+(bank.anchors[0].oralPartition.splitY-bank.oralOrigin)/.65*127)+2);
 const {roots,runs}=observedUpperCrownRuns(upperPixels,end);
 const sample=x=>{
  const col=Math.round((x+.65)/1.3*255),values=[];
  for(let k=col-3;k<=col+3;k++)if(edge[k]>=128&&runs[k]>=6)values.push(Math.min(edge[k],roots[k]+runs[k]-1));
  if(values.length<3)return null;
  values.sort((a,b)=>a-b);
  return bank.oralOrigin+(values[Math.floor(values.length/2)]-128)/127*.65;
 };
 const ys=xs.map(sample);
 if(ys.slice(2,5).some(y=>y===null))return null;
 for(let i=1;i>=0;i--)if(ys[i]===null)ys[i]=ys[i+1];
 for(let i=5;i<7;i++)if(ys[i]===null)ys[i]=ys[i-1];
 const slopes=pchipSlopes(xs,ys,0,0),knots=new Float32Array(21);
 xs.forEach((x,i)=>knots.set([x,ys[i],slopes[i]],i*3));
 return knots;
}
export function sampleIncisorContact(knots,x){
 const xs=[],ys=[],slopes=[];for(let i=0;i<7;i++){xs.push(knots[i*3]);ys.push(knots[i*3+1]);slopes.push(knots[i*3+2]);}
 return pchipSample(xs,ys,slopes,x);
}

/** Signed inverse for translated vermilion. Oral material has its own rigid
 * coordinates. The outer skin bridges are C1 and monotonically invertible
 * when |delta| does not exceed the original bridge length. */
export function speechLipPhotoY(y,live,outer,delta,noseFloor=-.42){
 if(delta[0]===0&&delta[1]===0)return y;
 const next=[live[0]+delta[0],live[1]+delta[1]],edge=[outer[0]+delta[0],outer[1]+delta[1]],mid=(next[0]+next[1])*.5;
 if(y<mid){
  if(delta[0]===0)return y;
  if(y<edge[0])return y-delta[0]*smooth(noseFloor+.10,edge[0],y);
  if(y<=next[0])return y-delta[0];
  return y-delta[0]*(1-smooth(next[0],mid,y));
 }
 if(delta[1]===0)return y;
 if(y<next[1])return y-delta[1]*smooth(mid,next[1],y);
 if(y<=edge[1])return y-delta[1];
 return y-delta[1]*(1-smooth(edge[1],.72,y));
}

export const SPEECH_CONTACT_UNIFORMS=`
uniform float speechContact;uniform float speechLabiodental;
uniform bool incisorContactEnabled;uniform vec3 incisorContactKnots[7];
`;

// Insert after the chart, oral projection and existing lip inverse functions.
export const SPEECH_CONTACT_GLSL=`
float incisorContactY(float x){
 x=clamp(x,incisorContactKnots[0].x,incisorContactKnots[6].x);
 int s=5;for(int i=0;i<6;i++){if(x<=incisorContactKnots[i+1].x){s=i;break;}}
 vec3 a=incisorContactKnots[s],b=incisorContactKnots[s+1];
 float h=b.x-a.x,t=(x-a.x)/h,t2=t*t,t3=t2*t;
 return clamp((2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*h*a.z+(-2.*t3+3.*t2)*b.y+(t3-t2)*h*b.z,min(a.y,b.y),max(a.y,b.y));
}
vec2 contactEnamelSource(vec2 local){
 vec2 image=targetFrame.xy+vec2(local.x*targetFrame.z-local.y*targetFrame.w,local.x*targetFrame.w+local.y*targetFrame.z);
 vec3 q=vec3(image,1.);vec2 head=vec2(dot(oralTransformX,q),dot(oralTransformY,q));
 vec2 source=vec2(mandibularCurveEnabled?mix(head.x,mandibularCurveX(head.x),maxillaryCurveGain):head.x,head.y);
 if(oralDepth)source=oralArchPoint(head-dentalRecess,maxillaryCurveGain);
 source.y+=upperEnamelDatum.y;
 if(upperDentition)source.x=upperDentalPoint(head).x;
 return source;
}
vec2 lipChartPoint(vec2 p){return mouthWidthPoint(mouthCornerPoint(stretched(p)));}
vec2 physicalLipPoint(vec2 target){
 // Solve the actual local lip warp. Starting from target makes the result
 // independent of the current fragment's height inside a material column.
 vec2 q=target;
 for(int i=0;i<5;i++){
  vec2 value=lipChartPoint(q),error=value-target;
  vec2 dx=(lipChartPoint(q+vec2(.001,0.))-value)/.001;
  vec2 dy=(lipChartPoint(q+vec2(0.,.001))-value)/.001;
  float det=dx.x*dy.y-dx.y*dy.x;
  if(abs(det)<.05)break;
  q-=clamp(vec2(dy.y*error.x-dy.x*error.y,-dx.y*error.x+dx.x*error.y)/det,vec2(-.10),vec2(.10));
 }
 return q;
}
float incisorContactError(vec2 chart){
 vec2 source=contactEnamelSource(physicalLipPoint(chart));
 return source.y-incisorContactY(source.x)+.002;
}
vec2 speechContactDeltas(vec2 p,vec2 physical,vec2 live,vec2 outer){
 if((speechContact==0.&&speechLabiodental==0.)||oralOpening<=0.)return vec2(0.);
 float gap=max(0.,live.y-live.x),x=abs(mouthChartX(p.x));
 // A neutral seal reaches exact contact over a short lateral interval.
 // Scaling the old gap alone left a slit at every non-unit speech weight.
 // Smile/rounding still modulate the authored contact channel; the central
 // aperture and the external commissure stay independent.
 float seal=smoothstep(0.,.85,speechContact)*smoothstep(0.,.12,oralOpening);
 float edge=mix(.475,.405,seal);
 float cut=gap*seal*smoothstep(edge-.12,edge,x);
 vec2 delta=vec2(.45*cut,-.55*cut);
 if(speechLabiodental>0.&&incisorContactEnabled&&upperEnamel&&headOralChart){
  // Convert the photograph's incisal edge through the SAME rigid chart as
  // the upper enamel. The y solve follows the head, not a screen-space line.
  float y=live.y;
  for(int i=0;i<2;i++){
   float error=incisorContactError(vec2(p.x,y));
   float derivative=(incisorContactError(vec2(p.x,y+.005))-error)/.005;
   if(derivative<=.2||derivative>=5.)break;
   y=clamp(y-error/derivative,live.x+.006,live.y);
  }
  float contact=smoothstep(0.,.70,speechLabiodental);
  float lift=max(0.,live.y-y)*contact*(1.-smoothstep(.20,.38,x))*smoothstep(0.,.10,oralOpening);
  delta.y=min(delta.y,-lift);
 }
 delta.x=min(delta.x,.8*max(0.,outer.x-noseFloor-.10));
 delta.y=max(delta.y,-.8*max(0.,.72-outer.y));
 delta.y=max(delta.y,delta.x-gap);
 return delta;
}
float speechLipPhotoY(float y,vec2 live,vec2 outer,vec2 delta){
 if(delta==vec2(0.))return y;
 vec2 next=live+delta,edge=outer+delta;float mid=(next.x+next.y)*.5;
 if(y<mid){
  if(delta.x==0.)return y;
  if(y<edge.x)return y-delta.x*smoothstep(noseFloor+.10,edge.x,y);
  if(y<=next.x)return y-delta.x;
  return y-delta.x*(1.-smoothstep(next.x,mid,y));
 }
 if(delta.y==0.)return y;
 if(y<next.y)return y-delta.y*smoothstep(mid,next.y,y);
 if(y<=edge.y)return y-delta.y;
 return y-delta.y*(1.-smoothstep(edge.y,.72,y));
}
`;
