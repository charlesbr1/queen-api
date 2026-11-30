import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,freshJson,readJson} from '../lib/files.mjs';
import {bindNativePromptExpansion,NATIVE_CAPTION_POLICY} from '../lib/native-prompt-expansion.mjs';

/** Lightweight protocol double: never loads weights or generates a photo. */
export async function configureNativeCaptionFixture(ctx,root){
 const folder=path.join(root,'caption-runtime');await fs.mkdir(folder);
 for(const name of ['expression.py','flux3_mlx_prompt.py','flux3_prompt.py','flux3_backend.py'])await fs.writeFile(path.join(folder,name),'# fixture '+name+'\n');
 const venv=path.join(folder,'venv');await fs.mkdir(path.join(venv,'bin'),{recursive:true});
 await fs.writeFile(path.join(venv,'bin','python'),'#!/bin/sh\nexit 0\n',{mode:0o700});
 await fs.writeFile(path.join(venv,'pyvenv.cfg'),'fixture = true\n');
 await freshJson(path.join(folder,'backend.json'),{schema:'queen.flux3-mlx-pup-backend.v1'});
 ctx.out=root;ctx.runtime??={};ctx.runtime.recipe={...ctx.runtime.recipe,nativePromptInstructionPolicy:NATIVE_CAPTION_POLICY,flux:{model:'black-forest-labs/flux-3-image-klein'}};
 ctx.runtime.sources={...ctx.runtime.sources,expressionFlux:path.join(folder,'expression.py'),oralPromptBackend:path.join(folder,'backend.json')};
 ctx.runtime.executables={...ctx.runtime.executables,pythonPrompt:path.join(venv,'bin','python')};
 const fallback=ctx.run,calls=[];
 ctx.run=async(command,variables,execution)=>{
  if(command.executable!=='pythonPrompt')return fallback(command,variables,execution);
  calls.push({command,variables,execution});
  const input=command.args[2],output=command.args[6],request=await readJson(input),config=await bindNativePromptExpansion(ctx.runtime);
  await fs.mkdir(output);
  const frames=[];
  for(const frame of request.value.frames){
   const caption=path.join(output,frame.id+'.txt');await fs.writeFile(caption,'Photograph: '+frame.prompt+'\n');
   const references=[];
   for(const [index,source]of frame.references.entries()){
    const image=path.join(output,frame.id+'-ref-'+index+'.jpg');await fs.copyFile(source.path,image);
    references.push({source,captionInput:await fileRecord(image)});
   }
   frames.push({id:frame.id,instruction:frame.prompt,references,caption:await fileRecord(caption),seconds:1,generatedTokens:10});
  }
  await freshJson(path.join(output,'receipt.json'),{schema:'queen.flux3-prompt-expansion.v1',status:'complete',request:request.record,
   backend:config.backend,helper:config.helper,recipe:{policy:'bfl-i2i-mlx-greedy-language-q4-v1'},photographsGenerated:0,frames});
 };
 return calls;
}
