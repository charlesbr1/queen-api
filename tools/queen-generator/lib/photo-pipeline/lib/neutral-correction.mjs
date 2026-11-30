import {prepareNativeCaption,verifyNativeCaption} from './native-prompt-expansion.mjs';
import path from 'node:path';
import {isFlux3Recipe,verifyPhotographicBackend} from './photographic-recipe.mjs';
import {readJson,fileRecord,freshJson,canonical,within} from './files.mjs';
import {importNativeAttempt,readImportedNativeAttempt} from './native-attempt-cache.mjs';
import {imageRecord} from './images.mjs';
import {requireThat} from './errors.mjs';

export function validateNeutralCorrectionPolicy(policy,runtime){
 requireThat(policy&&canonical(Object.keys(policy).sort())===canonical(['prompt','schema'])&&policy.schema==='queen.native-neutral-correction-policy.v1'&&typeof policy.prompt==='string'&&policy.prompt.trim().length>0&&policy.prompt.length<=4096,'CONFIG','One explicit neutral correction prompt required');
 requireThat(runtime.recipe.nativePosePolicy&&runtime.sources.expressionFlux&&runtime.executables.pythonFlux,'CONFIG','Native neutral correction requires measured pose and native FLUX expressions');
}
/** A relaxed mouth is insufficient when generated lips retain a tooth slit.
 * Apply one invariant physical instruction; this never relaxes the pose gate. */
export function neutralCorrectionPrompt(policy){
 const prompt=policy.prompt+' The upper and lower lips must softly TOUCH along the ENTIRE seam, including BOTH corners, as when quietly humming MMM. No visible teeth and no opening between the lips. Keep the original lip shape and thickness; do not smile or clench.';
 requireThat(prompt.length<=4096,'CONFIG','Neutral correction prompt exceeds the expression limit');
 return prompt;
}
export async function nativeHeadReference(ctx,candidate){
 const pointId=candidate.pointId,root=ctx.stagePaths.fluxRaw;
 let file=candidate.nativeGeneration?.receipt.path??path.join(root,ctx.rawViewCache?'node'+pointId+'.native-receipt.json':'receipt.json');
 if(candidate.nativeGeneration)await fileRecord(file,{expected:candidate.nativeGeneration.receipt});
 const record=await fileRecord(file),input={role:'native-head-observation',path:candidate.rgb,sha256:candidate.sha256,receipt:file,receiptSha256:record.sha256};
 if((await readJson(file)).value.schema===undefined){
  const entry=ctx.runtime.rawViewCache?.find(c=>c.pointId===pointId);
  requireThat(entry?.script,'CONTRACT','Legacy native correction needs its original helper');
  const manifest=await fileRecord(path.join(root,'node'+pointId+'.native-manifest.json')),script=await fileRecord(entry.script);
  Object.assign(input,{nativeManifest:manifest.path,nativeManifestSha256:manifest.sha256,nativeScript:script.path,nativeScriptSha256:script.sha256});
 }
 return input;
}
export async function generateNeutralCorrection(ctx,out,source,candidate,parentPose){
 const input=await nativeHeadReference(ctx,candidate),id='neutral-view-'+candidate.pointId;
 const prepared=await prepareNativeCaption(ctx,out,{id,input,expression:{blink:0,jawOpen:0},prompt:neutralCorrectionPrompt(ctx.runtime.recipe.nativeNeutralCorrection)},[input]);
 const frame=prepared.frame;
 const manifest=path.join(out,'manifest.json'),nativeOut=path.join(out,'native');
 await freshJson(manifest,{schema:'queen.face.expression-input.v1',rootPhoto:{path:source.path,sha256:source.sha256},frames:[frame]});
 const cached=await importNativeAttempt(ctx,out,'neutral-correction',source,frame,candidate.pointId);
 if(cached){
  const correction={schema:'queen.native-neutral-correction.v1',generationId:cached.id,parent:await imageRecord(candidate.rgb,{size:768,expected:{sha256:candidate.sha256}}),parentPose,manifest:cached.nativeGeneration.manifest,receipt:cached.nativeGeneration.receipt,import:cached.import};
  const rgb=await imageRecord(cached.rgb,{size:768,expected:{sha256:cached.sha256}});
  await readNeutralCorrection(ctx,out,source,candidate,correction,rgb);return {...candidate,rgb:rgb.path,sha256:rgb.sha256,nativeCorrection:correction};
 }
 await ctx.run({executable:'pythonFlux',args:[ctx.runtime.sources.expressionFlux,'--manifest',manifest,'--output',nativeOut]},{out:nativeOut,manifest});
 const receipt=await fileRecord(path.join(nativeOut,'receipt.json')),rgb=await imageRecord(path.join(nativeOut,id+'.png'),{size:768});
 const correction={schema:'queen.native-neutral-correction.v1',generationId:id,...(prepared.proof?{promptExpansion:prepared.proof}:{}),parent:await imageRecord(candidate.rgb,{size:768,expected:{sha256:candidate.sha256}}),parentPose,manifest:await fileRecord(manifest),receipt};
 await readNeutralCorrection(ctx,out,source,candidate,correction,rgb);
 return {...candidate,rgb:rgb.path,sha256:rgb.sha256,nativeCorrection:correction};
}
export async function readNeutralCorrection(ctx,root,source,parent,correction,rgb){
 requireThat(correction?.schema==='queen.native-neutral-correction.v1'&&correction.parent.path===parent.rgb&&correction.parent.sha256===parent.sha256,'CONTRACT','Neutral correction raw parent differs');
 for(const r of [correction.manifest,correction.receipt]){requireThat(r&&within(root,r.path),'CONTRACT','Neutral correction provenance escaped its stage');await fileRecord(r.path,{expected:r});}
 if(correction.import){
  const input=await nativeHeadReference(ctx,parent),request={id:'neutral-view-'+parent.pointId,input,expression:{blink:0,jawOpen:0},prompt:neutralCorrectionPrompt(ctx.runtime.recipe.nativeNeutralCorrection)};
  const generated=await readImportedNativeAttempt(ctx,root,correction.import,'neutral-correction',source,request,parent.pointId);
  requireThat(generated.id===correction.generationId&&generated.rgb===rgb.path&&generated.sha256===rgb.sha256&&canonical(generated.nativeGeneration.manifest)===canonical(correction.manifest)&&canonical(generated.nativeGeneration.receipt)===canonical(correction.receipt),'CACHE_NATIVE','Imported neutral correction differs');return generated;
 }
 const m=(await readJson(correction.manifest.path)).value,r=(await readJson(correction.receipt.path)).value;
 const frame=m.frames?.[0],generated=r.frames?.[0],recipe=r.recipe;
 const expectedInput=await nativeHeadReference(ctx,parent);
 const expected={id:correction.generationId,input:expectedInput,expression:{blink:0,jawOpen:0},prompt:neutralCorrectionPrompt(ctx.runtime.recipe.nativeNeutralCorrection)};
 if(ctx.runtime.recipe.nativePromptInstructionPolicy)await verifyNativeCaption(ctx,correction.promptExpansion,expected,frame,[expectedInput]);
 else requireThat(frame?.prompt===expected.prompt,'CONTRACT','Neutral correction prompt differs');
 requireThat(m.schema==='queen.face.expression-input.v1'&&canonical(m.rootPhoto)===canonical({path:source.path,sha256:source.sha256})&&m.frames.length===1&&frame.id===correction.generationId&&canonical(frame.input)===canonical(expectedInput)&&canonical(frame.expression)==='{"blink":0,"jawOpen":0}','CONTRACT','Neutral correction request differs');
 requireThat(r.schema==='queen.face.expression-generation.v1'&&r.status==='complete'&&r.finishedUtc&&r.posedGuideUsed===false&&r.targetPackUsed===false&&r.manifestSha256===correction.manifest.sha256&&canonical(r.rootPhoto)===canonical(m.rootPhoto)&&r.frames.length===1,'CONTRACT','Complete native neutral correction receipt required');
 requireThat(isFlux3Recipe(recipe,'source-native-expression-edit')||(recipe?.model==='AbstractFramework/flux.2-klein-4b-4bit'&&recipe.revision==='4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd'&&recipe.mlxGen==='0.38.0'&&recipe.steps===4&&recipe.guidance===1&&recipe.seed===86&&recipe.inputMode==='source-native-expression-edit'&&canonical(recipe.size)==='[768,768]'),'CONTRACT','Pinned native correction recipe required');
 requireThat(['id','input','expression','prompt'].every(k=>canonical(generated[k])===canonical(frame[k]))&&generated.rgb===rgb.path&&generated.sha256===rgb.sha256&&within(root,rgb.path),'CONTRACT','Neutral correction output differs');
 await verifyPhotographicBackend(recipe);
 await imageRecord(rgb.path,{size:768,expected:rgb});
 return generated;
}
