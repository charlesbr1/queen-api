import {readJson,canonical} from '../photo-pipeline/lib/files.mjs';

const need=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>canonical(a)===canonical(b);

/** A photograph used by both lips and oral material has one reviewed edge.
 * Separately valid preparations must not silently disagree on that edge. */
export async function verifySharedCavityBoundaries(preparation,rows){
 const records=[];
 async function read(record){
  need(record&&typeof record.path==='string','Bound cavity evidence required');
  const result=await readJson(record.path,{expected:record});
  records.push(result.record);return result.value;
 }
 const proof=await read(preparation.evidence),scene=preparation.scene;
 need(proof.kind==='native-photographic-oral-scene-preparation-evidence-v1',
  'Native cavity preparation evidence required');
 need(same(await read(proof.sceneFile),scene),'Cavity scene differs from its preparation');
 need(Array.isArray(proof.observations)&&proof.observations.length===scene.observations.length&&
  Array.isArray(preparation.materials)&&preparation.materials.length===scene.observations.length,
  'Cavity observation evidence is incomplete');
 const reviewed=rows.filter(row=>row.observedCavityBoundary||row.observedMobileLabialBoundary),bySha=new Map(reviewed.map(row=>[row.rgb.sha256,row]));
 need(bySha.size===reviewed.length,'Ambiguous reviewed lip photograph');
 const shared=[];
 for(const [index,observation] of scene.observations.entries()){
  const record=proof.observations[index],material=preparation.materials[index];
  need(record.sha256===observation.evidenceSha256,'Oral observation evidence differs');
  const measured=await read(record);
  need(measured.sourceRgb?.sha256===observation.sourceRgbSha256,
   'Oral observation belongs to another photograph');
  need(material.imageRef===index&&same(measured.png,material.png)&&same(measured.premultiplied,material.rgba),
   'Oral material differs from its boundary evidence');
  const row=bySha.get(observation.sourceRgbSha256);if(!row)continue;
  const boundary=row.observedMobileLabialBoundary??row.observedCavityBoundary,binding=measured.cavityBoundary?.binding;
  need(binding,'Shared photograph has different oral and lip cavity boundaries');
  const mobile=!!boundary.trace,oralMobile=!!binding.trace;
  const identicalEvidence=mobile===oralMobile&&same(mobile?binding.trace:binding.contour,mobile?boundary.trace:boundary.contour)&&same(binding.review,boundary.review);
  if(!identicalEvidence){
   // A cavity contour and the new mobile-lip observable may bind the exact
   // same native vertices under distinct typed reviews. Prove equality in
   // native pixel coordinates; neither a tolerance nor alpha can stand in
   // for this anatomical link. Two divergent traces still fail closed.
   const lip=await read(boundary.trace??boundary.contour),oral=await read(binding.trace??binding.contour);
   const kinds=['observed-native-cavity-contour-v1','observed-native-mobile-labial-boundary-v1'];
   need(mobile!==oralMobile&&kinds.includes(lip.kind)&&kinds.includes(oral.kind)&&
    lip.sourceRgbSha256===row.rgb.sha256&&oral.sourceRgbSha256===row.rgb.sha256&&
    same(lip.native,oral.native)&&same(lip.size,oral.size)&&same(lip.upper,oral.upper)&&same(lip.lower,oral.lower),
    'Shared photograph has different oral and lip cavity boundaries');
   await read(boundary.review);await read(binding.review);
  }
  shared.push({observationId:observation.id,sourceRgbSha256:row.rgb.sha256,
   ...(mobile?{trace:boundary.trace}:{contour:boundary.contour}),review:boundary.review,oralEvidence:record,
   ...(!identicalEvidence?{relation:'exact-native-vertices-across-typed-observables',oralBoundary:binding}:{})});
 }
 return {records,evidence:{kind:'shared-lip-oral-cavity-boundaries-v1',
  oralPreparation:preparation.evidence,sharedObservations:shared}};
}
