import {compileApertureRibbon,apertureRibbonAt,prepareApertureRibbonSampler} from './aperture-ribbon.mjs';
import {localC1Sample,prepareLocalC1Sampler} from './local-c1.mjs';

export const OBSERVED_MOBILE_LABIAL='observed-angular-mobile-labial-v1';
export const OBSERVED_FULL_MOBILE_LABIAL='observed-five-view-mobile-labial-v2';
export const OBSERVED_MOBILE_LABIAL_MATERIAL='observed-five-view-mobile-labial-material-v3';
export const NATIVE_EXTERIOR_TRANSPORT='constant-boundary-displacement-v1';
export const NATIVE_UPPER_SKIN_TRANSPORT='boundary-displacement-upper-skin-v2';
export const NATIVE_UPPER_SKIN_CLEARANCE_TRANSPORT='boundary-displacement-upper-skin-clearance-v3';
export const NATIVE_COMMISSURAL_SKIN_TRANSPORT='boundary-displacement-commissural-skin-v4';
export const NATIVE_EXTENDED_COMMISSURAL_TRANSPORT='boundary-displacement-commissural-skin-v5';
export const NATIVE_SUBLABIAL_SKIN_TRANSPORT='boundary-displacement-sublabial-skin-v6';
export const NATIVE_LOCAL_SKIN_TRANSPORT='boundary-displacement-local-skin-v7';
export const NATIVE_TAPERED_LIP_TRANSPORT='boundary-displacement-tapered-lip-v8';
export const NATIVE_SKIN_JUNCTION_TRANSPORT='boundary-displacement-local-junction-v9';
export const usesNativeLocalSkin=value=>value===NATIVE_LOCAL_SKIN_TRANSPORT||value===NATIVE_TAPERED_LIP_TRANSPORT;
export const usesNativeSkinClearance=value=>value===NATIVE_UPPER_SKIN_CLEARANCE_TRANSPORT||value===NATIVE_COMMISSURAL_SKIN_TRANSPORT||value===NATIVE_EXTENDED_COMMISSURAL_TRANSPORT||value===NATIVE_SUBLABIAL_SKIN_TRANSPORT||value===NATIVE_SKIN_JUNCTION_TRANSPORT;
export const usesNativeExteriorTransport=value=>value===NATIVE_EXTERIOR_TRANSPORT||value===NATIVE_UPPER_SKIN_TRANSPORT||usesNativeLocalSkin(value)||usesNativeSkinClearance(value);
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const same=(a,b)=>Array.isArray(a)&&b?.length===a.length&&a.every((v,i)=>v===b[i]);
const frame=v=>Array.isArray(v)&&v.length===4&&v.every(finite)&&Math.hypot(...v.slice(2))>0;

function simpleOuterContour(points){
 const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const on=(a,b,p)=>orient(a,b,p)===0&&p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1]);
 for(let i=0;i<20;i++){
  const a=points[i],b=points[(i+1)%20];if(a[0]===b[0]&&a[1]===b[1])return false;
  for(let j=i+2;j<20;j++){
   if(i===0&&j===19)continue;
   const c=points[j],d=points[(j+1)%20],ac=orient(a,b,c),ad=orient(a,b,d),ca=orient(c,d,a),cb=orient(c,d,b);
   if(ac*ad<0&&ca*cb<0||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b))return false;
  }
 }return true;
}

/** The angular v1 contract retains frontal V1. Five-view v2 explicitly binds
 * nine additional frontal observations; it does not reinterpret older data.
 * Both retain the physical closed route. Native provenance and uncertainty
 * travel in the portrait, independently of visual qualification. */
export function validateObservedMobileLabial(data,bank){
 need(exact(data,['kind','baseRgbSha256','coordinateFrame','observations',...(data?.kind===OBSERVED_MOBILE_LABIAL_MATERIAL?['columnMapping']:[]),...(Object.hasOwn(data??{},'exteriorTransport')?['exteriorTransport']:[])])&&[OBSERVED_MOBILE_LABIAL,OBSERVED_FULL_MOBILE_LABIAL,OBSERVED_MOBILE_LABIAL_MATERIAL].includes(data.kind)&&hash(data.baseRgbSha256)&&data.baseRgbSha256===bank?.referenceRgbSha256,'Invalid mobile labial reference');
 if(Object.hasOwn(data,'exteriorTransport'))need(data.kind===OBSERVED_MOBILE_LABIAL_MATERIAL&&usesNativeExteriorTransport(data.exteriorTransport),'Unsupported native exterior transport');
 if(data.kind===OBSERVED_MOBILE_LABIAL_MATERIAL)need(data.columnMapping==='outer-landmark-columns-v1','Native material column mapping required');
 const c=data.coordinateFrame,contact=bank.observedClosedContact?.coordinateFrame;
 need(exact(c,['kind','referenceFrame','referenceCanthalFrame'])&&c.kind==='canthi-registered-mouth-chart-v1'&&contact&&same(c.referenceFrame,bank.anchors?.[0]?.reference?.frame)&&same(c.referenceFrame,contact.referenceFrame)&&same(c.referenceCanthalFrame,contact.referenceCanthalFrame),'Mobile labial anatomical frame differs');
 const views=data.kind!==OBSERVED_MOBILE_LABIAL?[0,1,2,3,4]:[1,2,3,4];
 need(Array.isArray(data.observations)&&data.observations.length===views.length*9,'Every declared mobile labial view requires all nine observations');
 const seen=new Set(),photos=new Set(),gaps=new Map();
 for(const o of data.observations){
  need(exact(o,['view','width','opening','sourceRgbSha256','nativeSha256','evidenceSha256','reviewSha256','nativeSize','uncertaintyNativePx','commissureUncertaintyNativePx','frame','input','fit',...(data.kind===OBSERVED_MOBILE_LABIAL_MATERIAL?['outer20','outerEvidenceSha256']:[])]),'Unknown mobile labial observation');
  const key=[o.view,o.width,o.opening].join(':'),anchor=bank.anchors?.find(a=>a.index===o.view),node=anchor?.nodes?.find(n=>n.width===o.width&&n.opening===o.opening);
  need(views.includes(o.view)&&[-1,0,1].includes(o.width)&&[0,.5,1].includes(o.opening)&&!seen.has(key)&&!photos.has(o.sourceRgbSha256),'Invalid or duplicate mobile labial grid node');seen.add(key);photos.add(o.sourceRgbSha256);
  if(o.view===0&&o.width===0&&o.opening===0)need(o.sourceRgbSha256===data.baseRgbSha256,'Frontal contact must bind the approved reference');
  need([o.sourceRgbSha256,o.nativeSha256,o.evidenceSha256,o.reviewSha256].every(hash)&&node?.sourceRgbSha256===o.sourceRgbSha256,'Mobile labial native photograph differs');
  need(Array.isArray(o.nativeSize)&&o.nativeSize.length===2&&o.nativeSize.every(v=>Number.isInteger(v)&&v>=2&&v<=8192)&&[o.uncertaintyNativePx,o.commissureUncertaintyNativePx].every(v=>finite(v)&&v>0&&v<=Math.max(...o.nativeSize)),'Explicit mobile labial native uncertainty required');
  need(frame(o.frame)&&o.frame.every(v=>Math.abs(v)<=4)&&o.frame[2]>0,'Invalid mobile labial commissure frame');
  need(exact(o.input,['x','mean','gap'])&&o.input.x?.[0]===-.5&&o.input.x.at(-1)===.5&&o.input.mean?.[0]===0&&o.input.mean.at(-1)===0,'Mobile labial knots must share their commissure frame');
  if(data.kind===OBSERVED_MOBILE_LABIAL_MATERIAL){
   need(hash(o.outerEvidenceSha256)&&Array.isArray(o.outer20)&&o.outer20.length===20&&o.outer20.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>finite(v)&&Math.abs(v)<=4)),'Bound external material contour required');
   need(simpleOuterContour(o.outer20),'External material contour self-intersects');
   need(o.outer20.reduce((a,p,i)=>{const q=o.outer20[(i+1)%20];return a+p[0]*q[1]-p[1]*q[0];},0)>0,'External material contour is reversed or collapsed');
  }
  const r=compileApertureRibbon(o.input);
  need(r.positive===(o.opening>0)&&apertureRibbonAt(r,0).gap>=(o.opening>0?Number.MIN_VALUE:0),'Mobile labial contact state differs');
  gaps.set(key,apertureRibbonAt(r,0).gap*o.frame[2]);
  const a=o.fit;
  need(exact(a,['nativePixelsPerLocalUnit','maximumSampledErrorNativePx','continuousErrorCertified'])&&finite(a.nativePixelsPerLocalUnit)&&a.nativePixelsPerLocalUnit>0&&finite(a.maximumSampledErrorNativePx)&&a.maximumSampledErrorNativePx>=0&&a.maximumSampledErrorNativePx<=o.uncertaintyNativePx&&a.continuousErrorCertified===false,'Mobile labial fit exceeds its native annotation budget');
 }
 for(const view of views)for(const width of [-1,0,1])need(gaps.get([view,width,.5].join(':'))>0&&gaps.get([view,width,1].join(':'))>gaps.get([view,width,.5].join(':')),'Native central opening response is not strictly increasing');
 return data;
}

/** Private immutable numeric snapshot. No source knots or bank descriptors are
 * retained, so a caller cannot change a checked shape after compilation. */
export function compileObservedMobileLabial(data,bank){
 validateObservedMobileLabial(data,bank);
 const views=data.kind!==OBSERVED_MOBILE_LABIAL?[0,1,2,3,4]:[1,2,3,4];
 const snapshot=structuredClone(data),nodes=new Map(snapshot.observations.map(o=>[[o.view,o.width,o.opening].join(':'),{...o,ribbon:compileApertureRibbon(o.input)}]));
 // Native curves are immutable. Precompute exact values at the fixed fit
 // probes; transformed abscissae not exactly in this table use the original
 // evaluator (no rounding, nearest-neighbour lookup or quantized cache key).
 const knots=Object.freeze([...new Set(snapshot.observations.flatMap(o=>o.input.x))].toSorted((a,b)=>a-b));
 const probeKnots=Object.freeze([...new Set([...knots,...Array.from({length:257},(_,i)=>-.5+i/256)])].toSorted((a,b)=>a-b));
 const probeIndex=new Map(probeKnots.map((u,i)=>[u,i]));
 for(const node of nodes.values()){
  node.probeMean=new Float64Array(probeKnots.length);node.probeGap=new Float64Array(probeKnots.length);
  const sample=prepareApertureRibbonSampler(node.ribbon);
  // Recovered probe coordinates can differ from the fixed grid by one ULP.
  // Reuse only exactly equal queries of this immutable native curve. A bounded
  // FIFO retains no pose approximation and cannot grow with animation length.
  let cache=null;
  node.sample={into(u,out){
   cache??={index:new Map(),keys:new Float64Array(2048),values:new Float64Array(4096),next:0};
   const hit=cache.index.get(u);
   if(hit!==undefined){out[0]=cache.values[2*hit];out[1]=cache.values[2*hit+1];return out;}
   sample.into(u,out);
   const slot=cache.next;if(cache.index.size===2048)cache.index.delete(cache.keys[slot]);
   cache.keys[slot]=u;cache.values[2*slot]=out[0];cache.values[2*slot+1]=out[1];cache.index.set(u,slot);cache.next=(slot+1)%2048;return out;
  }};
  probeKnots.forEach((u,i)=>{const q=sample(u);node.probeMean[i]=q.mean;node.probeGap[i]=q.gap;});
 }
 const unitsPerIOD=Math.hypot(...snapshot.coordinateFrame.referenceCanthalFrame.slice(2))/Math.hypot(...snapshot.coordinateFrame.referenceFrame.slice(2));
 for(const node of nodes.values())node.centralGap=apertureRibbonAt(node.ribbon,0).gap*node.frame[2]/unitsPerIOD;
 const central=(view,width,opening)=>nodes.get([view,width,opening].join(':')).centralGap;
 for(const view of views)for(const width of [-1,0,1])need(central(view,width,.5)>0&&central(view,width,1)>central(view,width,.5),'Native central opening response is not strictly increasing');
 return Object.freeze({exteriorTransport:data.exteriorTransport,relativeClosedFrame:data.kind===OBSERVED_MOBILE_LABIAL_MATERIAL,hasExternalMaterial:data.kind===OBSERVED_MOBILE_LABIAL_MATERIAL,hasFrontalObservations:views.includes(0),referenceFrame:Object.freeze([...snapshot.coordinateFrame.referenceFrame]),referenceCanthalFrame:Object.freeze([...snapshot.coordinateFrame.referenceCanthalFrame]),knots,probeKnots,maximumNativePixelsPerLocalUnit:Math.max(...snapshot.observations.map(o=>o.fit.nativePixelsPerLocalUnit)),closedOrigin(view){
  need(views.includes(view),'Acquired closed origin required');return nodes.get([view,0,0].join(':')).frame.slice(0,2);
 },openingPhase({view,width,desiredCanthalGap}){
  need(views.includes(view)&&finite(width)&&Math.abs(width)<=1&&finite(desiredCanthalGap)&&desiredCanthalGap>=0,'Invalid native opening response request');
  const w0=width<0?-1:0,t=width-w0,weight=t*t*(3-2*t),values=[0,.5,1].map(opening=>(1-weight)*central(view,w0,opening)+weight*central(view,w0+1,opening));
  need(desiredCanthalGap<=values[2],'Physical opening exceeds the acquired gap');
  if(desiredCanthalGap===0)return {phase:0,desiredCanthalGap,sourceCanthalGap:0,maximumCanthalGap:values[2]};
  const radius=.04,firstBand=2*values[1]*radius;let phase;
  if(desiredCanthalGap<=firstBand){
   // The first local Hermite band is y=firstBand*t²(2-t). Inverting its
   // normalized polynomial avoids a fixed bisection floor for tiny commands.
   const q=desiredCanthalGap/firstBand;let x=Math.sqrt(q/2);
   for(let i=0;i<9;i++)x+=(q-x*x*(2-x))/(x*(4-3*x));
   phase=x*radius;
  }else{
   const sample=prepareLocalC1Sampler([0,.5,1],values,radius,true);
   let lo=radius,hi=1;for(let i=0;i<50;i++){const m=(lo+hi)/2;if(sample(m)<desiredCanthalGap)lo=m;else hi=m;}phase=(lo+hi)/2;
  }
  need(finite(phase)&&phase>0&&phase<=1,'Positive source phase is unresolved');
  return {phase,desiredCanthalGap,sourceCanthalGap:localC1Sample([0,.5,1],values,phase,radius,true),maximumCanthalGap:values[2]};
 },prepareSample({view,width,opening}){
  // A projection samples hundreds of abscissae at the same native phase.
  // Select the same nodes and accumulate their constant frame once. Keep the
  // legacy arithmetic order for every mean/gap and return independent frames.
  need([view,width,opening].every(finite)&&views.includes(view)&&width>=-1&&width<=1&&opening>=0&&opening<=1,'Mobile labial request outside acquired domain');
  const w0=width<0?-1:0,o0=opening<.5?0:.5,tw=width-w0,to=(opening-o0)*2,s=t=>t*t*(3-2*t),weights=[];
  for(const [w,a]of [[w0,1-s(tw)],[w0+1,s(tw)]])for(const [o,b]of [[o0,1-s(to)],[o0+.5,s(to)]])if(a*b>0)weights.push([nodes.get([view,w,o].join(':')),a*b]);
  need(opening<=0||weights.some(([node])=>node.opening>0),'Positive mobile labial phase underflows its interpolation');
  const frame=[0,0,0,0];
  for(const [node,weight]of weights)frame.forEach((_,i)=>frame[i]+=node.frame[i]*weight);
  const samplers=weights.map(([node,weight])=>[node.sample,weight,node.probeMean,node.probeGap]);
  const native=[0,0],into=(u,out)=>{
   need(finite(u)&&u>=-.5&&u<=.5,'Mobile labial request outside acquired domain');
   let mean=0,gap=0;const index=probeIndex.get(u);
   for(const [sample,weight,means,gaps]of samplers){if(index!==undefined){mean+=means[index]*weight;gap+=gaps[index]*weight;}else{sample.into(u,native);mean+=native[0]*weight;gap+=native[1]*weight;}}
   out[0]=mean;out[1]=gap;return out;
  };
  const shape=[0,0],sample=u=>{into(u,shape);return {frame:frame.slice(),mean:shape[0],gap:shape[1]};};
  const outer=weights[0][0].outer20?Array.from({length:20},(_,k)=>[0,1].map(axis=>weights.reduce((sum,[node,weight])=>sum+node.outer20[k][axis]*weight,0))):null;
  Object.defineProperties(sample,{frame:{value:Object.freeze(frame)},outer:{value:outer&&Object.freeze(outer.map(Object.freeze))},into:{value:into}});return Object.freeze(sample);
 },sample({view,width,opening,u}){
  need([view,width,opening,u].every(finite)&&views.includes(view)&&width>=-1&&width<=1&&opening>=0&&opening<=1&&u>=-.5&&u<=.5,'Mobile labial request outside acquired domain');
  const w0=width<0?-1:0,o0=opening<.5?0:.5,tw=width-w0,to=(opening-o0)*2,s=t=>t*t*(3-2*t),weights=[];
  for(const [w,a]of [[w0,1-s(tw)],[w0+1,s(tw)]])for(const [o,b]of [[o0,1-s(to)],[o0+.5,s(to)]])if(a*b>0)weights.push([nodes.get([view,w,o].join(':')),a*b]);
  const result={frame:[0,0,0,0],mean:0,gap:0};
  for(const [node,weight]of weights){const p=apertureRibbonAt(node.ribbon,u);result.frame.forEach((_,i)=>result.frame[i]+=node.frame[i]*weight);result.mean+=p.mean*weight;result.gap+=p.gap*weight;}
  need(opening<=0||weights.some(([node])=>node.opening>0),'Positive mobile labial phase underflows its interpolation');
  return result;
 }});
}
