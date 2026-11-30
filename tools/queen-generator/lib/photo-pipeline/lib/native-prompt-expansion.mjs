import {isFixedNativePromptPolicy,FIXED_NATIVE_PROMPT_POLICIES} from '../../portrait-authoring/fixed-prompts.mjs';
/** Optional native PUP preparation. The instruction, effective caption and
 * references remain separately authenticated; no caption can grant quality. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,freshJson,canonical,within} from './files.mjs';
import {requireThat,HeadPipelineError} from './errors.mjs';
import {bindOralPromptExpansion} from '../../portrait-authoring/prompt-expansion.mjs';
export const NATIVE_CAPTION_POLICY='bfl-i2i-native-scene-v1';
export const FIXED_NATIVE_PROMPT_POLICY='fixed-native-instructions-v1';
export const NATIVE_CAPTION_GUARD_POLICY='preserve-head-framing-v1';
const same=(a,b)=>a!==undefined&&b!==undefined&&canonical(a)===canonical(b);
const idOf=r=>r.id??'pose-'+r.pointId;
export async function bindNativePromptExpansion(runtime){
 const policy=runtime.recipe?.nativePromptInstructionPolicy;
 const guard=runtime.recipe?.nativeCaptionGuardPolicy;
 requireThat(guard===undefined||guard===NATIVE_CAPTION_GUARD_POLICY&&[NATIVE_CAPTION_POLICY,...FIXED_NATIVE_PROMPT_POLICIES].includes(policy),'CONFIG','Native caption framing guard requires the explicit native caption policy');
 if(policy===undefined)return null;
 requireThat([NATIVE_CAPTION_POLICY,...FIXED_NATIVE_PROMPT_POLICIES].includes(policy),'CONFIG','Unknown native caption policy');
 // A newly enabled policy must not silently relabel historic unexpanded work.
 requireThat(['nativeAcquisitionInputs','nativeAttemptCache','rawCache','rawViewCache','expressionCache'].every(k=>runtime[k]===undefined||(Array.isArray(runtime[k])&&runtime[k].length===0)),
  'CONFIG','Native captions require a fresh job without imported native caches');
 if(isFixedNativePromptPolicy(policy)){
  requireThat(runtime.recipe?.flux?.model==='black-forest-labs/flux-3-image-klein','CONFIG','Fixed native instructions require FLUX 3');
  return {schema:'queen.native-fixed-prompts.v1',instructionPolicy:policy,...(guard?{captionGuardPolicy:guard}:{})};
 }
 const decoder=await bindOralPromptExpansion(runtime);
 requireThat(decoder?.schema==='queen.oral-prompt-expansion.v1','CONFIG','Native captions require the explicit FLUX 3 PUP runtime');
 const {instructionPolicy,...common}=decoder;
 return {...common,schema:'queen.native-prompt-expansion.v1',instructionPolicy:policy,...(guard?{captionGuardPolicy:guard}:{})};
}
async function scopedJson(record,root){
 requireThat(record?.path&&within(root,record.path),'CONTRACT','Native caption proof escaped its job');
 return (await readJson(record.path,{expected:record})).value;
}
async function references(records){
 requireThat(Array.isArray(records)&&records.length>=1&&records.length<=2,'CONTRACT','One or two ordered native caption references required');
 return Promise.all(records.map(r=>fileRecord(r.path,{expected:r})));
}
async function verifyCaptionAttempt(ctx,proof,request,actual,refs,boundConfiguration){
 const config=boundConfiguration??await bindNativePromptExpansion(ctx.runtime);
 requireThat(config&&proof,'CONTRACT','Native caption configuration and proof required');
 const evidence=await scopedJson(proof,ctx.out);
 requireThat(evidence.schema==='queen.native-caption-evidence.v1','CONTRACT','Native caption evidence required');
 const [binding,invocation,input,receipt]=await Promise.all(['binding','invocation','request','receipt'].map(k=>scopedJson(evidence[k],ctx.out)));
 const source=await references(refs),id=idOf(request);
 requireThat(same(binding.configuration,config)&&same(binding.original,request)&&same(binding.references,source)&&same(binding.request,input)&&
  same(invocation.binding,evidence.binding)&&same(invocation.request,evidence.request)&&invocation.maximumSeconds===900,
  'CONTRACT','Native caption instruction, configuration or invocation differs');
 requireThat(input.schema==='queen.flux3-prompt-input.v1'&&input.frames?.length===1&&same(input.frames[0],{id,prompt:request.prompt,references:source}),
  'CONTRACT','Native caption source request differs');
 requireThat(receipt.schema==='queen.flux3-prompt-expansion.v1'&&receipt.status==='complete'&&same(receipt.request,evidence.request)&&
  same(receipt.backend,config.backend)&&same(receipt.helper,config.helper)&&receipt.photographsGenerated===0&&receipt.frames?.length===1&&
  receipt.recipe?.policy==='bfl-i2i-mlx-greedy-language-q4-v1','CONTRACT','Complete pinned native caption receipt required');
 const row=receipt.frames[0];
 requireThat(row.id===id&&row.instruction===request.prompt&&row.references?.length===source.length&&
  row.references.every((r,i)=>same(r.source,source[i]))&&same(row.caption,evidence.caption)&&
  Number.isSafeInteger(row.generatedTokens)&&row.generatedTokens>=1&&row.generatedTokens<=3584&&Number.isFinite(row.seconds)&&row.seconds>=0,
  'CONTRACT','Native caption output or ordered reference differs');
 for(const record of [config.backend,config.helper,config.interpreter,config.environment,...config.support])await fileRecord(record.path,{expected:record});
 for(const record of [evidence.caption,...row.references.map(r=>r.captionInput)]){
  requireThat(record?.path&&within(ctx.out,record.path),'CONTRACT','Native caption output escaped its job');
  await fileRecord(record.path,{expected:record});
 }
 const caption=new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(evidence.caption.path)).trim();
 requireThat(caption.length>=1&&caption.length<=4096&&!caption.includes('\0')&&same(actual,{...request,prompt:caption}),
  'CONTRACT','Native photograph request differs from its complete caption');
 return {proof,seconds:row.seconds,generatedTokens:row.generatedTokens};
}
async function prepareCaptionAttempt(ctx,out,request,refs){
 const config=await bindNativePromptExpansion(ctx.runtime);
 if(!config)return {frame:request};
 const id=idOf(request);requireThat(/^[a-z][a-z0-9-]{0,63}$/.test(id),'CONTRACT','Portable native caption identity required');
 const source=await references(refs),folder=path.join(out,'caption-'+id),output=path.join(folder,'output');
 // Exclusive directories prevent implicit replay of an incomplete invocation.
 await fs.mkdir(folder,{mode:0o700});
 const input={schema:'queen.flux3-prompt-input.v1',frames:[{id,prompt:request.prompt,references:source}]};
 await freshJson(path.join(folder,'request.json'),input);
 await freshJson(path.join(folder,'binding.json'),{configuration:config,original:request,references:source,request:input});
 const inputRecord=await fileRecord(path.join(folder,'request.json')),binding=await fileRecord(path.join(folder,'binding.json'));
 await freshJson(path.join(folder,'invocation.json'),{binding,request:inputRecord,maximumSeconds:900});
 try{
  // The caption process exits before the caller launches the image process.
  await ctx.run({executable:'pythonPrompt',args:[config.helper.path,'--request',inputRecord.path,'--backend',config.backend.path,'--output',output]},
   {out:output},{timeoutMs:900000});
 }catch(error){await freshJson(path.join(folder,'failure.json'),{schema:'queen.native-caption-failure.v1',status:'failed',request:inputRecord,error:{code:error.code??'ERROR',message:error.message}});throw error;}
 const receipt=await readJson(path.join(output,'receipt.json'));
 const caption=receipt.value.frames?.[0]?.caption;
 requireThat(caption?.path&&within(output,caption.path),'CONTRACT','Native caption text output required');
 await fileRecord(caption.path,{expected:caption});
 const text=new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(caption.path)).trim(),frame={...request,prompt:text};
 await freshJson(path.join(folder,'evidence.json'),{schema:'queen.native-caption-evidence.v1',binding,invocation:await fileRecord(path.join(folder,'invocation.json')),
  request:inputRecord,receipt:receipt.record,caption});
 const proof=await fileRecord(path.join(folder,'evidence.json'));
 const verified=await verifyCaptionAttempt(ctx,proof,request,frame,refs);
 return {frame,...verified};
}
const refsFor=(manifest,frame)=>manifest.schema==='queen.head.raw-photo-input.v1'?[manifest.source]:[frame.input];
export async function prepareNativeManifest(ctx,out,manifest){
 const config=await bindNativePromptExpansion(ctx.runtime);if(!config)return manifest;
 const frames=[],captions=[];
 for(const original of manifest.frames){const prepared=await prepareNativeCaption(ctx,out,original,refsFor(manifest,original));frames.push(prepared.frame);captions.push({id:idOf(original),proof:prepared.proof,seconds:prepared.seconds,generatedTokens:prepared.generatedTokens});}
 await freshJson(path.join(out,'native-captions.json'),{schema:'queen.native-caption-manifest.v1',policy:config.instructionPolicy,captions});
 return {...manifest,frames};
}
export async function verifyNativeManifest(ctx,out,manifest,originals){
 const config=await bindNativePromptExpansion(ctx.runtime);if(!config)return new Map();
 const {value}=await readJson(path.join(out,'native-captions.json'));
 requireThat(value.schema==='queen.native-caption-manifest.v1'&&value.policy===config.instructionPolicy&&Array.isArray(value.captions)&&
  value.captions.length===originals.length&&manifest.frames.length===originals.length&&new Set(value.captions.map(r=>r.id)).size===originals.length,
  'CONTRACT','Complete native caption manifest required');
 const proofs=new Map();
 for(const original of originals){const id=idOf(original),actual=manifest.frames.filter(r=>idOf(r)===id),caption=value.captions.find(r=>r.id===id);
  requireThat(actual.length===1&&caption,'CONTRACT','Native caption role differs');
  const checked=await verifyNativeCaption(ctx,caption.proof,original,actual[0],refsFor(manifest,original));
  requireThat(checked.seconds===caption.seconds&&checked.generatedTokens===caption.generatedTokens,'CONTRACT','Native caption accounting differs');proofs.set(id,caption.proof);
 }
 return proofs;
}


const guardedPose=(config,request)=>config?.captionGuardPolicy===NATIVE_CAPTION_GUARD_POLICY&&
 Number.isSafeInteger(request.pointId)&&Number.isFinite(request.yaw)&&Number.isFinite(request.pitch)&&((request.yaw===0)!==(request.pitch===0));
const repairFraming=request=>({...request,prompt:'This must remain the original head-and-shoulders photograph, with the original crop and the neck and shoulders visible. Change the orientation of the head while the neck base, shoulders, camera and crop stay fixed. '+request.prompt});
/** Conservative lexical contradiction check, not general semantic or visual
 * acceptance. A passing caption still needs all photographic measurements. */
export function nativeCaptionFramingDiagnostic(caption){
 const patterns=[
  ['head-only-crop',/\b(?:show|depict|include) only (?:(?:her|his|their|the|person's|woman's|man's) ){1,3}(?:head|face)\b(?!-and-shoulders|\s+(?:and shoulders|orientation|pose|movement|rotation)\b)/i],
  ['body-region-invisible',/\bno visible (?:neck|shoulders)\b/i],
  ['body-region-invisible',/\bno (?:visible )?(?:neck|shoulders)\b[^.!?;]{0,110}\bvisible\b/i],
  ['body-region-hidden',/\b(?:neck|shoulders)(?: and (?:neck|shoulders))? (?:are|is|remain|should be) (?:not visible|hidden|cropped out|out of frame)\b/i],
  ['body-region-removal',/\b(?:crop out|remove|hide) (?:the |her |his |their )?(?:neck|shoulders)(?=\s*(?:$|[,;.!?]|\band\b|\bfrom\b))/i]
 ];
 const reasons=[];
 for(const sentence of caption.replaceAll('’',"'").split(/[.!?;]+/))for(const [reason,pattern]of patterns){
  const match=pattern.exec(sentence);if(!match)continue;
  // Do not reject explicit prohibitions such as "do not remove shoulders".
  if(/\b(?:do not|don't|never|avoid|without)\b/i.test(sentence.slice(0,match.index)))continue;
  if(!reasons.includes(reason))reasons.push(reason);
 }
 return {schema:'queen.native-caption-framing-diagnostic.v1',accepted:reasons.length===0,reasons,visualAccepted:false};
}
/** Direct instructions retain the exact request and ordered references. They
 * authenticate text preparation only; all photographic gates still run. */
async function fixedNativeEvidence(config,request,refs){
 const id=idOf(request);
 requireThat(/^[a-z][a-z0-9-]{0,63}$/.test(id)&&typeof request.prompt==='string'&&
  request.prompt.trim().length>0&&request.prompt.length<=4096&&!request.prompt.includes('\0'),
  'CONTRACT','Complete bounded fixed native instruction required');
 const framing=guardedPose(config,request)?nativeCaptionFramingDiagnostic(request.prompt):null;
 requireThat(!framing||framing.accepted,'NATIVE_CAPTION_FRAMING','Fixed native instruction contradicts preserved head framing');
 return {schema:'queen.native-fixed-prompt-evidence.v1',configuration:config,request,references:await references(refs),
  framing,captionsGenerated:0,generatedTokens:0,seconds:0,photographsGenerated:0};
}
async function prepareFixedNativeCaption(ctx,out,request,refs,config){
 const evidence=await fixedNativeEvidence(config,request,refs),folder=path.join(out,'fixed-prompt-'+idOf(request));
 await fs.mkdir(folder,{mode:0o700});
 const file=path.join(folder,'evidence.json');await freshJson(file,evidence);
 return {frame:request,proof:await fileRecord(file),seconds:0,generatedTokens:0};
}
export async function verifyNativeCaption(ctx,proof,request,actual,refs){
 const config=await bindNativePromptExpansion(ctx.runtime);
 if(isFixedNativePromptPolicy(config?.instructionPolicy)){
  const expected=await fixedNativeEvidence(config,request,refs),evidence=await scopedJson(proof,ctx.out);
  requireThat(same(evidence,expected)&&same(actual,request),'CONTRACT','Fixed native instruction, configuration or reference differs');
  return {proof,seconds:0,generatedTokens:0};
 }
 if(!guardedPose(config,request))return verifyCaptionAttempt(ctx,proof,request,actual,refs);
 const evidence=await scopedJson(proof,ctx.out),source=await references(refs);
 requireThat(evidence.schema==='queen.native-caption-framing-evidence.v1'&&evidence.status==='complete'&&
  same(evidence.configuration,config)&&same(evidence.original,request)&&same(evidence.references,source)&&
  evidence.maximumAttempts===2&&Array.isArray(evidence.attempts)&&evidence.attempts.length>=1&&evidence.attempts.length<=2&&
  evidence.selectedAttempt===evidence.attempts.length,'CONTRACT','Complete bounded caption framing evidence required');
 let seconds=0,generatedTokens=0;
 for(const [i,attempt]of evidence.attempts.entries()){
  const instruction=i===0?request:repairFraming(request);
  const checked=await verifyCaptionAttempt(ctx,attempt.proof,instruction,attempt.frame,refs);
  const diagnostic=nativeCaptionFramingDiagnostic(attempt.frame.prompt),last=i===evidence.attempts.length-1;
  requireThat(same(diagnostic,attempt.diagnostic)&&diagnostic.accepted===last&&(!last||same(actual,attempt.frame)),
   'CONTRACT','Caption framing decision, retry order or effective frame differs');
  seconds+=checked.seconds;generatedTokens+=checked.generatedTokens;
 }
 return {proof,seconds,generatedTokens};
}
export async function prepareNativeCaption(ctx,out,request,refs){
 const config=await bindNativePromptExpansion(ctx.runtime);
 if(isFixedNativePromptPolicy(config?.instructionPolicy))return prepareFixedNativeCaption(ctx,out,request,refs,config);
 if(!guardedPose(config,request))return prepareCaptionAttempt(ctx,out,request,refs);
 const id=idOf(request);requireThat(/^[a-z][a-z0-9-]{0,63}$/.test(id),'CONTRACT','Portable native caption identity required');
 const source=await references(refs),folder=path.join(out,'caption-'+id+'-framing');await fs.mkdir(folder,{mode:0o700});
 const report={schema:'queen.native-caption-framing-evidence.v1',photographsGenerated:0,configuration:config,original:request,references:source,maximumAttempts:2,attempts:[]};
 for(let i=0;i<2;i++){
  const attemptFolder=path.join(folder,'attempt-'+(i+1));await fs.mkdir(attemptFolder,{mode:0o700});
  let prepared;
  try{prepared=await prepareCaptionAttempt(ctx,attemptFolder,i===0?request:repairFraming(request),refs);}
  catch(error){await freshJson(path.join(folder,'qualification.failed.json'),{...report,status:'failed',failedAttempt:i+1,error:{code:error.code??'ERROR',message:error.message}});throw error;}
  const diagnostic=nativeCaptionFramingDiagnostic(prepared.frame.prompt);
  report.attempts.push({proof:prepared.proof,frame:prepared.frame,diagnostic});
  if(diagnostic.accepted){
   const file=path.join(folder,'evidence.json');await freshJson(file,{...report,status:'complete',selectedAttempt:i+1});
   const proof=await fileRecord(file),verified=await verifyNativeCaption(ctx,proof,request,prepared.frame,refs);
   return {frame:prepared.frame,...verified};
  }
 }
 const failure=path.join(folder,'qualification.failed.json');await freshJson(failure,{...report,status:'failed',selectedAttempt:null});
 throw Object.assign(new HeadPipelineError('NATIVE_CAPTION_FRAMING','Native captions contradict the preserved head framing after two preparations'),{nativeCaptionFailure:await fileRecord(failure)});
}

/** Read the refusal bound by the producing exception. Authenticate every
 * nested caption, input and receipt before attributing a stop to its text. */
export async function readNativeCaptionFramingFailure(root,proof){
 const value=await scopedJson(proof,root),config=value.configuration;
 requireThat(value.schema==='queen.native-caption-framing-evidence.v1'&&value.status==='failed'&&
  config?.schema==='queen.native-prompt-expansion.v1'&&config.instructionPolicy===NATIVE_CAPTION_POLICY&&
  guardedPose(config,value.original)&&value.maximumAttempts===2&&value.photographsGenerated===0&&
  value.selectedAttempt===null&&value.attempts?.length===2,'CONTRACT','Complete caption framing refusal required');
 let seconds=0,generatedTokens=0;
 for(const [i,a]of value.attempts.entries()){
  const request=i===0?value.original:repairFraming(value.original);
  const checked=await verifyCaptionAttempt({out:root},a.proof,request,a.frame,value.references,config);
  const diagnostic=nativeCaptionFramingDiagnostic(a.frame.prompt);
  requireThat(!diagnostic.accepted&&same(diagnostic,a.diagnostic),'CONTRACT','Caption framing refusal differs');
  seconds+=checked.seconds;generatedTokens+=checked.generatedTokens;
 }
 return {proof,seconds,generatedTokens,preparations:2,photographsGenerated:0};
}
