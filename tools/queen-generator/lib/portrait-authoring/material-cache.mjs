import {readJson,fileRecord} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
/** Requalify every completed image from one closed material stage, in order.
 * This imports no accepted donor, geometry, selection or final archive. */
export async function readMaterialCache(file,candidates,backend){
 if(!file)return {record:null,entries:[]};
 const bound=await readJson(file),state=bound.value;
 requireThat(state.schema==='queen.independent-oral-acquisition.v1'&&['complete','quality-exhausted','execution-failed'].includes(state.status)&&Array.isArray(state.attempts)&&state.attempts.length<=4,'CACHE_CORRUPT','A closed bounded material acquisition is required');
 const entries=[],seen=new Set();
 for(const [index,attempt] of state.attempts.entries()){
  requireThat(attempt.index===index&&attempt.status!=='running','CACHE_CORRUPT','Material history order differs');
  if(!attempt.image){requireThat(!attempt.generation,'CACHE_CORRUPT','Incomplete cached image binding');continue;}
  const generated=await readJson(attempt.generation.path,{expected:attempt.generation}),g=generated.value;
  requireThat(g.schema==='queen.dental-crop-generation.v1'&&g.status==='complete'&&g.acquisition==='derived-mouth-crop-edit'&&g.image?.sha256===attempt.image.sha256&&g.recipe?.backendManifest?.sha256===backend.sha256&&g.recipe?.weightQuantization?.bits===4,'CACHE_CORRUPT','Cached material recipe or photograph differs');
  await fileRecord(g.image.path,{expected:g.image});
  const prep=await readJson(g.preparation.path,{expected:g.preparation});
  const source=candidates.find(c=>c.row.rgb.sha256===prep.value.source?.sha256);
  requireThat(source&&prep.value.source.sha256===attempt.source?.sha256&&g.prompt===attempt.prompt&&!seen.has(g.image.sha256),'CACHE_CORRUPT','Cached material has a foreign source, caption or duplicate image');
  await fileRecord(prep.value.source.path,{expected:prep.value.source});seen.add(g.image.sha256);
  entries.push({generation:generated.record,source,seed:g.recipe.seed,prompt:g.prompt,origin:'cache'});
 }
 requireThat(entries.length>0,'CACHE_CORRUPT','Material cache has no completed photographs');
 return {record:bound.record,entries};
}
