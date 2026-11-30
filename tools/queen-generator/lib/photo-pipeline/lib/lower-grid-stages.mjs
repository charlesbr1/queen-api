import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,canonical} from './files.mjs';
import {requireThat} from './errors.mjs';
export const LOWER_GRID_STEPS=Object.freeze(['prepareLowerGrid','compileLowerGrid']);
export function validateLowerGridRecipe(runtime){
 const r=runtime.recipe.lowerGrid;
 requireThat(runtime.recipe.expressionComposition==='native-local-features-v1'&&canonical(r)===canonical({method:'rife-jaw-tps-v1',steps:8,size:[384,160],crop:[0,448,768,320]}),'CONFIG','Pin the complete native lower-grid recipe');
 requireThat(canonical(runtime.recipe.observedBank?.routes?.map(r=>r.control))==='[[-1,0],[0,-1],[1,0],[0,1]]','CONFIG','Lower grid requires canonical five head poses');
 for(const key of ['lowerGrid','lowerCompile','rifeModel','faceParser','faceParserModel'])requireThat(typeof runtime.sources?.[key]==='string'&&path.isAbsolute(runtime.sources[key]),'SOURCE','Explicit lower-grid source/model required');
 requireThat(typeof runtime.executables?.rife==='string'&&path.isAbsolute(runtime.executables.rife),'RUNTIME','Explicit RIFE runtime required');
 for(const key of ['rifeModel','faceParserModel'])requireThat(runtime.weights?.some(w=>w.path===runtime.sources[key]),'CONFIG','Lower-grid model must have pinned expected hash and size');
}
export async function executeLowerGridStage(name,ctx,out){
 const source=ctx.runtime.sources,dir=name=>{requireThat(ctx.stagePaths[name],'CONTRACT','Missing lower-grid upstream');return ctx.stagePaths[name];};
 const archive=path.join(dir('compileExpressions'),'head.queen'),parent=await fileRecord(archive,{packOutput:true});
 const observations=path.join(dir('observedPrepare'),'observations.json'),fields=path.join(dir('fitObserved'),'node-fields.bin');
 const call=args=>ctx.run(ctx.runtime.commands?.[name]??args,{out});
 if(name==='prepareLowerGrid'){
  await call({executable:'pythonMatting',args:[source.lowerGrid,'--observations',observations,'--fields',fields,'--archive-sha256',parent.sha256,'--recipe-sha256',ctx.identity,'--rife','{runtime.rife}','--model',source.rifeModel,'--vision','{runtime.vision}','--parser-source',source.faceParser,'--parser-model',source.faceParserModel,'--cwebp','{runtime.cwebp}','--output','{out}']});
  const r=(await readJson(path.join(out,'receipt.json'))).value;
  requireThat(r.schema==='queen.lower-grid.v1'&&r.archiveSha256===parent.sha256&&r.recipeSha256===ctx.identity&&r.observationsSha256===(await fileRecord(observations)).sha256&&r.headFieldsSha256===(await fileRecord(fields)).sha256&&r.nodes?.length===145&&r.productionAccepted===false,'CONTRACT','Unbound lower-grid result');
  return;
 }
 if(name==='compileLowerGrid'){
  await fs.mkdir(out,{mode:0o700});
  await call({executable:'node',args:[source.lowerCompile,'--archive',archive,'--receipt',path.join(dir('prepareLowerGrid'),'receipt.json'),'--output',path.join(out,'head.queen')]});
  const r=(await readJson(path.join(out,'head.queen.receipt.json'))).value;
  requireThat(r.schema==='queen.lower-grid-compile.v1'&&r.parentArchiveSha256===parent.sha256&&r.nativeTexturesUnchanged===true&&r.headFieldsUnchanged===true&&r.productionAccepted===false&&r.visualAccepted===false,'CONTRACT','Lower-grid compile contract failed');
  await fileRecord(path.join(out,'head.queen'),{packOutput:true,expected:{sha256:r.archiveSha256,bytes:r.sizes.archive}});return;
 }
 throw Error('Unknown lower-grid stage');
}
