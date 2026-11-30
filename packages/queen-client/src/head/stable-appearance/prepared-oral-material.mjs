/** V2 adds explicit derived-donor provenance, without changing the V1 atlas
 * layout or speech transport. Old archives retain exactly their old path. */
import {validatePhotographicOralMaterial,isPhotographicOralMaterial} from './photographic-oral-material.mjs';
import {validatePhotographicOralScene,isPhotographicOralScene} from './photographic-oral-scene.mjs';
export function isPreparedOralMaterial(value){return value?.kind==='prepared-oral-material-v1'||value?.kind==='prepared-oral-material-v2'||isPhotographicOralMaterial(value)||isPhotographicOralScene(value);}
export function validatePreparedOralMaterial(value){
 if(isPhotographicOralScene(value))return validatePhotographicOralScene(value);
 if(isPhotographicOralMaterial(value))return validatePhotographicOralMaterial(value);
 const need=(ok,message)=>{if(!ok)throw new RangeError(message);};
 const exact=(v,keys)=>need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing prepared oral material property');
 need(isPreparedOralMaterial(value),'Unsupported prepared oral material');
 const derived=value.kind==='prepared-oral-material-v2';exact(value,['kind','tongueTone',...(derived?['donor']:[]),...(derived&&Object.hasOwn(value,'photographicTissue')?['photographicTissue']:[])]);
 if(Object.hasOwn(value,'photographicTissue'))need(derived&&value.photographicTissue===true,'Photographic tissue requires the explicit donor contract');
 need(Array.isArray(value.tongueTone)&&value.tongueTone.length===3&&value.tongueTone.every(v=>Number.isFinite(v)&&v>0&&v<=255),'Invalid tongue material tone');
 if(derived){
  const d=value.donor,hashes=['sourcePhotoSha256','sourceRgbSha256','generatedRgbSha256','generationSha256','evidenceSha256'];
  exact(d,['kind',...hashes]);need(d.kind==='generated-oral-donor-v1','Unsupported oral donor kind');
  for(const key of hashes)need(typeof d[key]==='string'&&/^[a-f0-9]{64}$/.test(d[key]),'Invalid oral donor provenance');
  need(d.sourceRgbSha256!==d.generatedRgbSha256,'Generated oral donor must identify its derived photograph');
 }
 return value;
}
