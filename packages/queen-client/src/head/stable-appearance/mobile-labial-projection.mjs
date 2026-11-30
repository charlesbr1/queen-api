import {prepareApertureFitError} from './aperture-fit-error.mjs';
import {compileApertureRibbon,apertureRibbonAt,APERTURE_RIBBON_MAX_KNOTS} from './aperture-ribbon.mjs';
import {observedContactBounds,prepareObservedContactBounds} from './observed-contact-projection.mjs';
import {prepareFeatureVectorTransport} from './feature-vector-transport.mjs';
import {usesNativeExteriorTransport} from './observed-mobile-labial.mjs';

const need=(v,m)=>{if(!v)throw new RangeError(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);

/** Morph measured opening displacements in their observed commissure frames.
 * The posed, photographed closed seam remains the datum. Source-frame drift
 * at contact is therefore not a new head deformation. Optical head masses
 * blend the acquired angular shapes; V1 retains the actual central amplitude.
 * This is a geometric model requiring portrait review, not an anatomical proof.
 * Closed requests always retain the original route. The angular-only v1
 * contract also retains frontal V1; the explicit five-view v2 contract uses
 * its acquired frontal opening shape with the same physical V1 amplitude. */
export function projectMobileLabialAperture(mobile,{physicalContact,opening,width,phase,fields,weights,count,target,currentCanthalFrame,positiveGap,desiredCanthalGap,positiveLimitContour=null},scratch={}){
 need(mobile&&physicalContact&&[opening,width,phase,positiveGap,desiredCanthalGap].every(finite)&&opening>=-.160001&&opening<=1&&Math.abs(width)<=1&&phase>=0&&phase<=1&&positiveGap>=0&&desiredCanthalGap>=0,'Invalid mobile labial projection');
 if(opening<=0&&!mobile.hasExternalMaterial)return null;
 const masses=new Map();let total=0;
 for(let i=0;i<count;i++){need(Number.isInteger(fields[i])&&fields[i]>=0&&fields[i]<=4&&finite(weights[i])&&weights[i]>=0,'Invalid mobile optical mass');total+=weights[i];masses.set(fields[i],(masses.get(fields[i])??0)+weights[i]);}
 need(total>0,'Positive mobile optical mass required');
 const neutral=mobile.hasExternalMaterial?physicalContact.neutralClosedContour:null;
 if(mobile.hasExternalMaterial)need(neutral?.length===16&&Array.from(neutral).every(finite),'Native external material requires its posed neutral closed datum');
 const angular=[...masses].filter(([view,mass])=>view!==0&&mass>0).map(([view,mass])=>({view,weight:mass/total})),angularMass=angular.length?1-(masses.get(0)??0)/total:0;
 const opticalWeights=Array.from({length:5},(_,v)=>(masses.get(v)??0)/total),sourcePhases=[phase,null,null,null,null];
 const observed=mobile.hasFrontalObservations?[...masses].filter(([,mass])=>mass>0).map(([view,mass])=>({view,weight:mass/total})):angular;
 const observedMass=mobile.hasFrontalObservations?1:angularMass;
 if(angularMass===0&&!mobile.hasFrontalObservations){
  if(!physicalContact.quantizedContact)return null;
  need(positiveLimitContour?.length===16&&Array.from(positiveLimitContour).every(finite)&&positiveGap>0,'Positive frontal aperture is unresolved in the retained contour');
  const old=physicalContact.contour,limit=positiveLimitContour,centre=observedContactBounds(limit,0),scale=centre[1]-centre[0];need(scale>0,'First positive frontal aperture has no resolved shape');
  const x=Array.from({length:5},(_,k)=>old[k*2]),mean=x.map((_,k)=>old[k*2+1]),gap=x.map((v,k)=>{
   if(k===0||k===4)return 0;
   const u=(v-x[0])/(x[4]-x[0]),q=observedContactBounds(limit,limit[0]+(limit[8]-limit[0])*u);return(q[1]-q[0])/scale;
  });
  const central=gap[2];need(central>0,'First positive frontal normalization collapsed');
  const ribbon=compileApertureRibbon({x,mean,gap:gap.map(v=>v/central),apertureScale:positiveGap,centreShift:physicalContact.centreShift});
  // The retained middle abscissa can differ from geometric zero. Normalize
  // at the actual central axis after interpolation, just as the angular path.
  const centralGap=apertureRibbonAt(ribbon,0).gap,normalized=compileApertureRibbon({x,mean,gap:gap.map(v=>v/central),apertureScale:positiveGap*(positiveGap/centralGap),centreShift:physicalContact.centreShift});
  return {ribbon:normalized,contour:Float32Array.from(old),centreShift:0,contact:false,quantizedContact:false,sourcePhases,opticalWeights,diagnostic:{kind:'retained-first-positive-frontal-shape-limit-v1',angularMass:0,phase,sourcePhases,positiveGap,oldPositiveEdgesResolved:false,centralGap:apertureRibbonAt(normalized,0).gap,knots:normalized.count,projectionAnatomyAccepted:false}};
 }
 if(opening>0)need(positiveGap>0&&phase>0,'Positive angular aperture has no representable physical increment');
 else need(positiveGap===0,'Closed native contact must have exactly zero aperture');
 need([target,currentCanthalFrame].every(f=>f?.length===4&&Array.from(f).every(finite)&&Math.hypot(...f.slice(2))>0),'Current canthal and mouth frames required');
 const vector=prepareFeatureVectorTransport(mobile.referenceFrame,mobile.referenceCanthalFrame,currentCanthalFrame,target);
 const normal=vector(0,1,[0,0]);let nativeScale=mobile.maximumNativePixelsPerLocalUnit/Math.hypot(...normal);
 need(finite(nativeScale)&&nativeScale>0,'Unresolved native mobile projection scale');
 const old=physicalContact.contour,closed=neutral??physicalContact.closedContour,left=old[0],right=old[8];
 const responseStates=observed.map(({view})=>({view,...(opening<=0?{phase:0,desiredCanthalGap:0,sourceCanthalGap:0}:mobile.openingPhase({view,width,desiredCanthalGap}))}));for(const state of responseStates)sourcePhases[state.view]=state.phase;
 const samplers=typeof mobile.prepareSample==='function'?Object.fromEntries(observed.map(({view})=>[view,{
  now:mobile.prepareSample({view,width,opening:sourcePhases[view]}),
  rest:mobile.prepareSample({view,width:mobile.hasExternalMaterial?0:width,opening:0})
 }])):null;
 if(samplers)for(const s of Object.values(samplers)){s.nowFrame=s.now.frame?.slice();s.restFrame=s.rest.frame?.slice();}
 const relativeClosedFrame=mobile.relativeClosedFrame===true&&!mobile.hasExternalMaterial,cx=closed[8]-closed[0],cy=closed[9]-closed[1];
 if(relativeClosedFrame){
  for(const {view}of observed){const rf=samplers?.[view]?.restFrame??mobile.sample({view,width,opening:0,u:0}).frame,scale=Math.hypot(cx,cy)/Math.hypot(rf[2],rf[3]);need(finite(scale)&&scale>0,'Native closed commissure frame collapsed');nativeScale=Math.max(nativeScale,mobile.maximumNativePixelsPerLocalUnit/scale);}
 }
 const nowShape=[0,0],restShape=[0,0],observationValue=[0,0,0];
 const observation=(view,u)=>{
  const prepared=samplers?.[view];let nf,rf,mean,restMean,gap;
  if(prepared?.now.into&&prepared.rest.into){
   prepared.now.into(u,nowShape);prepared.rest.into(u,restShape);nf=prepared.nowFrame;rf=prepared.restFrame;mean=nowShape[0];gap=nowShape[1];restMean=restShape[0];
  }else{
   const now=prepared?prepared.now(u):mobile.sample({view,width,opening:sourcePhases[view],u}),rest=prepared?prepared.rest(u):mobile.sample({view,width,opening:0,u});
   nf=now.frame;rf=rest.frame;mean=now.mean;gap=now.gap;restMean=rest.mean;
  }
  const ax=nf[0]+u*nf[2]-mean*nf[3],ay=nf[1]+u*nf[3]+mean*nf[2],bx=rf[0]+u*rf[2]-restMean*rf[3],by=rf[1]+u*rf[3]+restMean*rf[2];
  if(relativeClosedFrame){
   // Full observed grids describe a deformation of their OWN closed frame.
   // Compose that relative motion with the posed closed datum. Adding an
   // absolute canthal displacement instead subtracts the full native shadow
   // trace from a different (retained Vision) closed domain and over-narrows it.
   const dx=ax-bx,dy=ay-by,den=rf[2]*rf[2]+rf[3]*rf[3],ux=(dx*rf[2]+dy*rf[3])/den,uy=(dy*rf[2]-dx*rf[3])/den;
   observationValue[0]=ux*cx-uy*cy;observationValue[1]=ux*cy+uy*cx;
  }else vector(ax-bx,ay-by,observationValue);
  observationValue[2]=gap;return observationValue;
 };
 const deltaX=u=>{let sum=0;for(const r of observed)sum+=r.weight*observation(r.view,u)[0];return sum;};
 // Each acquired observation already measures the complete opening motion
 // of its commissures from contact. Blend that displacement with the V1
 // displacement, rather than adding it to V1's already rounded endpoints.
 // The same closed datum is used for X and the observed mean below.
 // Angular-only archives keep their earlier exact frontal bypass above.
 const leftDelta=deltaX(-.5),rightDelta=deltaX(.5);
 const baseLeft=left+observedMass*(closed[0]-left),baseRight=right+observedMass*(closed[8]-right);
 const a=Math.fround(baseLeft+leftDelta),b=Math.fround(baseRight+rightDelta);
 need(a<0&&b>0&&b>a,'Mobile commissures leave the physical mouth axis');
 const centreU=-a/(b-a)-.5,sourceCentre=new Map(observed.map(r=>[r.view,observation(r.view,centreU)[2]]));
 if(opening>0)need([...sourceCentre.values()].every(v=>v>0),'Mobile source has no observed central aperture');
 const restBounds=prepareObservedContactBounds(closed,true),liveBounds=prepareObservedContactBounds(old,physicalContact.contact);
 const oldCentre=liveBounds(0),oldGap=oldCentre[1]-oldCentre[0];
 const restValue=[0,0],liveValue=[0,0];
 const rawValue=[0,0];
 const at=(u,l,r)=>u===-.5?l:u===.5?r:l+(r-l)*(u+.5);
 const raw=u=>{
  const closedX=at(u,closed[0],closed[8]),rest=restBounds.into(closedX,restValue);
  // A complete measured grid has exactly unit mass. Its old live branch
  // contributes zero; retain the same addition (including signed zero) while
  // avoiding two PCHIP evaluations at every adaptive native probe.
  let mean=0+rest[0],gap=0,live=null;
  if(observedMass!==1){
   const x=at(u,left,right),t=Math.min(1,Math.abs(x)/.5),shift=physicalContact.centreShift*(1-t*t*(3-2*t));
   live=liveBounds.into(x,liveValue);mean=(1-observedMass)*((live[0]+live[1])/2+shift)+observedMass*rest[0];
  }
  for(const r of observed){const o=observation(r.view,u);mean+=r.weight*o[1];if(opening>0)gap+=r.weight*o[2]/sourceCentre.get(r.view);}
  // When the old edge pair loses a positive subpixel separation, use the
  // normalized acquired shape as its limit. The independent V1 gap survives;
  // no ellipse, minimum opening or contact reclassification is introduced.
  if(observedMass!==1)gap+=oldGap>0?(1-observedMass)*(live[1]-live[0])/oldGap:(1-observedMass)*gap/observedMass;
  if(u===-.5||u===.5)gap=0;
  need(finite(mean)&&finite(gap)&&gap>=0,'Mobile labial interpolation crossed');rawValue[0]=mean;rawValue[1]=gap;return rawValue;
 };
 const central=opening<=0?1:raw(centreU)[1];need(central>0,'Mobile aperture normalization collapsed');
 // Compiled native probes are already sorted and unique. Insert only the
 // moving centre, preserving the exact old ordering and floating values.
 const sourceProbes=mobile.probeKnots??[...new Set([...mobile.knots,...Array.from({length:257},(_,i)=>-.5+i/256)])].toSorted((a,b)=>a-b);
 const probes=[];let inserted=false;
 for(const u of sourceProbes){
  if(!inserted&&centreU<=u){probes.push(a+(b-a)*(centreU+.5));inserted=true;if(centreU===u)continue;}
  probes.push(u===-.5?a:u===.5?b:a+(b-a)*(u+.5));
 }
 if(!inserted)probes.push(a+(b-a)*(centreU+.5));
 // The sorted native probes are fixed for this fit. Keep their exact values
 // in projector-owned storage and reuse them as the adaptive fit adds knots.
 if(!scratch.probeValues||scratch.probeValues.length<2*probes.length)
  scratch.probeValues=new Float64Array(2*probes.length);
 const probeValues=scratch.probeValues,evaluate=x=>raw(x===a?-.5:x===b?.5:(x-a)/(b-a)-.5);
 for(let i=0;i<probes.length;i++){
  const q=evaluate(probes[i]);
  probeValues[2*i]=q[0];probeValues[2*i+1]=q[1]/central;
 }
 const extraKnots=new Map(),values=x=>{
  let lo=0,hi=probes.length;
  while(lo<hi){
   const mid=(lo+hi)>>>1;
   if(probes[mid]<x)lo=mid+1;else hi=mid;
  }
  if(probes[lo]===x)return {mean:probeValues[2*lo],gap:probeValues[2*lo+1]};
  let value=extraKnots.get(x);
  if(value===undefined){
   const q=evaluate(x);value={mean:q[0],gap:q[1]/central};extraKnots.set(x,value);
  }
  return value;
 };
 const budget=.25,measureError=prepareApertureFitError(probes,probeValues,nativeScale,positiveGap,budget);
 const initial=[...new Set([a,a+(b-a)*.25,0,a+(b-a)*.5,a+(b-a)*.75,b])].toSorted((a,b)=>a-b);
 let knots=initial,ribbon,maximum=0,batch=true;
 for(;;){
  const v=knots.map(values);
  try{ribbon=compileApertureRibbon({x:knots,mean:v.map(q=>q.mean),gap:v.map(q=>q.gap),apertureScale:positiveGap});}
  catch(error){if(batch&&error instanceof RangeError){batch=false;knots=initial;continue;}throw error;}
  const error=measureError(ribbon);maximum=error.maximum;
  if(maximum<=budget)break;
  // Repair independent intervals together. All probes are rechecked after
  // compiling; adjacent PCHIP slopes may change when either knot is inserted.
  const count=Math.min(batch?4:1,APERTURE_RIBBON_MAX_KNOTS-knots.length);
  const additions=(batch?error.violations.toSorted((a,b)=>b.maximum-a.maximum):[{worst:error.worst}]).slice(0,count).map(e=>e.worst).filter(x=>!knots.includes(x));
  if(!additions.length){
   // Grouped refinement must never reject an input accepted by the original
   // greedy fit. Restart it with the same source cache and strict error test.
   if(batch){batch=false;knots=initial;continue;}
   need(false,'Mobile runtime fit exceeds quarter-native-pixel budget');
  }
  knots=[...knots,...additions].toSorted((a,b)=>a-b);
 }
 // Keep the acquired exterior and its CURRENT commissure frame together.
 // Subtracting each view's neutral outer shape independently of its inner
 // seam can invert their margin when that neutral photograph has a deep fold.
 // Only the explicit new transport contract changes this legacy projection.
 const coupled=usesNativeExteriorTransport(mobile.exteriorTransport);
 const outerContour=coupled?coupledMobileExterior(observed.map(({view,weight})=>({weight,frame:samplers[view].nowFrame,outer:samplers[view].now.outer})),vector,ribbon):null;
 const outerDisplacement=mobile.hasExternalMaterial&&!coupled?new Float32Array(40):null;
 if(outerDisplacement){
  const delta=[0,0];
  for(const {view,weight}of observed){
   const now=samplers[view].now,base=mobile.prepareSample({view,width:0,opening:0});
   need(now.outer?.length===20&&base.outer?.length===20,'Measured external material missing');
   for(let k=0;k<20;k++){
    vector(now.outer[k][0]-base.outer[k][0],now.outer[k][1]-base.outer[k][1],delta);
    outerDisplacement[2*k]+=weight*delta[0];outerDisplacement[2*k+1]+=weight*delta[1];
   }
  }
 }
 const contour=new Float32Array(16);
 for(let k=0;k<5;k++){const x=k===0?ribbon.x[0]:k===4?ribbon.x.at(-1):a+(b-a)*k/4,q=apertureRibbonAt(ribbon,x);need(q.inside,'Mobile contour leaves its compiled domain');contour.set([x,q.upper],k*2);if(k>0&&k<4)contour.set([x,q.lower],(8-k)*2);}
 return {ribbon,contour,...(outerDisplacement?{outerDisplacement}:{}),...(outerContour?{outerContour}:{}),centreShift:0,contact:opening<=0,quantizedContact:false,sourcePhases,opticalWeights,diagnostic:{kind:'observed-commissure-frame-mobile-morph-v2',angularMass,observedMass,hasFrontalObservations:mobile.hasFrontalObservations===true,phase,sourcePhases,responseStates,commissureComposition:{kind:relativeClosedFrame?'posed-closed-frame-relative-opening-v1':'closed-datum-convex-opening-displacements-v1',closed:[closed[0],closed[8]],frontal:[left,right],observedOpeningDelta:[leftDelta,rightDelta],blendedDatum:[baseLeft,baseRight],result:[a,b]},positiveGap,oldPositiveEdgesResolved:oldGap>0,centralGap:apertureRibbonAt(ribbon,0).gap,maximumAdditionalSampledErrorNativePx:maximum,continuousErrorCertified:false,knots:ribbon.count,projectionAnatomyAccepted:false}};
}

/** One similarity carries the complete current observed envelope onto the
 * final physical commissures. It never edits the aperture, native points,
 * source pixels, or their alpha. No per-view neutral margin is subtracted. */
export function coupledMobileExterior(observations,vector,ribbon){
 const frame=[0,0,0,0],outer=new Float64Array(40),q=[0,0];
 for(const {weight,frame:f,outer:points}of observations){
  need(f?.length===4&&points?.length===20&&finite(weight)&&weight>=0,'Invalid coupled native exterior');
  vector(f[0],f[1],q);frame[0]+=weight*q[0];frame[1]+=weight*q[1];
  vector(f[2],f[3],q);frame[2]+=weight*q[0];frame[3]+=weight*q[1];
  points.forEach((p,k)=>{vector(p[0],p[1],q);outer[2*k]+=weight*q[0];outer[2*k+1]+=weight*q[1];});
 }
 const a=ribbon.x[0],b=ribbon.x.at(-1),ay=apertureRibbonAt(ribbon,a).mean,by=apertureRibbonAt(ribbon,b).mean;
 const tx=b-a,ty=by-ay,den=frame[2]*frame[2]+frame[3]*frame[3];
 need(den>0&&finite(den)&&tx>0,'Coupled native commissure frame collapsed');
 const real=(tx*frame[2]+ty*frame[3])/den,imag=(ty*frame[2]-tx*frame[3])/den;
 const out=new Float32Array(40);
 for(let k=0;k<20;k++){
  const x=outer[2*k]-frame[0],y=outer[2*k+1]-frame[1];
  out[2*k]=(a+b)*.5+real*x-imag*y;out[2*k+1]=(ay+by)*.5+imag*x+real*y;
 }
 return out;
}
