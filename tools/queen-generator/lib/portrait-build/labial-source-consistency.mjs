import {monotoneSlope} from '../../../../packages/queen-client/src/head/stable-appearance/lip-outer-curve.mjs';

const endpoint=(a,b,ha,hb)=>{const m=((2*ha+hb)*a-ha*b)/(ha+hb);return m*a<=0?0:a*b<0?Math.sign(a)*Math.min(Math.abs(m),3*Math.abs(a)):m;};
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const GEOMETRY_ERROR_NATIVE_PX=.01;

/** Same twenty C1 segments as the reader, including reversed X segments.
 * Subdivide using the cubic second-derivative bound. The resulting polyline
 * lies within .01 native pixel of that boundary; no image or trace is moved.
 */
function outline(points,scale){
 const result=[];
 for(let k=0;k<20;k++){
  const j=(k+1)%20,a=points[k],b=points[j],prev=points[(k+19)%20],next=points[(j+1)%20];
  const dx=b[0]-a[0];
  if(Math.abs(dx)<=1e-7){result.push(a);continue;}
  const h=Math.abs(dx),d=(b[1]-a[1])/dx,hp=Math.abs(a[0]-prev[0]),hn=Math.abs(next[0]-b[0]);
  const dp=(a[1]-prev[1])/(a[0]-prev[0]),dn=(next[1]-b[1])/(next[0]-b[0]);
  const m0=k%10===0?endpoint(d,dn,h,hn):monotoneSlope(dp,d,hp,h);
  const m1=k%10===9?endpoint(d,dp,h,hp):monotoneSlope(d,dn,h,hn);
  const c3=2*a[1]+dx*m0-2*b[1]+dx*m1,c2=-3*a[1]-2*dx*m0+3*b[1]-dx*m1,c1=dx*m0;
  need([c1,c2,c3].every(Number.isFinite),'Indeterminate native external lip curvature');
  const curvature=Math.max(Math.abs(2*c2),Math.abs(6*c3+2*c2));
  const n=Math.max(1,Math.ceil(Math.sqrt(curvature*scale/(8*GEOMETRY_ERROR_NATIVE_PX))));
  for(let i=0;i<n;i++){const t=i/n;result.push([a[0]+t*dx,((c3*t+c2)*t+c1)*t+a[1]]);}
 }
 return result;
}
function outsideDistance(p,poly){
 let inside=false,min=Infinity;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const a=poly[j],b=poly[i];
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
  const t=den?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/den)):0;
  min=Math.min(min,(p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2);
 }
 return inside?0:Math.sqrt(min);
}

/** Refuse source boundaries that put oral contents outside the vermilion.
 * This is a geometric pre-encoding gate, not a claim of photographic anatomy
 * or continuous certification. Native RGB overlays still need visual review.
 */
export function auditLabialSourceConsistency(observation,fit){
 const o=observation;
 need(o?.outer20?.length===20&&o.outer20.every(p=>p?.length===2&&p.every(Number.isFinite)),'Twenty native external lip points required');
 need(o.frame?.length===4&&o.frame.every(Number.isFinite),'Finite native source frame required');
 need(fit?.sourceRgbSha256===o.sourceRgbSha256&&fit.view===o.view&&fit.width===o.width&&fit.opening===o.opening&&JSON.stringify(fit.frame)===JSON.stringify(o.frame)&&fit.nativePixelsPerLocalUnit===o.fit.nativePixelsPerLocalUnit,'Source polyline and external material binding differ');
 const scale=o.fit?.nativePixelsPerLocalUnit/Math.hypot(...o.frame.slice(2));
 need(Number.isFinite(scale)&&scale>0&&[o.uncertaintyNativePx,o.commissureUncertaintyNativePx].every(v=>Number.isFinite(v)&&v>0),'Native source scale and annotation uncertainty required');
 need(fit.curves?.length===2&&fit.curves.every(c=>c.length>=5&&c.every((p,i)=>p.length===2&&p.every(Number.isFinite)&&(!i||p[0]>c[i-1][0]))),'Native source polylines required');
 need(fit.curves.every(c=>c[0][0]===-.5&&c[0][1]===0&&c.at(-1)[0]===.5&&c.at(-1)[1]===0),'Native source polylines must span their exact commissure frame');
 const polygon=outline(o.outer20,scale);
 let maximum=0,worst=null,maximumExcess=-Infinity,probes=0;
 for(const [branch,curve] of fit.curves.entries()){
  const xs=[...new Set([...curve.map(p=>p[0]),...Array.from({length:2049},(_,i)=>-.5+i/2048)])].sort((a,b)=>a-b);
  let segment=0;
  for(const x of xs){
   while(segment<curve.length-2&&x>curve[segment+1][0])segment++;
   const a=curve[segment],b=curve[segment+1],t=(x-a[0])/(b[0]-a[0]);
   const y=(1-t)*a[1]+t*b[1],p=[o.frame[0]+x*o.frame[2]-y*o.frame[3],o.frame[1]+x*o.frame[3]+y*o.frame[2]];
   // The uncertainty belongs to each reviewed native vertex. A point on a
   // piecewise-linear segment inherits the convex combination of its two
   // endpoint uncertainties; it is not a disk around a detector landmark.
   const ua=segment===0?o.commissureUncertaintyNativePx:o.uncertaintyNativePx;
   const ub=segment===curve.length-2?o.commissureUncertaintyNativePx:o.uncertaintyNativePx;
   const uncertainty=(1-t)*ua+t*ub;
   const distance=outsideDistance(p,polygon)*scale;
   need(t>=0&&t<=1&&[distance,uncertainty].every(Number.isFinite),'Finite native containment evaluation required');
   maximum=Math.max(maximum,distance);probes++;
   const excess=distance+GEOMETRY_ERROR_NATIVE_PX-uncertainty;
   if(excess>maximumExcess){maximumExcess=excess;worst={x,side:branch===0?'upper':'lower',distanceNativePx:distance,uncertaintyNativePx:uncertainty};}
  }
 }
 return {node:[o.view,o.width,o.opening],sourceRgbSha256:o.sourceRgbSha256,maximumSampledOutsideNativePx:maximum,
  boundaryApproximationErrorNativePx:GEOMETRY_ERROR_NATIVE_PX,annotationUncertaintyNativePx:o.uncertaintyNativePx,
  commissureUncertaintyNativePx:o.commissureUncertaintyNativePx,maximumExcessOverAnnotationNativePx:maximumExcess,
  withinAnnotationUncertainty:maximumExcess<=0,probes,worst,
  continuousCertified:false,photographicAnatomyAccepted:false};
}

export function requireConsistentLabialSources(observations,fits){
 need(Array.isArray(fits)&&fits.length===observations.length,'Complete native source fits required');
 const rows=observations.map((o,i)=>auditLabialSourceConsistency(o,fits[i])),failed=rows.filter(r=>!r.withinAnnotationUncertainty);
 need(!failed.length,'Native lip source boundaries require correction before encoding: '+failed.map(r=>`${r.node.join(':')} ${r.sourceRgbSha256} (${r.maximumSampledOutsideNativePx.toFixed(3)} native px outside; uncertainty ${r.annotationUncertaintyNativePx})`).join('; '));
 return {kind:'native-labial-source-consistency-v1',method:'native-polylines-2049-probes-plus-vertices-against-reader-c1-outline',rows,sourcePixelsChanged:false,visualAccepted:false};
}
