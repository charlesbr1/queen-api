// Exact native retries for explicit cache-only recovery. Native evidence stays
// verbatim; only a separate import receipt binds copies into the current stage.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,canonical,fingerprint,freshJson,copyExclusive,within,noLinks} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat,cancelled} from './errors.mjs';

const requestOf=r=>({pointId:r.pointId,yaw:r.yaw,pitch:r.pitch,prompt:r.prompt});
const keys=(value,expected)=>value&&canonical(Object.keys(value).sort())===canonical([...expected].sort());
const recordShape=r=>r&&typeof r.path==='string'&&path.isAbsolute(r.path)&&/^[a-f0-9]{64}$/.test(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0;
const expressionRecipe=async runtime=>({...runtime.recipe.flux,inputMode:'source-native-expression-edit',helperSha256:(await fileRecord(runtime.sources.expressionFlux)).sha256});
export function nativeAttemptIdentity({kind,pointId,recipe,sourceSha256,request}){
 if(kind==='raw')return fingerprint({kind,recipe,sourceSha256,request});
 requireThat(kind==='neutral-correction'&&request.input?.role==='native-head-observation'&&canonical(request.expression)==='{"blink":0,"jawOpen":0}','CACHE_NATIVE','A single neutral-only edit of a raw native head is required');
 // This ID only names a file/receipt. The pinned producer passes prompt and
 // parent pixels (with constant seed/canvas) to FLUX, never the output ID.
 return fingerprint({kind,pointId,recipe,sourceSha256,request:{expression:request.expression,prompt:request.prompt,input:{role:request.input.role,sha256:request.input.sha256,receiptSha256:request.input.receiptSha256}}});
}
function reader(mapping,root){
 const collected=new Map();
 async function record(origin,{size}={}){
  requireThat(origin&&typeof origin.path==='string'&&path.isAbsolute(origin.path)&&/^[a-f0-9]{64}$/.test(origin.sha256),'CACHE_NATIVE','Hash-bound native file required');
  let destination=origin.path;
  if(mapping){const found=mapping.filter(x=>x.origin.path===origin.path&&x.origin.sha256===origin.sha256);requireThat(found.length===1&&within(root,found[0].local.path)&&found[0].local.sha256===origin.sha256,'CACHE_NATIVE','Missing or escaped native copy');destination=found[0].local.path;}
  const actual=size?await imageRecord(destination,{size,expected:origin}):await fileRecord(destination,{expected:origin});
  const bound={path:origin.path,sha256:actual.sha256,bytes:actual.bytes};
  const previous=collected.get(bound.path);requireThat(!previous||canonical(previous)===canonical(bound),'CACHE_NATIVE','Native file identity conflict');collected.set(bound.path,bound);return actual;
 }
 async function json(origin){const local=await record(origin);return(await readJson(local.path,{expected:local})).value;}
 return{record,json,collected};
}
async function rawEvidence(e,pointId,runtime,read){
 requireThat(keys(e,['manifest','receipt','helper','support'])&&Object.values(e).every(recordShape),'CACHE_NATIVE','Complete native raw provenance required');
 const m=await read.json(e.manifest),r=await read.json(e.receipt);await read.record(e.helper);await read.record(e.support);
 requireThat(m.schema==='queen.head.raw-photo-input.v1'&&m.source?.role==='original-head-photo'&&Array.isArray(m.frames),'CACHE_NATIVE','Native raw manifest differs');
 requireThat(r.schema==='queen.head.raw-photo-generation.v1'&&r.status==='complete'&&typeof r.finishedUtc==='string'&&r.rawPhotoOnly===true&&r.posedGuideUsed===false&&r.targetPackUsed===false&&r.manifestSha256===e.manifest.sha256&&r.sourceSha256===m.source.sha256&&canonical(r.recipe)===canonical(runtime.recipe.flux),'CACHE_NATIVE','Exact complete raw recipe/source required');
 requireThat(r.recipe.helperSha256===e.helper.sha256&&r.recipe.fixedHelperSha256===e.support.sha256,'CACHE_NATIVE','Native raw code identity differs');
 const requests=m.frames.filter(f=>f.pointId===pointId),frames=(r.frames??[]).filter(f=>f.pointId===pointId);requireThat(requests.length===1&&frames.length===1,'CACHE_NATIVE','Unique raw native point required');
 const request=requests[0],frame=frames[0];requireThat(canonical(requestOf(frame))===canonical(request)&&frame.sourceSha256===m.source.sha256&&/^[a-f0-9]{64}$/.test(frame.requestKey),'CACHE_NATIVE','Raw request binding differs');
 const source=await read.record(m.source,{size:1024}),image=await read.record({path:frame.rgb,sha256:frame.sha256},{size:768});
 return{kind:'raw',pointId,recipe:r.recipe,sourceSha256:source.sha256,sourceOrigin:m.source,request,frame,image,source,nativeManifest:await read.record(e.manifest),nativeReceipt:await read.record(e.receipt),keyRequest:{kind:'raw',manifest:await read.record(e.manifest),receipt:await read.record(e.receipt),pointId,requestKey:frame.requestKey}};
}
async function authenticate(entry,runtime,mapping=null,root=null){
 requireThat(entry&&['raw','neutral-correction'].includes(entry.kind)&&Number.isInteger(entry.pointId)&&runtime.recipe.rawRequests.some(r=>r.pointId===entry.pointId),'CACHE_NATIVE','Declared native attempt kind/point required');
 requireThat(keys(entry,entry.kind==='raw'?['kind','pointId','manifest','receipt','helper','support']:['kind','pointId','manifest','receipt','helper','support','parent']),'CACHE_NATIVE','Unknown native attempt field');
 const read=reader(mapping,root),parts=Object.fromEntries(['manifest','receipt','helper','support'].map(k=>[k,entry[k]]));let result;
 if(entry.kind==='raw')result=await rawEvidence(parts,entry.pointId,runtime,read);
 else{
  requireThat(Object.values(parts).every(recordShape),'CACHE_NATIVE','Neutral correction provenance required');
  const parent=await rawEvidence(entry.parent,entry.pointId,runtime,read),m=await read.json(entry.manifest),r=await read.json(entry.receipt);await read.record(entry.helper);await read.record(entry.support);
  const frame=m.frames?.[0],row=r.frames?.[0];
  requireThat(m.schema==='queen.face.expression-input.v1'&&m.frames.length===1&&canonical(m.rootPhoto)===canonical({path:parent.sourceOrigin.path,sha256:parent.sourceSha256}), 'CACHE_NATIVE','Correction root differs from its raw parent');
  // The immutable manifest root is compared by authenticated origin;
  // parent.source.path may instead identify its new private copy.
  const expectedRecipe=await expressionRecipe(runtime);
  requireThat(r.schema==='queen.face.expression-generation.v1'&&r.status==='complete'&&typeof r.finishedUtc==='string'&&r.posedGuideUsed===false&&r.targetPackUsed===false&&r.manifestSha256===entry.manifest.sha256&&canonical(r.rootPhoto)===canonical(m.rootPhoto)&&canonical(r.recipe)===canonical(expectedRecipe)&&r.recipe.helperSha256===entry.helper.sha256&&r.recipe.fixedHelperSha256===entry.support.sha256&&r.frames.length===1,'CACHE_NATIVE','Exact complete correction recipe required');
  requireThat(frame&&keys(frame,['id','input','expression','prompt'])&&typeof frame.id==='string'&&typeof frame.prompt==='string'&&canonical(frame.expression)==='{"blink":0,"jawOpen":0}'&&keys(frame.input,['role','path','sha256','receipt','receiptSha256'])&&frame.input.role==='native-head-observation'&&frame.input.sha256===parent.image.sha256&&frame.input.receiptSha256===entry.parent.receipt.sha256&&frame.input.receipt===entry.parent.receipt.path,'CACHE_NATIVE','Neutral correction must have its exact raw parent');
  await read.record({path:frame.input.path,sha256:frame.input.sha256},{size:768});
  requireThat(['id','input','expression','prompt'].every(k=>canonical(row?.[k])===canonical(frame[k]))&&/^[a-f0-9]{64}$/.test(row?.requestKey),'CACHE_NATIVE','Correction frame differs');
  const image=await read.record({path:row.rgb,sha256:row.sha256},{size:768});
  result={kind:entry.kind,pointId:entry.pointId,recipe:r.recipe,sourceSha256:parent.sourceSha256,request:frame,frame:row,image,source:parent.source,nativeManifest:await read.record(entry.manifest),nativeReceipt:await read.record(entry.receipt),parent,keys:[parent.keyRequest],keyRequest:{kind:entry.kind,manifest:await read.record(entry.manifest),receipt:await read.record(entry.receipt),id:frame.id,requestKey:row.requestKey}};
 }
 result.identity=nativeAttemptIdentity(result);result.files=[...read.collected.values()];result.keys=[...(result.keys??[]),result.keyRequest];return result;
}
export async function bindNativeAttemptCache(runtime,inputs){
 if(runtime.nativeAttemptCache===undefined)return null;
 const config=runtime.nativeAttemptCache;
 requireThat(keys(config,['index','mode'])&&config.mode==='only'&&typeof config.index==='string'&&path.isAbsolute(config.index)&&runtime.recipe.nativePosePolicy&&runtime.recipe.neutralViewPolicy&&runtime.recipe.observedBank,'CONFIG','Native attempt cache requires explicit cache-only measured recovery');
 const index=await readJson(config.index),limit=2*(runtime.recipe.rawRequests.length+runtime.recipe.neutralViewPolicy.retries.reduce((n,r)=>n+r.attempts.length,0));
 requireThat(keys(index.value,['schema','entries'])&&index.value.schema==='queen.native-attempt-cache.v1'&&Array.isArray(index.value.entries)&&index.value.entries.length>0&&index.value.entries.length<=limit,'CACHE_NATIVE','Bounded explicit native attempt inventory required');
 const files=new Map([[index.record.path,index.record]]),rows=[],seen=new Set();
 for(const entry of index.value.entries){const a=await authenticate(entry,runtime);requireThat(!seen.has(a.identity),'CACHE_NATIVE','Ambiguous or duplicate native inference identity');seen.add(a.identity);for(const file of a.files){const old=files.get(file.path);requireThat(!old||canonical(old)===canonical(file),'CACHE_NATIVE','Native inventory file conflict');files.set(file.path,file);}rows.push({entry,identity:a.identity});}
 let i=0;for(const file of files.values())inputs.push({role:'nativeAttemptCache.'+i++,...file});
 return{schema:'queen.native-attempt-cache.bound.v1',mode:'only',index:index.record,rows};
}
async function query(ctx,kind,source,request,pointId){return{kind,pointId,sourceSha256:source.sha256,request,recipe:kind==='raw'?ctx.runtime.recipe.flux:await expressionRecipe(ctx.runtime)};}
export async function importNativeAttempt(ctx,out,kind,source,request,pointId){
 if(!ctx.runtime.nativeAttemptCache)return null;
 requireThat(ctx.nativeAttemptCache?.mode==='only','CACHE_NATIVE','Native cache was not bound by preflight');cancelled(ctx.signal);
 const desired=await query(ctx,kind,source,request,pointId),identity=nativeAttemptIdentity(desired),rows=ctx.nativeAttemptCache.rows.filter(r=>r.identity===identity);
 requireThat(rows.length===1,'NATIVE_ATTEMPT_CACHE_MISS','No exact native photograph for the current request; cache-only recovery stops before FLUX');
 const bound=rows[0],authenticated=await authenticate(bound.entry,ctx.runtime);requireThat(authenticated.identity===identity,'CACHE_NATIVE','Native input changed after preflight');
 const folder=path.join(out,'native-import');await noLinks(out);await fs.mkdir(folder,{mode:0o700});const mapping=[];
 for(const[i,file]of authenticated.files.entries()){cancelled(ctx.signal);const extension=path.extname(file.path),local=await copyExclusive(file.path,path.join(folder,'file-'+i+extension),file);mapping.push({origin:file,local});}
 cancelled(ctx.signal);const copied=await authenticate(bound.entry,ctx.runtime,mapping,folder);
 const keyInput=path.join(folder,'key-input.json'),keyOutput=path.join(folder,'key-proof.json'),verifier=await fileRecord(ctx.runtime.sources.nativeAttemptVerify);
 await freshJson(keyInput,{schema:'queen.native-attempt-key-input.v1',rows:copied.keys});
 await ctx.run({executable:'python',args:[verifier.path,'--input',keyInput,'--output',keyOutput]},{out:folder});cancelled(ctx.signal);
 const keyProof=await fileRecord(keyOutput),proof={schema:'queen.native-attempt-import.v1',inferenceRun:false,identity,desired,entry:bound.entry,copies:mapping,keyInput:await fileRecord(keyInput),keyProof,verifier,originalSeconds:copied.frame.seconds??null};
 const receiptFile=path.join(folder,'import.json');await freshJson(receiptFile,proof);const receipt=await fileRecord(receiptFile);
 return await readImportedNativeAttempt(ctx,out,receipt,kind,source,request,pointId);
}
export async function readImportedNativeAttempt(ctx,root,importRecord,kind,source,request,pointId){
 requireThat(recordShape(importRecord)&&within(root,importRecord.path),'CACHE_NATIVE','Native import receipt escaped the stage');
 const {value:proof}=await readJson(importRecord.path,{expected:importRecord}),folder=path.dirname(importRecord.path);
 requireThat(keys(proof,['schema','inferenceRun','identity','desired','entry','copies','keyInput','keyProof','verifier','originalSeconds'])&&proof.schema==='queen.native-attempt-import.v1'&&proof.inferenceRun===false&&Array.isArray(proof.copies)&&proof.copies.length>0&&proof.copies.every(c=>recordShape(c.origin)&&recordShape(c.local)&&within(folder,c.local.path)),'CACHE_NATIVE','Complete private native import required');
 requireThat(new Set(proof.copies.map(c=>c.origin.path)).size===proof.copies.length&&new Set(proof.copies.map(c=>c.local.path)).size===proof.copies.length,'CACHE_NATIVE','Duplicate native copy mapping');
 const desired=await query(ctx,kind,source,request,pointId),identity=nativeAttemptIdentity(desired);requireThat(proof.identity===identity&&canonical(proof.desired)===canonical(desired),'CACHE_NATIVE','Current native import request differs');
 const bound=await authenticate(proof.entry,ctx.runtime,proof.copies,folder);requireThat(bound.identity===identity&&bound.files.length===proof.copies.length&&proof.originalSeconds===(bound.frame.seconds??null),'CACHE_NATIVE','Native imported inference or file inventory differs');
 requireThat(recordShape(proof.verifier),'CACHE_NATIVE','Bound native verifier identity required');
 for(const r of[proof.keyInput,proof.keyProof])requireThat(recordShape(r)&&within(folder,r.path),'CACHE_NATIVE','Native key proof escaped import');
 const k=(await readJson(proof.keyInput.path,{expected:proof.keyInput})).value,p=(await readJson(proof.keyProof.path,{expected:proof.keyProof})).value,currentVerifier=await fileRecord(ctx.runtime.sources.nativeAttemptVerify);
 requireThat(canonical(k)===canonical({schema:'queen.native-attempt-key-input.v1',rows:bound.keys})&&proof.verifier.sha256===currentVerifier.sha256&&p.schema==='queen.native-attempt-key-proof.v1'&&p.inputSha256===proof.keyInput.sha256&&p.verifierSha256===currentVerifier.sha256&&canonical(p.rows)===canonical(bound.keys.map(r=>({kind:r.kind,manifestSha256:r.manifest.sha256,receiptSha256:r.receipt.sha256,requestKey:r.requestKey}))),'CACHE_NATIVE','Native exact request-key proof differs');
 return{...bound.frame,rgb:bound.image.path,sha256:bound.image.sha256,nativeGeneration:{manifest:bound.nativeManifest,receipt:bound.nativeReceipt,import:importRecord},import:importRecord};
}
