import {prepareMouthBankProgram} from './MouthBankRenderer.mjs';
import {decodeOwnedRuntimePortrait,decodeRuntimePortrait} from './runtime-codec.mjs';
import {preparePortraitMaterials} from './portrait-materials.mjs';
import {resolvePortraitRefinements} from './portrait-refinements.mjs';
import {applyPortraitHair} from '../../appearance/portrait-hair.mjs';
const prepared=new WeakMap();
function storePreparedPortrait(archiveBytes,data){
 const token=Object.freeze({archiveBytes,dispose(){prepared.set(token,null);}});
 prepared.set(token,data);
 return token;
}

/** A renderer owns its lease while callers can dispose their source independently. */
export function retainPreparedPortrait(source){
 return storePreparedPortrait(source.archiveBytes,readPreparedPortrait(source));
}

/** A makeup lease supports texture updates without retaining hair or other unused pixels.
 * @param {object} source
 * @param {(materials: any) => any} selectMaterials
 */
export function retainPreparedMakeup(source,selectMaterials){
 const {decoded,materials}=readPreparedPortrait(source);
 return storePreparedPortrait(source.archiveBytes,{decoded,materials:selectMaterials(materials)});
}

/** Opaque, explicitly disposable CPU data. Never retains a GPU or render loop. */
export async function preparePortraitSource(bytes,options={}){
 const shared=options.baseData;
 const decode=options.owned?decodeOwnedRuntimePortrait:decodeRuntimePortrait;
 if(options.hair&&!shared)throw new TypeError('Prepared base required for hair');
 let observedBindings,observedFields,materialRequest;
 const controller=new AbortController(),signal=options.signal?AbortSignal.any([options.signal,controller.signal]):controller.signal;
 const prepare=decoded=>{
  const m=decoded.manifest;
  const settings={precomputeEyes:options.precomputeEyes,separateEyeReflections:true,
   portraitRefinements:resolvePortraitRefinements(undefined,!!m.motionRig?.surfaceDepth),hairRelief:!!m.hairVolume?.fiberRegistration};
  if(options.prepareMaterials&&!shared){
   const {rig,...data}=decoded;
   return options.prepareMaterials({...data,rig:{manifest:rig.manifest,media:rig.media,plan:{routes:rig.plan.routes}}},settings,signal);
  }
  return preparePortraitMaterials(decoded,{...settings,shared,signal});
 };
 try{
  const decoded=options.hair?await applyPortraitHair(shared.decoded,options.hair,{baseSha256:options.baseSha256,signal}):
   await decode(bytes,{signal,headOnly:true,imageDigests:options.imageDigests,previousGeometry:shared?.decoded.geometry,validateGeometry:options.validateGeometry,onObservedBindings:(bindings,fields)=>{observedBindings=bindings;observedFields=fields;},onMaterials:data=>{
    if(shared)data.manifest.motionRig.landmarks=shared.decoded.manifest.motionRig.landmarks;
    materialRequest=prepare(data);
    // The archive still has independent observed-head and body checks.
    materialRequest.catch(()=>{});
   }}),m=decoded.manifest;
  signal.throwIfAborted();
  await prepareMouthBankProgram(m.mouthBank);
  signal.throwIfAborted();
  options.onDecoded?.(m);
  const materials=await (materialRequest??prepare(decoded));
  signal.throwIfAborted();
  return storePreparedPortrait(bytes.byteLength,{decoded,materials,observedBindings,observedFields});
 }finally{
  controller.abort();
  await materialRequest?.catch(()=>{});
 }
}
export function isPreparedPortrait(source){return source!==null&&typeof source==='object'&&prepared.has(source);}
export function readPreparedPortrait(source){const data=prepared.get(source);if(data===null)throw new DOMException('Prepared portrait disposed','AbortError');return data;}
