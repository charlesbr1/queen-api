import fs from 'node:fs/promises';
import {fixedExpressionPrompt,isFixedNativePromptPolicy} from '../../portrait-authoring/fixed-prompts.mjs';
import {isFlux3Recipe,verifyPhotographicBackend} from './photographic-recipe.mjs';
import path from 'node:path';
import {fileRecord,readJson,freshJson,copyExclusive,canonical,within} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat} from './errors.mjs';
import {selectExpressionViews,readSelectedExpressions} from './expression-quality.mjs';
import {prepareNativeManifest,verifyNativeManifest} from './native-prompt-expansion.mjs';

export const EXPRESSION_STEPS=Object.freeze(['expressionManifest','fluxExpressions','visionExpressions','prepareExpressions','fitExpressions','compileExpressions']);
export function expressionRequests(recipe){
 requireThat(recipe.expressionComposition===undefined||['native-local-features-v1','portrait-v1-features'].includes(recipe.expressionComposition),'CONFIG','Unknown expression composition');
 const rows=recipe.expressionTracks;
 requireThat(Array.isArray(rows)&&rows.length>0&&rows.length<=16,'CONFIG','Explicit expression tracks required');
 const ids=new Set(),routes=new Map(),headCount=recipe.observedBank?.routes?.length+1;
 for(const r of rows){
  requireThat(r&&canonical(Object.keys(r).sort())===canonical((r.amount===undefined?['anchor','channel','id','label','prompt']:['amount','anchor','channel','id','label','prompt']))&&typeof r.id==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(r.id)&&!ids.has(r.id),'CONFIG','Unique named expression requests required');
  const route=r.anchor+':'+r.channel,amount=r.amount??1;
  requireThat(Number.isInteger(r.anchor)&&r.anchor>=0&&r.anchor<headCount&&['jawOpen','blink'].includes(r.channel)&&Number.isFinite(amount)&&amount>(routes.get(route)??0)&&amount<=1,'CONFIG','Increasing expression samples at an observed anchor required');
  requireThat(typeof r.prompt==='string'&&r.prompt.trim().length>0&&r.prompt.length<=4096&&typeof r.label==='string'&&r.label.length>0&&r.label.length<=160,'CONFIG','Expression text and label required');
  ids.add(r.id);routes.set(route,amount);
 }
 requireThat([...routes.values()].every(v=>v===1),'CONFIG','Expression endpoints are missing');
 if(recipe.expressionComposition==='native-local-features-v1')requireThat(rows.length===headCount*2&&routes.size===headCount*2&&rows.every(r=>(r.amount??1)===1),'CONFIG','Local composition requires mouth and blink at every head anchor');
 if(recipe.expressionComposition==='portrait-v1-features')requireThat(headCount===5&&rows.length===6&&routes.size===6&&rows.every(r=>(r.amount??1)===1&&(r.channel==='jawOpen'||r.anchor===0))&&Array.from({length:5},(_,i)=>routes.has(i+':jawOpen')).every(Boolean)&&routes.has('0:blink'),'CONFIG','Portrait V1 requires five native mouths and one frontal blink');
 return isFixedNativePromptPolicy(recipe.nativePromptInstructionPolicy)?rows.map(r=>({...r,prompt:fixedExpressionPrompt(r,recipe.nativePromptInstructionPolicy)})):rows;
}

/** Pin cache records before any process starts. Native receipts stay verbatim. */
export async function bindExpressionCache(runtime,inputs){
 const cache=runtime.expressionCache??[],requests=expressionRequests(runtime.recipe),ids=new Set(),rows=[];
 requireThat(Array.isArray(cache)&&cache.length<=requests.length,'CONFIG','Invalid expression cache');
 for(const r of cache){
  requireThat(r&&canonical(Object.keys(r).sort())===canonical(['generationId','id','receipt','rgb'])&&requests.some(q=>q.id===r.id)&&!ids.has(r.id)&&typeof r.generationId==='string','CONFIG','Expression cache must name a requested track');ids.add(r.id);
  const rgb=await imageRecord(r.rgb,{size:768}),receipt=await fileRecord(r.receipt);
  inputs.push({role:'expressionCache.'+r.id+'.rgb',...rgb},{role:'expressionCache.'+r.id+'.receipt',...receipt});
  rows.push({id:r.id,generationId:r.generationId,rgb,receipt});
 }
 return rows;
}

export function nativeExpression(receipt,request,rgbSha,rootSha,anchorSha,anchorRole="native-head-observation"){
 requireThat(receipt.status==='complete'&&receipt.posedGuideUsed===false&&receipt.targetPackUsed===false,'CACHE_EXPRESSION','Complete native expression receipt required');
 const legacy=receipt.schema===undefined,recipe=legacy?receipt:receipt.recipe;
 requireThat((!legacy&&isFlux3Recipe(recipe,'source-native-expression-edit'))||(recipe?.model==='AbstractFramework/flux.2-klein-4b-4bit'&&(recipe.revision??recipe.modelRevision)==='4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd'&&recipe.steps===4&&recipe.guidance===1&&recipe.seed===86),'CACHE_EXPRESSION','Pinned FLUX expression recipe required');
 const rows=(legacy?receipt.rows:receipt.frames)?.filter(r=>r.id===request.generationId);
 requireThat(rows?.length===1&&rows[0].sha256===rgbSha&&rows[0].prompt===request.prompt,'CACHE_EXPRESSION','Native expression image or prompt binding differs');
 const row=rows[0];
 if(legacy){
  requireThat(receipt.rawPhotoOnly===true&&request.anchor===0&&request.channel==='jawOpen'&&(request.amount??1)===1&&row.mouthOpen===true&&row.inputs?.length===1&&row.inputs[0].sha256===rootSha,'CACHE_EXPRESSION','Legacy cache must be an original-only frontal mouth');
 }else{
  requireThat(receipt.schema==='queen.face.expression-generation.v1'&&receipt.rootPhoto.sha256===rootSha&&canonical(row.expression)===canonical({[request.channel]:request.amount??1})&&row.prompt===request.prompt,'CACHE_EXPRESSION','Expression prompt/channel/root differs');
  requireThat((request.anchor===0?row.input.role==='original-photo':row.input.role===anchorRole)&&row.input.sha256===(request.anchor===0?rootSha:anchorSha),'CACHE_EXPRESSION','Expression was generated from another head anchor');
 }
 return row;
}

const anchorRole=row=>row.nativeAcquisition?'native-acquired-observation':row.nativeCorrection?'native-neutral-observation':'native-head-observation';
const dir=(ctx,name)=>{requireThat(ctx.stagePaths[name],'CONTRACT','Missing expression upstream');return ctx.stagePaths[name];};
async function record(file,packOutput=false){const r=await fileRecord(file,{packOutput});return {path:r.path,sha256:r.sha256,bytes:r.bytes};}
async function headData(ctx){return (await readJson(path.join(dir(ctx,'observedPrepare'),'observations.json'))).value;}
export async function executeExpressionStage(name,ctx,out){
 const source=ctx.runtime.sources,requests=expressionRequests(ctx.runtime.recipe),head=await headData(ctx);
 const root=await imageRecord(path.join(dir(ctx,'preparePhoto'),ctx.runtime.prepare.guide),{size:1024});
 const call=(defaults,vars={})=>ctx.run(ctx.runtime.commands?.[name]??defaults,{out,...vars});
 if(name==='expressionManifest'){
  await fs.mkdir(out,{mode:0o700});const frames=[];
  for(const r of requests){
   const row=head.nodes[r.anchor];let input={role:'original-photo',path:root.path,sha256:root.sha256};
   if(r.anchor!==0){
    const pointId=ctx.runtime.recipe.observedBank.routes[r.anchor-1].pointId;
    const native=path.join(dir(ctx,'fluxRaw'),ctx.rawViewCache?'node'+pointId+'.native-receipt.json':ctx.rawCache?'native-cache-receipt.json':'receipt.json');
    const actual=row.nativeAcquisition?.receipt.path??row.nativeCorrection?.receipt.path??row.nativeGeneration?.receipt.path??(ctx.rawCache?path.join(dir(ctx,'fluxRaw'),'receipt.json'):native);
    if(row.nativeAcquisition)await fileRecord(actual,{expected:row.nativeAcquisition.receipt});else if(row.nativeCorrection)await fileRecord(actual,{expected:row.nativeCorrection.receipt});else if(row.nativeGeneration)await fileRecord(actual,{expected:row.nativeGeneration.receipt});
    input={role:anchorRole(row),path:row.rgb.path,sha256:row.rgb.sha256,receipt:actual,receiptSha256:(await fileRecord(actual)).sha256};
    if((await readJson(actual)).value.schema===undefined){
     const entry=ctx.runtime.rawViewCache?.find(c=>c.pointId===pointId);
     requireThat(entry?.script,'CACHE_EXPRESSION','Legacy native head requires its original helper');
     const manifest=await fileRecord(path.join(dir(ctx,'fluxRaw'),'node'+pointId+'.native-manifest.json')),script=await fileRecord(entry.script);
     Object.assign(input,{nativeManifest:manifest.path,nativeManifestSha256:manifest.sha256,nativeScript:script.path,nativeScriptSha256:script.sha256});
    }
   }
   frames.push({id:r.id,input,expression:{[r.channel]:r.amount??1},prompt:r.prompt});
  }
  const manifest=await prepareNativeManifest(ctx,out,{schema:'queen.face.expression-input.v1',rootPhoto:{path:root.path,sha256:root.sha256},frames});
  await freshJson(path.join(out,'manifest.json'),manifest);return;
 }
 if(name==='fluxExpressions'){
  if(!ctx.resumeExpressionPartial)await fs.mkdir(out,{mode:0o700});
  const manifest=(await readJson(path.join(dir(ctx,'expressionManifest'),'manifest.json'))).value;
  const proofs=await verifyNativeManifest(ctx,dir(ctx,'expressionManifest'),manifest,manifest.frames.map(f=>({...f,prompt:requests.find(r=>r.id===f.id)?.prompt})));
  const cached=ctx.expressionCache??[],pending=manifest.frames.filter(r=>!cached.some(c=>c.id===r.id));
  const imported=[];
  for(const c of cached){
   const r=requests.find(r=>r.id===c.id),native=(await readJson(c.receipt.path)).value;
   await verifyPhotographicBackend(native.recipe);nativeExpression(native,{...r,generationId:c.generationId},c.rgb.sha256,root.sha256,head.nodes[r.anchor].rgb.sha256,anchorRole(head.nodes[r.anchor]));
   const rgb=path.join(out,c.id+'.png'),receipt=path.join(out,c.id+'.native-receipt.json');
   for(const [source,destination] of [[c.rgb,rgb],[c.receipt,receipt]]){
    if(ctx.resumeExpressionPartial){
     try{await fileRecord(destination,{expected:source});continue;}
     catch(error){if(error.code!=='ENOENT')throw error;}
    }
    await copyExclusive(source.path,destination,source);
   }
   imported.push({...r,generationId:c.generationId,rgb:await record(rgb),generationReceipt:await record(receipt),inferenceRun:false});
  }
  if(pending.length){
   const file=path.join(out,'pending-manifest.json'),nativeOut=path.join(out,'native');
   try{const prior=await readJson(file);requireThat(ctx.resumeExpressionPartial&&canonical(prior.value)===canonical({...manifest,frames:pending}),'CACHE_EXPRESSION','Interrupted expression requests differ');}
   catch(error){if(error.code!=='ENOENT')throw error;await freshJson(file,{...manifest,frames:pending});}
   let resume=false;try{await fs.stat(nativeOut);resume=true;}catch(e){if(e.code!=='ENOENT')throw e;}
   await call({executable:'pythonFlux',args:[source.expressionFlux,'--manifest',file,'--output',nativeOut,...(resume?['--resume']:[])]});
   const receipt=path.join(nativeOut,'receipt.json'),native=(await readJson(receipt)).value;
   if(['diffusers-flux3-distilled-v1','mflux-flux3-distilled-v1'].includes(ctx.runtime.recipe.flux?.backend))requireThat(
    isFlux3Recipe(native.recipe,'source-native-expression-edit')&&canonical(native.recipe.backendManifest)===canonical(ctx.runtime.recipe.flux.backendManifest)&&canonical(native.recipe.weightQuantization??null)===canonical(ctx.runtime.recipe.flux.weightQuantization??null),
    'CONTRACT','New expressions must use the explicitly selected FLUX 3 backend');
   await verifyPhotographicBackend(native.recipe);
   for(const frame of pending){
    const r=requests.find(r=>r.id===frame.id),rgb=await imageRecord(path.join(nativeOut,frame.id+'.png'),{size:768});
    const request={...r,prompt:frame.prompt,...(proofs.has(r.id)?{instructionPrompt:r.prompt,promptExpansion:proofs.get(r.id)}:{})};
    nativeExpression(native,{...request,generationId:r.id},rgb.sha256,root.sha256,head.nodes[r.anchor].rgb.sha256,anchorRole(head.nodes[r.anchor]));
    imported.push({...request,generationId:r.id,rgb:await record(rgb.path),generationReceipt:await record(receipt),inferenceRun:true});
   }
  }
  const result={schema:'queen.face.expression-import.v1',status:'complete',rootPhotoSha256:root.sha256,nativeReceiptsCopiedVerbatim:true,frames:requests.map(r=>imported.find(c=>c.id===r.id)),cached:cached.length,generated:pending.length};
  const receiptPath=path.join(out,'receipt.json');
  try{const prior=await readJson(receiptPath);requireThat(ctx.resumeExpressionPartial&&canonical(prior.value)===canonical(result),'CACHE_EXPRESSION','Interrupted expression import receipt differs');}
  catch(error){if(error.code!=='ENOENT')throw error;await freshJson(receiptPath,result);}return;
 }
 const expressionManifest=(await readJson(path.join(dir(ctx,'expressionManifest'),'manifest.json'))).value;
 const proofs=await verifyNativeManifest(ctx,dir(ctx,'expressionManifest'),expressionManifest,expressionManifest.frames.map(f=>({...f,prompt:requests.find(r=>r.id===f.id)?.prompt})));
 const expressions=(await readJson(path.join(dir(ctx,'fluxExpressions'),'receipt.json'))).value;
 if(ctx.runtime.recipe.nativePromptInstructionPolicy)for(const frame of expressions.frames){
  const request=requests.find(r=>r.id===frame.id),actual=expressionManifest.frames.find(r=>r.id===frame.id);
  requireThat(request&&actual&&frame.instructionPrompt===request.prompt&&frame.prompt===actual.prompt&&
   canonical(frame.promptExpansion??null)===canonical(proofs.get(frame.id)??null),'CONTRACT','Initial expression caption binding differs');
 }
 requireThat(expressions.status==='complete'&&expressions.rootPhotoSha256===root.sha256&&expressions.frames.length===requests.length,'CONTRACT','Bound expression observations required');
 for(const r of expressions.frames){requireThat(within(dir(ctx,'fluxExpressions'),r.rgb.path)&&within(dir(ctx,'fluxExpressions'),r.generationReceipt.path),'CONTRACT','Expression output escaped its stage');await imageRecord(r.rgb.path,{size:768,expected:r.rgb});await fileRecord(r.generationReceipt.path,{expected:r.generationReceipt});nativeExpression((await readJson(r.generationReceipt.path)).value,r,r.rgb.sha256,root.sha256,head.nodes[r.anchor].rgb.sha256,anchorRole(head.nodes[r.anchor]));}
 for(const r of expressions.frames)await verifyPhotographicBackend((await readJson(r.generationReceipt.path)).value.recipe);
 const validateNative=(receipt,frame)=>nativeExpression(receipt,frame,frame.rgb.sha256,root.sha256,head.nodes[frame.anchor].rgb.sha256,anchorRole(head.nodes[frame.anchor]));
 if(name==='visionExpressions'){
  await fs.mkdir(out,{mode:0o700});
  const manifest=(await readJson(path.join(dir(ctx,'expressionManifest'),'manifest.json'))).value;
  await selectExpressionViews(ctx,out,expressions,head,manifest,validateNative);return;
 }
 const selected=await readSelectedExpressions(ctx,expressions,validateNative,head);
 if(name==='prepareExpressions'){
  // All packs read here were produced in this job. No target reference is input.
  const fit=dir(ctx,'fitObserved'),headArchive=path.join(dir(ctx,'compileObserved'),'head.queen');
  const input={schema:'queen.face.expression-tracks-input.v1',...(ctx.runtime.recipe.expressionComposition==='portrait-v1-features'?{authoringProfile:'portrait-v1-features'}:{}),headArchive:await record(headArchive,true),headObservations:await record(path.join(dir(ctx,'observedPrepare'),'observations.json')),headFit:await record(path.join(fit,'receipt.json')),headFields:await record(path.join(fit,'node-fields.bin')),headMedia:await record(path.join(dir(ctx,'mediaObserved'),'receipt.json')),expressions:[]};
  for(const r of selected){const {prompt,instructionPrompt,promptExpansion,inferenceRun,qualityAttempt,...f}=r;input.expressions.push(f);}
  if(source.eyelidMeasure)input.eyelidMeasurements=await record(path.join(dir(ctx,'visionExpressions'),'eyelids.json'));
  const manifest=path.join(path.dirname(out),'input.json');await freshJson(manifest,input);
  await call({executable:'pythonMatting',args:[source.expressionPrepare,'--manifest',manifest,'--output','{out}','--cwebp','{runtime.cwebp}']});return;
 }
 const observations=path.join(dir(ctx,'prepareExpressions'),'observations.json');
 if(name==='fitExpressions'){
  const local=['native-local-features-v1','portrait-v1-features'].includes(ctx.runtime.recipe.expressionComposition);
  await call({executable:'pythonScientific',args:[source.expressionFit,'--observations',observations,'--output','{out}',...(local?['--local-features']:[])]});
  const r=(await readJson(path.join(out,'receipt.json'))).value;requireThat(r.schema===(local?'queen.face.local-feature-fit.v1':'queen.face.expression-mesh-fit.v1')&&r.status==='complete'&&r.observations.sha256===(await fileRecord(observations)).sha256&&r.sourceRgbEdited===false&&r.targetPackUsed===false,'FIT','Completed native expression fit required');return;
 }
 if(name==='compileExpressions'){
  await fs.mkdir(out,{mode:0o700});
  await call({executable:'node',args:[source.expressionCompile,'--observations',observations,'--fit-receipt',path.join(dir(ctx,'fitExpressions'),'receipt.json'),'--media',path.join(dir(ctx,'prepareExpressions'),'media.json'),'--output',path.join(out,'head.queen')]});
  const r=(await readJson(path.join(out,'head.queen.receipt.json'))).value;requireThat(r.schema==='queen.face.expression-tracks-compile.v1'&&r.status==='complete'&&r.headOnly===false&&r.visualAccepted===false&&r.checks.headFieldsByteIdentical&&r.checks.headMediaByteIdentical,'COMPILE','Expression compile contract failed');await fileRecord(path.join(out,'head.queen'),{packOutput:true,expected:r.output});return;
 }
 throw Error('Unknown expression stage');
}
