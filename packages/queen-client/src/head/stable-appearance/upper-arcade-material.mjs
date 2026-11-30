import {fitUpperArcadeProfile,blendUpperArcadeProjections,projectUpperArcadePoint} from './upper-arcade-projection.mjs';
const need=(p,m)=>{if(!p)throw new RangeError(m);};
export const UPPER_ARCADE_PROJECTION_KIND='observed-global-upper-arcade-projection-v1';
export const ARCADE_CONTEXT_PROJECTION_KIND='observed-global-upper-arcade-projection-v2';
export const UPPER_ARCADE_UNIFORMS=['oralUpperFields[0]','oralUpperSameNativeContext'];
/** Optional policy: one quadratic vertical shear of each entire photograph,
 * fixed at the maxillary datum. Native visibility is independent of the field.
 * The bounded photographed context is not an assertion of anatomical rigidity. */
export function validateUpperArcadeProjection(policy,scene){
 const lowerContext=policy?.kind===ARCADE_CONTEXT_PROJECTION_KIND;
 need(policy&&Object.keys(policy).sort().join(',')===(lowerContext?'contextPairs,evidenceSha256,kind,lowerContextPairs':'contextPairs,evidenceSha256,kind'),'Unknown or missing upper-arcade projection policy');
 need((lowerContext||policy.kind===UPPER_ARCADE_PROJECTION_KIND)&&/^[a-f0-9]{64}$/.test(policy.evidenceSha256),'Bound upper-arcade projection policy required');
 need(scene.kind==='photographic-oral-scene-v3','Global upper projection requires scene v3');
 const by=new Map(scene.observations.map(o=>[o.id,o]));
 for(const v of scene.views)need(by.get(v.support?.upper)?.wholeUpperArcade,'Every acquired view needs a whole upper owner');
 need(Array.isArray(policy.contextPairs)&&policy.contextPairs.length<=scene.views.length,'Bound same-native context pairs required');
 const used=new Set();
 for(const p of policy.contextPairs){
  need(p&&Object.keys(p).sort().join(',')==='buccal,upper'&&!used.has(p.upper),'Unique explicit context owner required');used.add(p.upper);
  const v=scene.views.find(v=>v.support.upper===p.upper),a=by.get(p.upper),b=by.get(p.buccal);
  need(v&&v.buccalObservation===p.buccal&&b?.role==='buccal'&&a.sourceRgbSha256===b.sourceRgbSha256&&a.generationSha256===b.generationSha256,'Context must share the exact observed photograph and view');
 }
 if(lowerContext){
  need(Array.isArray(policy.lowerContextPairs)&&policy.lowerContextPairs.length<=scene.views.length,'Bound lower context pairs required');
  const usedLower=new Set();
  for(const p of policy.lowerContextPairs){
   need(p&&Object.keys(p).sort().join(',')==='buccal,lower'&&!usedLower.has(p.lower),'Unique explicit lower context owner required');usedLower.add(p.lower);
   const v=scene.views.find(v=>v.support?.lower===p.lower),a=by.get(p.lower),b=by.get(p.buccal);
   need(v&&v.buccalObservation===p.buccal&&a?.role==='support'&&a.plate==='lower'&&b?.role==='buccal'&&a.sourceRgbSha256===b.sourceRgbSha256&&a.generationSha256===b.generationSha256,'Lower context must share the exact observed photograph and view');
  }
 }
 return policy;
}
export function compileUpperArcadeProjection(scene){
 validateUpperArcadeProjection(scene.upperArcadeProjection,scene);
 const profiles=new Map(scene.observations.filter(o=>o.wholeUpperArcade).map(o=>[o.id,fitUpperArcadeProfile(o.wholeUpperArcade.lowerBoundary,o.registration)]));
 const pairs=new Map(scene.upperArcadeProjection.contextPairs.map(p=>[p.upper,p.buccal]));
 return {profiles,sample(frame){
  if(!frame)return null;
  const cs=frame.contributions??[{weight:1,frame}],fields=blendUpperArcadeProjections(cs.map(c=>{const owner=c.frame.support?.upper;need(owner&&profiles.has(owner.observation.id),'Acquired whole upper owner required');return{weight:c.weight,profile:profiles.get(owner.observation.id),shift:owner.shift};}));
  return fields.map((field,i)=>{const f=cs[i].frame,o=f.support.upper.observation;return{...field,owner:o.id,sameNativeContext:pairs.get(o.id)===f.buccal?.observation.id,contacts:o.wholeUpperArcade.contactPoints.map(p=>projectUpperArcadePoint(field,p))};});
 }};
}
const GLSL=`
uniform vec3 oralUpperFields[3];uniform vec3 oralUpperSameNativeContext;
float oralUpperShapeShift(int view,float x){vec3 f=oralUpperFields[view];float u=x-f.x;return u*(f.y+u*f.z);}
vec2 oralUpperSourcePoint(int view,vec2 p){return p-oralSceneShifts[view*oralSceneStride+3].xy-vec2(0.,oralUpperShapeShift(view,p.x));}
`;
export function withUpperArcadeProjectionFragment(source){
 const edits=[
 ['vec4 oralSceneIndependentSupport(int view,vec2 p){',GLSL+'vec4 oralSceneIndependentSupport(int view,vec2 p){'],
 ['upper=oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);','upper=oralScenePhoto(row+3,oralUpperSourcePoint(view,p));'],
 ['vec2 cuts=vec2(whole?ownerCut+oralSceneShifts[row+3].y:a.x+shifts.y,b.y+shifts.w);','float upperShapeShift=oralUpperShapeShift(view,p.x);vec2 cuts=vec2(whole?ownerCut+oralSceneShifts[row+3].y+upperShapeShift:a.x+shifts.y,b.y+shifts.w);'],
 ['if(whole)upperPhoto=oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);','if(whole)upperPhoto=oralScenePhoto(row+3,oralUpperSourcePoint(view,p));'],
 ['vec4 oralSceneSample(vec2 p,vec3 uv){',`vec4 oralObservedUnstrainedContext(int view,vec2 p){int row=view*oralSceneStride+3;vec2 q=oralUpperSourcePoint(view,p);float cut;if(!oralSceneUpperCut(row,q.x,cut)||q.y<cut)return vec4(0.);vec4 context=oralScenePhoto(row,q);if(oralUpperSameNativeContext[view]>0.)context+=(1.-context.a)*oralScenePhoto(view*oralSceneStride+5,q);return context;}\nvec4 oralSceneSample(vec2 p,vec3 uv){`],
 ['vec4 native=oralSceneView(view,p);if(oralSceneStride==6)','vec4 native=oralSceneView(view,p);native+=(1.-native.a)*oralObservedUnstrainedContext(view,p);if(oralSceneStride==6)'],
 ];
 for(const [from,to]of edits){need(source.split(from).length===2,'Upper projection shader hook changed');source=source.replace(from,to);}
 return source;
}
