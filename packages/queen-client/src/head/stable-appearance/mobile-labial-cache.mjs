import {projectMobileLabialAperture} from './mobile-labial-projection.mjs';

const copy=value=>value===null?null:{...value,contour:value.contour.slice(),...(value.outerDisplacement?{outerDisplacement:value.outerDisplacement.slice()}:{}),...(value.outerContour?{outerContour:value.outerContour.slice()}:{}),sourcePhases:[...value.sourcePhases],opticalWeights:[...value.opticalWeights],diagnostic:structuredClone(value.diagnostic)};
/** Renderer-local, bounded exact memoization. Two entries keep the canonical
 * mandible and the displayed aperture independently. Never quantize controls;
 * never expose a cached mutable contour or diagnostic to its consumer. */
export function createMobileLabialProjector(mobile){
 const entries=[],scratch={};
 return request=>{
  const p=request.physicalContact;
  const key=[request.opening,request.width,request.phase,request.positiveGap,request.desiredCanthalGap,request.count,p?.contact,p?.quantizedContact,p?.centreShift];
  for(const a of [request.fields,request.weights,request.target,request.currentCanthalFrame,request.positiveLimitContour,p?.contour,p?.closedContour,p?.neutralClosedContour]){
   key.push(a?.length??null);if(a)for(const v of a)key.push(v);
  }
  const index=entries.findIndex(e=>e.key.length===key.length&&key.every((v,i)=>Object.is(v,e.key[i])));
  if(index!==-1){const [entry]=entries.splice(index,1);entries.unshift(entry);return copy(entry.value);}
  const value=projectMobileLabialAperture(mobile,request,scratch);
  entries.unshift({key,value:copy(value)});if(entries.length>2)entries.pop();
  return value;
 };
}
