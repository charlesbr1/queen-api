import {toFeaturePoint,fromFeaturePoint} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {compileApertureRibbon,apertureRibbonAt,APERTURE_RIBBON_MAX_KNOTS} from '../../../../packages/queen-client/src/head/stable-appearance/aperture-ribbon.mjs';

const need=(v,m)=>{if(!v)throw new RangeError(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
function linear(curve,x){
 need(x>=curve[0][0]&&x<=curve.at(-1)[0],'Mobile boundary query leaves its observed domain');
 let i=0;while(i<curve.length-2&&x>curve[i+1][0])i++;
 const a=curve[i],b=curve[i+1];
 if(x===a[0])return a[1];if(x===b[0])return b[1];
 const t=(x-a[0])/(b[0]-a[0]);return (1-t)*a[1]+t*b[1];
}

/** Fit an explicitly reviewed native mobile boundary in its own commissure
 * frame. Anatomical source polylines, alpha support and rigid teeth remain
 * distinct. The adaptive knots come only from approximation error against
 * those polylines; they do not smooth an imagined ideal lip or enlarge a mask.
 * Error is reported in original native pixels, using the complete inverse
 * canthal transform, including independently sized native image axes. */
export function compileNativeLabialShape(observation,{referenceFrame,referenceCanthalFrame,maximumKnots=APERTURE_RIBBON_MAX_KNOTS}={}){
 const o=observation;
 need(o&&[o.upper,o.lower].every(c=>Array.isArray(c)&&c.length>=5&&c.every(p=>p?.length===2&&p.every(finite)))&&o.sourceCanthalFrame?.length===4&&o.nativeSize?.length===2,'Verified mobile labial observation required');
 need([referenceFrame,referenceCanthalFrame].every(f=>Array.isArray(f)&&f.length===4&&f.every(finite))&&finite(o.uncertaintyNativePx)&&o.uncertaintyNativePx>0,'Bound mobile labial reference and uncertainty required');
 need(Number.isInteger(maximumKnots)&&maximumKnots>=5&&maximumKnots<=APERTURE_RIBBON_MAX_KNOTS,'Invalid mobile labial fit knot budget');
 need(o.upper[0].every((v,k)=>v===o.lower[0][k])&&o.upper.at(-1).every((v,k)=>v===o.lower.at(-1)[k]),'Mobile labial commissures differ');
 const a=o.upper[0],b=o.upper.at(-1),frame=[(a[0]+b[0])/2,(a[1]+b[1])/2,b[0]-a[0],b[1]-a[1]];
 need(Math.hypot(...frame.slice(2))>0,'Mobile labial commissures collapsed');
 const curves=[o.upper,o.lower].map(c=>c.map((p,i)=>{
  const q=toFeaturePoint(p,frame);
  // Remove only roundoff from the similarity frame of the Float32 source
  // points; this is never a displacement toward photographic alpha support.
  if(i===0||i===c.length-1){const target=[i===0?-.5:.5,0];need(Math.hypot(...q.map((v,k)=>v-target[k]))<2e-6,'Native commissure frame is inconsistent');return target;}
  return q;
 }));
 for(const c of curves)need(c.every((p,i)=>!i||p[0]>c[i-1][0]),'Mobile labial branch folds in its commissure frame');
 const native=p=>{
  const reference=fromFeaturePoint(p,referenceFrame),source=fromFeaturePoint(toFeaturePoint(reference,referenceCanthalFrame),o.sourceCanthalFrame);
  return source.map((v,k)=>(v+.5)*o.nativeSize[k]/768-.5);
 };
 const origin=native(fromFeaturePoint([0,0],frame)),normal=native(fromFeaturePoint([0,1],frame)),nativePixelsPerLocalUnit=Math.hypot(...normal.map((v,k)=>v-origin[k]));
 need(finite(nativePixelsPerLocalUnit)&&nativePixelsPerLocalUnit>0,'Mobile labial native error scale is invalid');
 const union=[...new Set(curves.flatMap(c=>c.map(p=>p[0])))].toSorted((a,b)=>a-b);
 for(const x of union)need(linear(curves[1],x)>=linear(curves[0],x),'Mobile labial transformed branches cross');
 const values=x=>{const upper=linear(curves[0],x),lower=linear(curves[1],x);return {mean:(upper+lower)/2,gap:lower-upper};};
 let knots=[-.5,-.25,0,.25,.5],ribbon,audit;
 for(;;){
  const data=knots.map(values);ribbon=compileApertureRibbon({x:knots,mean:data.map(v=>v.mean),gap:data.map(v=>v.gap)});
  const probes=[...new Set([...union,...Array.from({length:2049},(_,i)=>-.5+i/2048),...knots])].toSorted((a,b)=>a-b);
  let maximum=0,worstX=0;
  for(const x of probes){const q=apertureRibbonAt(ribbon,x),error=Math.max(Math.abs(q.upper-linear(curves[0],x)),Math.abs(q.lower-linear(curves[1],x)))*nativePixelsPerLocalUnit;if(error>maximum){maximum=error;worstX=x;}}
  audit={method:'native-polyline-knots-and-2049-probes-v1',probes:probes.length,maximumErrorNativePx:maximum,worstLocalX:worstX,annotationUncertaintyNativePx:o.uncertaintyNativePx,maximumErrorPlusAnnotationNativePx:maximum+o.uncertaintyNativePx,continuousErrorCertified:false};
  if(maximum<=o.uncertaintyNativePx)break;
  need(knots.length<maximumKnots,'Mobile labial shape cannot fit within observed uncertainty and knot budget');
  need(!knots.includes(worstX),'Mobile labial shape fit stalled');knots=[...knots,worstX].toSorted((a,b)=>a-b);
 }
 const samples=knots.map(values),input={x:knots,mean:samples.map(s=>s.mean),gap:samples.map(s=>s.gap)};
 return {kind:'native-mobile-labial-shape-fit-v1',view:o.view,width:o.width,opening:o.opening,sourceRgbSha256:o.sourceRgbSha256,nativeSha256:o.nativeSha256,evidenceSha256:o.evidenceSha256,reviewSha256:o.reviewSha256,frame,curves,input,ribbon,nativePixelsPerLocalUnit,audit,productionAccepted:false};
}
