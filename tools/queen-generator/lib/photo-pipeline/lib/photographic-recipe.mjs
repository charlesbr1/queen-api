import {canonical, fileRecord} from './files.mjs';
import {requireThat} from './errors.mjs';
export const FLUX3_MODEL='black-forest-labs/flux-3-image-klein';
const FLUX3={model:FLUX3_MODEL,revision:'55d9cc2b0d33255ccd4fe1c9724bc3754de0ae96',backend:'diffusers-flux3-distilled-v1',diffusersCommit:'7ecb1e1b4fe500be7fb7381a7bb79a24d7fa3941',steps:16,guidance:null,size:[768,768],scheduler:'flux3-distilled-flow-map',canvasPolicy:'source-aspect',dtype:'bfloat16',device:'mps',promptUpsampler:false,executionPolicy:'lazy-sequential-components-v2',attentionPolicy:'sdpa-query-chunks-256-v1'};
const {diffusersCommit,...nativeCommon}=FLUX3;
const MLX={...nativeCommon,backend:'mflux-flux3-distilled-v1',mfluxCommit:'498387c6b6b4039dcbe354f6f66ca1b9c52f6209',device:'mlx-metal',canvasPolicy:'native-reference',executionPolicy:'mflux-native-components-v1',attentionPolicy:'mflux-native-sdpa-v1',randomGenerator:'mlx'};
function isHelper(r){return Boolean(r&&Object.keys(r).sort().join(',')==='bytes,path,sha256'&&typeof r.path==='string'&&r.path.startsWith('/')&&/^[a-f0-9]{64}$/.test(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0);}
function isMLXQuantization(q){return Boolean(q&&Object.keys(q).sort().join(',')==='bits,components,eligibleModules,groupSize,helper,policy'&&q.policy==='mlx-affine-group64-v1'&&[4,6,8].includes(q.bits)&&q.groupSize===64&&q.eligibleModules==='to_quantized'&&canonical(q.components)===canonical(['vae','transformer','text_encoder'])&&isHelper(q.helper));}
const INT8_POLICY='mps-rowwise-int8-weight-bf16-activation-v1';
function isQuantization(q){return Boolean(q&&q.policy===INT8_POLICY&&Object.keys(q).sort().join(',')==='helper,policy'&&q.helper&&Object.keys(q.helper).sort().join(',')==='bytes,path,sha256'&&typeof q.helper.path==='string'&&q.helper.path.startsWith('/')&&/^[a-f0-9]{64}$/.test(q.helper.sha256)&&Number.isSafeInteger(q.helper.bytes)&&q.helper.bytes>0);}
export function isFlux3Recipe(recipe,mode){
 const mlx=recipe?.backend===MLX.backend;
 return recipe?.model===FLUX3_MODEL&&Object.entries(mlx?MLX:FLUX3).every(([k,v])=>Object.hasOwn(recipe,k)&&canonical(recipe[k])===canonical(v))&&
  (mlx?(!Object.hasOwn(recipe,'diffusersCommit')&&isMLXQuantization(recipe.weightQuantization)):(!Object.hasOwn(recipe,'mfluxCommit')&&(!Object.hasOwn(recipe,'weightQuantization')||isQuantization(recipe.weightQuantization))))&&recipe.seed===86&&recipe.inputMode===mode&&['mlxGen','maskMethod','detailMethod','acquisitionMethod'].every(k=>!(k in recipe))&&
  typeof recipe.backendManifest?.path==='string'&&recipe.backendManifest.path.startsWith('/')&&
  /^[a-f0-9]{64}$/.test(recipe.backendManifest.sha256)&&Number.isSafeInteger(recipe.backendManifest.bytes)&&recipe.backendManifest.bytes>0;
}
export async function verifyPhotographicBackend(recipe){
 if(recipe?.model===FLUX3_MODEL){
  requireThat(isFlux3Recipe(recipe,recipe.inputMode),'CONTRACT','Pinned FLUX 3 photographic recipe required');
  await fileRecord(recipe.backendManifest.path,{expected:recipe.backendManifest});
  if(recipe.weightQuantization)await fileRecord(recipe.weightQuantization.helper.path,{expected:recipe.weightQuantization.helper});
 }
}
