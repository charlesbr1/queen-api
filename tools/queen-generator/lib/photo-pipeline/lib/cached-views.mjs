import {readJson,fileRecord,canonical} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat} from './errors.mjs';

/** Compose only existing original-only observations. Native receipts are not
 * rewritten into a fabricated inference receipt. Legacy compatibility is stated
 * as inputs/prompt/model-settings agreement, not as helper byte identity. */
export async function prepareCachedViews(runtime,inputs,requests){
 const entries=runtime.rawViewCache;requireThat(Array.isArray(entries)&&entries.length===requests.length,'CACHE_RAW','One cached native view per request required');
 const rows=[],ids=new Set();let sourceSha256=null;
 for(let i=0;i<entries.length;i++){
  const entry=entries[i],request=requests.find(r=>r.pointId===entry.pointId);
  requireThat(request&&!ids.has(entry.pointId),'CACHE_RAW','Unique cached request IDs required');ids.add(entry.pointId);
  const manifest=await readJson(entry.manifest),receipt=await readJson(entry.receipt),m=manifest.value,n=receipt.value;
  requireThat(n.status==='complete'&&n.finishedUtc&&n.rawPhotoOnly===true&&n.posedGuideUsed===false&&n.targetPackUsed===false,'CACHE_RAW','Completed original-only native receipt required');
  let frame,original,compatibility;
  if(n.schema==='queen.head.raw-photo-generation.v1'){
   requireThat(m.schema==='queen.head.raw-photo-input.v1'&&m.source.role==='original-head-photo'&&n.manifestSha256===manifest.record.sha256&&canonical(n.recipe)===canonical(runtime.recipe.flux),'CACHE_RAW','Native typed cache recipe differs');
   frame=n.frames.find(r=>r.pointId===entry.nativeId);const nativeRequest=m.frames.find(r=>r.pointId===entry.nativeId);
   requireThat(frame&&nativeRequest&&frame.prompt===request.prompt&&frame.prompt===nativeRequest.prompt&&frame.sourceSha256===n.sourceSha256&&n.sourceSha256===m.source.sha256,'CACHE_RAW','Typed cached source/prompt differs');
   original=m.source;compatibility='exact native helper recipe; selected frame from verbatim receipt';
  }else{
   const recipe=runtime.recipe.flux;
   requireThat(n.sourceManifestSha256===manifest.record.sha256&&n.model===recipe.model&&n.modelRevision===recipe.revision&&['seed','steps','guidance','size'].every(k=>canonical(n[k])===canonical(recipe[k])),'CACHE_RAW','Legacy cached model settings differ');
   const script=await fileRecord(entry.script);requireThat(script.sha256===n.scriptSha256,'CACHE_RAW','Legacy native script provenance differs');inputs.push({role:'rawViewCache.script.'+i,...script});
   frame=n.rows.find(r=>r.id===entry.nativeId);const nativeRequest=m.rows.find(r=>r.id===entry.nativeId);
   requireThat(frame&&nativeRequest&&frame.prompt===request.prompt&&canonical(frame.inputs)===canonical(nativeRequest.inputs)&&frame.inputs.length===1&&frame.prompt===nativeRequest.prompt,'CACHE_RAW','Legacy view is not this exact one-source prompt');
   original=frame.inputs[0];frame={...frame,rgb:frame.output};compatibility='legacy R92 original input, exact prompt and model settings; original helper provenance retained';
  }
  if(sourceSha256===null)sourceSha256=original.sha256;
  requireThat(sourceSha256===original.sha256,'CACHE_RAW','Cached views do not share the same original');
  const image=await imageRecord(frame.rgb,{size:768,expected:{sha256:frame.sha256}}),source=await imageRecord(original.path,{size:1024,expected:{sha256:original.sha256}});
  inputs.push({role:'rawViewCache.manifest.'+i,...manifest.record},{role:'rawViewCache.receipt.'+i,...receipt.record},{role:'rawViewCache.source.'+i,...source},{role:'rawViewCache.image.'+i,...image});
  rows.push({...request,image,nativeManifest:manifest.record,nativeReceipt:receipt.record,nativeId:entry.nativeId,compatibility});
 }
 return {rows,sourceSha256};
}
