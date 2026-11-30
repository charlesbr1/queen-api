import {pchipSlopes,pchipSample} from './mouth-bank-lower-lip.mjs';
import {speechORoundingWeight} from './speech-rounding.mjs';
import {speechApertureIncrease,speechApertureOpeningDerivative} from './speech-aperture.mjs';

export const OBSERVED_CLOSED_CONTACT='observed-closed-oral-contact-v1';
export const CLOSED_CONTACT_WIDTH_INTERPOLATION='convex-c1-width-v1';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const frame=f=>Array.isArray(f)&&f.length===4&&Array.from(f).every(v=>finite(v)&&Math.abs(v)<=1536&&Math.fround(v)===v)&&f[2]>0&&Math.hypot(f[2],f[3])>1;
const equalFrame=(a,b)=>b?.length===4&&Array.from(b).every((v,i)=>finite(v)&&v===a[i]);

function check(data){
 need(exact(data,['kind','baseRgbSha256','coordinateFrame','interpolation','observations'])&&data.kind===OBSERVED_CLOSED_CONTACT&&hash(data.baseRgbSha256),'Invalid observed closed-contact contract');
 const c=data.coordinateFrame;
 need(exact(c,['kind','referenceFrame','referenceCanthalFrame'])&&c.kind==='canthi-registered-mouth-chart-v1'&&frame(c.referenceFrame)&&frame(c.referenceCanthalFrame),'Invalid closed-contact anatomical frame');
 need(data.interpolation===CLOSED_CONTACT_WIDTH_INTERPOLATION,'Unknown closed-contact width interpolation');
 need(Array.isArray(data.observations)&&data.observations.length===3,'Three closed-contact observations required');
 const seen=new Set();
 for(const [i,o] of Array.from(data.observations).entries()){
  need(exact(o,['width','sourceRgbSha256','nativeSha256','evidenceSha256','reviewSha256','nativeSize','uncertaintyNativePx','points'])&&o.width===i-1,'Invalid closed-contact observation order');
  need([o.sourceRgbSha256,o.nativeSha256,o.evidenceSha256,o.reviewSha256].every(hash)&&!seen.has(o.sourceRgbSha256),'Invalid or repeated closed-contact photograph');seen.add(o.sourceRgbSha256);
  need(Array.isArray(o.nativeSize)&&o.nativeSize.length===2&&Array.from(o.nativeSize).every(n=>Number.isInteger(n)&&n>=2&&n<=8192)&&o.nativeSize[0]===o.nativeSize[1],'Invalid native contact image size');
  need(finite(o.uncertaintyNativePx)&&o.uncertaintyNativePx>0&&o.uncertaintyNativePx<=o.nativeSize[0],'Explicit native contact uncertainty required');
  need(Array.isArray(o.points)&&o.points.length>=5&&o.points.length<=1024,'Closed-contact point budget exceeded');
  for(const [j,p] of Array.from(o.points).entries()){
   need(Array.isArray(p)&&p.length===3&&Array.from(p).every(finite)&&Math.abs(p[0])<=2&&Math.abs(p[1])<=4&&Math.abs(p[2])<=4,'Invalid closed-contact point');
   if(j)need(p[0]>o.points[j-1][0]&&p[1]>o.points[j-1][1],'Closed-contact curve folds in X');
  }
  need(o.points[0][0]<=-.5&&o.points.at(-1)[0]>=.5,'Closed-contact source does not cover the declared mouth axis');
 }
 need(data.observations[1].sourceRgbSha256===data.baseRgbSha256,'Closed contact requires the approved neutral photograph');
 return data;
}

/** Runtime coordinates only. Detailed native transforms, annotation status and
 * corner uncertainty remain bound evidence; validation is not an anatomical
 * or visual acceptance. No original texture contour is changed here. */
export function validateObservedClosedContact(data,bindings){
 check(data);
 need(exact(bindings,['referenceRgbSha256','referenceFrame','referenceCanthalFrame','sourceBindings'])&&bindings.referenceRgbSha256===data.baseRgbSha256&&equalFrame(data.coordinateFrame.referenceFrame,bindings.referenceFrame)&&equalFrame(data.coordinateFrame.referenceCanthalFrame,bindings.referenceCanthalFrame),'Closed-contact reference binding differs');
 need(Array.isArray(bindings.sourceBindings)&&bindings.sourceBindings.length===3,'Three bound closed source records required');
 const seen=new Set();
 for(const b of Array.from(bindings.sourceBindings)){
  need(exact(b,['width','opening','sourceRgbSha256'])&&[-1,0,1].includes(b.width)&&b.opening===0&&hash(b.sourceRgbSha256)&&!seen.has(b.width),'Invalid closed source binding');seen.add(b.width);
  need(data.observations[b.width+1].sourceRgbSha256===b.sourceRgbSha256,'Closed-contact source photograph differs');
 }
 return data;
}

function domain(data){return[Math.max(...data.observations.map(o=>o.points[0][0])),Math.min(...data.observations.map(o=>o.points.at(-1)[0]))];}
function onCurve(points,u){
 let lo=0,hi=points.length-1;
 while(hi-lo>1){const mid=(lo+hi)>>1;if(points[mid][0]<=u)lo=mid;else hi=mid;}
 const a=points[lo],b=points[hi],t=(u-a[0])/(b[0]-a[0]);
 return[a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
}
function sample(data,limits,{width,u}){
 need(finite(width)&&Math.abs(width)<=1&&finite(u)&&u>=limits[0]&&u<=limits[1],'Closed-contact request outside the common observed domain');
 if(width===-1||width===0||width===1)return onCurve(data.observations[width+1].points,u);
 const i=width<0?0:1,t=width-(i-1),weight=t*t*(3-2*t),a=onCurve(data.observations[i].points,u),b=onCurve(data.observations[i+1].points,u);
 return a.map((v,j)=>v+(b[j]-v)*weight);
}

/** u is the retained source Vision mouth-frame abscissa, not head-chart X.
 * Linear interpolation follows the native trace. The explicit convex C1
 * width interpolation preserves all three nodes and the ordering of X. */
export function sampleObservedClosedContact(data,request){check(data);return sample(data,domain(data),request);}

/** A private numeric snapshot avoids shared mutable source data in a renderer.
 * Each result is a fresh point. No caller surface or texture is retained. */
export function compileObservedClosedContact(data,bindings){
 validateObservedClosedContact(data,bindings);
 const snapshot=structuredClone(data),limits=Object.freeze(domain(snapshot));
 return Object.freeze({domain:limits,referenceFrame:Object.freeze([...snapshot.coordinateFrame.referenceFrame]),sample:request=>sample(snapshot,limits,request)});
}

const FIRST_V1_POSITIVE_ANCHOR=.1;
/** V1 remains the amplitude source. Remove only its closed-command datum,
 * as the existing photo-phase inverse already does. The first measured
 * interval joins exact physical contact with zero velocity; every increment
 * and derivative at/above the first positive V1 anchor is retained. */
export function closedContactApertureIncrease(opening,width=0){
 const a=speechApertureIncrease(opening,width),rest=speechApertureIncrease(0,width);
 if(opening<=0)return 0;
 if(opening>=FIRST_V1_POSITIVE_ANCHOR)return a-rest;
 const h=FIRST_V1_POSITIVE_ANCHOR,t=opening/h,y=speechApertureIncrease(h,width)-rest,m=speechApertureOpeningDerivative(h,width);
 need(y>0&&m>=0&&m<=3*y/h,'First V1 contact join is not monotone');
 return(-2*t*t*t+3*t*t)*y+(t*t*t-t*t)*h*m;
}
export function closedContactApertureDerivative(opening,width=0){
 speechApertureIncrease(opening,width);
 if(opening<=0)return 0;
 if(opening>=FIRST_V1_POSITIVE_ANCHOR)return speechApertureOpeningDerivative(opening,width);
 const h=FIRST_V1_POSITIVE_ANCHOR,t=opening/h,y=speechApertureIncrease(h,width)-speechApertureIncrease(0,width),m=speechApertureOpeningDerivative(h,width);
 need(y>0&&m>=0&&m<=3*y/h,'First V1 contact join is not monotone');
 return(-6*t*t+6*t)*y/h+(3*t*t-2*t)*m;
}

/** Evaluate physical upper/lower branches in one orientation. The observed
 * interval is strict: no clamp or extrapolation outside either branch. */
export function physicalContactBounds(contour,x){
 need(contour?.length===16&&Array.from(contour).every(v=>finite(v)&&Math.abs(v)<=4)&&finite(x),'Invalid physical aperture bounds');
 const ys=[];
 for(const indices of [[0,1,2,3,4],[0,7,6,5,4]]){
  const xs=indices.map(k=>contour[k*2]),values=indices.map(k=>contour[k*2+1]);
  need(xs.every((v,k)=>k===0||v>xs[k-1])&&x>=xs[0]&&x<=xs[4],'Physical aperture centre outside its ordered branches');
  // Evaluate both physical branches left-to-right. Opposite arithmetic
  // orders can create a false central gap when that polynomial segment is
  // exactly shared, although another segment has a real one-ULP opening.
  ys.push(pchipSample(xs,values,pchipSlopes(xs,values),x));
 }
 return[Math.min(...ys),Math.max(...ys)];
}

/** Private numeric snapshot for repeated queries in one fixed pose. The
 * ordered branches, slopes and PCHIP arithmetic match physicalContactBounds;
 * only their query-independent preparation is retained. */
export function preparePhysicalContactBounds(contour){
 need(contour?.length===16&&Array.from(contour).every(v=>finite(v)&&Math.abs(v)<=4),'Invalid physical aperture bounds');
 const branches=[[0,1,2,3,4],[0,7,6,5,4]].map(indices=>{
  const xs=indices.map(k=>contour[k*2]),values=indices.map(k=>contour[k*2+1]);
  need(xs.every((v,k)=>k===0||v>xs[k-1]),'Physical aperture centre outside its ordered branches');
  return {xs,values,slopes:pchipSlopes(xs,values)};
 });
 const into=(x,out)=>{
  need(finite(x),'Invalid physical aperture bounds');
  const a=branches[0],b=branches[1];
  need(x>=a.xs[0]&&x<=a.xs[4]&&x>=b.xs[0]&&x<=b.xs[4],'Physical aperture centre outside its ordered branches');
  const upper=pchipSample(a.xs,a.values,a.slopes,x),lower=pchipSample(b.xs,b.values,b.slopes,x);
  out[0]=Math.min(upper,lower);out[1]=Math.max(upper,lower);return out;
 };
 const sample=x=>into(x,[0,0]);Object.defineProperty(sample,'into',{value:into});return sample;
}

/** The old ellipse is a shape, never an independent aperture amplitude.
 * Inputs must already contain the physical contact plus its V1 increment.
 * No source/reference array is modified. With contact:true the three opposing
 * pairs must be exactly equal before Float32 conversion. Evaluate that single
 * seam once and return an exact zero gap, avoiding reverse-PCHIP roundoff.
 * Exactly equal Float32 branch pairs also represent one quantized seam,
 * including when a positive command is below the upload's resolution. This
 * equality test has no aperture epsilon or command threshold. The consumer
 * must use the returned contact flag and one sample for both physical edges.
 * Positive contours retain their pre-round central gap and centre within the
 * final Float32 upload precision. */
export function roundContourPreservingAperture(input,{opening,width,shapeGain=1,contact=false}){
 need(finite(opening)&&opening>=-.160001&&opening<=1&&finite(width)&&Math.abs(width)<=1,'Invalid physical contact articulation');
 need(input?.length===16&&Array.from(input).every(v=>finite(v)&&Math.abs(v)<=4)&&finite(shapeGain)&&shapeGain>=0&&shapeGain<=1&&typeof contact==='boolean','Invalid physical contact contour');
 const contour=Float32Array.from(input),samePairs=values=>[1,2,3].every(k=>values[k*2]===values[(8-k)*2]&&values[k*2+1]===values[(8-k)*2+1]);
 if(contact)need(samePairs(input),'Closed contact requires one shared seam');
 const quantizedContact=!contact&&samePairs(contour);
 if(contact||quantizedContact){
  const xs=Array.from({length:5},(_,k)=>contour[k*2]),ys=Array.from({length:5},(_,k)=>contour[k*2+1]);
  need(xs.every((x,k)=>k===0||x>xs[k-1])&&xs[0]<=0&&xs[4]>=0,'Closed contact centre outside the observed seam');
  const centre=pchipSample(xs,ys,pchipSlopes(xs,ys),0);
  return{contour,beforeGap:0,afterGap:0,beforeCentre:centre,afterCentre:centre,roundingGain:0,contact:true,quantizedContact};
 }
 const gain=speechORoundingWeight(opening,width)*shapeGain,before=physicalContactBounds(contour,0),beforeGap=before[1]-before[0],beforeCentre=(before[0]+before[1])/2;
 if(gain!==0&&beforeGap!==0){
  const roundedContour=Array.from(contour),cx=(contour[0]+contour[8])*.5,half=(contour[8]-contour[0])*.5;
  need(half>0,'Physical contact contour has no horizontal extent');
  // Size the ellipse with the physical gap BEFORE blending. A fixed .30
  // ellipse followed by gap normalization has a non-unit limit as gap→0:
  // it scales the curved closed seam even at vanishing positive openings.
  for(let k=0;k<8;k++){
   const x=contour[k*2],t=Math.max(-1,Math.min(1,(x-cx)/half)),vertical=Math.sqrt(Math.max(0,1-t*t));
   const targetY=beforeCentre+(k<4?-.5:.5)*beforeGap*vertical;
   roundedContour[k*2]=x+gain*(cx+.64*(x-cx)-x);
   roundedContour[k*2+1]+=gain*(targetY-contour[k*2+1]);
  }
  const rounded=physicalContactBounds(roundedContour,0),gap=rounded[1]-rounded[0],centre=(rounded[0]+rounded[1])/2;
  need(gap>0,'Rounded physical aperture collapsed');
  const scale=beforeGap/gap;
  // Keep intermediate arithmetic in Float64: quantizing a tiny gap before
  // this ratio would turn one Float32 rounding step into a large shape change.
  for(let k=0;k<8;k++){
   contour[k*2]=roundedContour[k*2];
   contour[k*2+1]=beforeCentre+(roundedContour[k*2+1]-centre)*scale;
  }
 }
 const after=physicalContactBounds(contour,0);
 return{contour,beforeGap,afterGap:after[1]-after[0],beforeCentre,afterCentre:(after[0]+after[1])/2,roundingGain:gain,contact:false,quantizedContact:false};
}

/** Coverage of a finite vertical interval using one pixel footprint. Unlike
 * multiplying opposing edge ramps, this is exactly zero at contact and
 * remains positive for a genuinely positive subpixel gap. No oral alpha,
 * black fill, minimum-opening threshold or source colour enters this law. */
export function contactIntervalCoverage(y,upper,lower,footprint){
 need([y,upper,lower,footprint].every(finite)&&footprint>0&&upper<=lower,'Invalid physical contact interval');
 if(upper===lower)return 0;
 const ramp=x=>{const t=Math.max(0,Math.min(1,(x+footprint)/(2*footprint)));return t*t*(3-2*t);};
 return Math.max(0,Math.min(1,ramp(y-upper)-ramp(y-lower)));
}
