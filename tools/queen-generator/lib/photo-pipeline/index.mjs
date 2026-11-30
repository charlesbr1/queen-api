import {applyNeutralCheckpoint,resumedNeutralFile} from './lib/neutral-resume.mjs';
import {sealNativeCommandEvidence,nativeCommandFailureCodes} from './lib/native-command-evidence.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {prepareContext, STAGES, verifySources, expand} from './lib/manifest.mjs';
import {executeStage,readRawGeneration} from './lib/stages.mjs';
import {runChild,commandDeadline} from './lib/process.mjs';
import {copyExclusive, freshJson, readJson, replaceState, tree, verifyTree, fingerprint, canonical, noLinks, fileRecord} from './lib/files.mjs';
import {requireThat, cancelled, safeError, HeadPipelineError} from './lib/errors.mjs';

export {preflightQueenHead, loadLocalManifest, headPreparationCommand, STAGES, RAW_STAGES, OBSERVED_STAGES, EXPRESSION_STAGES, LOWER_GRID_STEPS, STABLE_STEPS} from './lib/manifest.mjs';
export {HeadPipelineError} from './lib/errors.mjs';
let active = false;
const journalName='head-job.json';
function envelope(state) {return {state,sha256:fingerprint(state)};}
async function acquireLock(root) {
  const lock=path.join(root,'.queen-head.lock'),owner=randomUUID();
  try { await fs.mkdir(lock,{mode:0o700}); }
  catch(error) { if(error.code==='EEXIST') throw new HeadPipelineError('BUSY','Another head job owns this write scope');throw error; }
  try { await freshJson(path.join(lock,'owner.json'),{owner,pid:process.pid,createdAt:new Date().toISOString()}); }
  catch(error) {await fs.rmdir(lock);throw error;}
  return async()=>{
    await noLinks(lock);
    const {value}=await readJson(path.join(lock,'owner.json'));
    requireThat(value.owner===owner,'LOCK_CHANGED','Job lock ownership changed');
    await fs.unlink(path.join(lock,'owner.json'));await fs.rmdir(lock);
  };
}
function progress(callback,event) {
  // Observer errors cannot abandon a live child or change durable stage state.
  if(callback) try { const result=callback(Object.freeze(event));if(result?.catch) result.catch(()=>{}); } catch { /* observer only */ }
}
async function loadState(ctx,checkpoint) {
  const {value,record}=await readJson(path.join(ctx.out,journalName));
  requireThat(value && value.sha256===fingerprint(value.state),'CACHE_CORRUPT','Job journal checksum differs');
  const state=value.state;
  requireThat(!state.neutralIncomplete,'RESUME_MISMATCH','Inspect an interrupted continuation before another resume');
  if(checkpoint)await applyNeutralCheckpoint(ctx,state,checkpoint,record);
  requireThat(state.schema==='queen.head.job.v1' && state.fingerprint===ctx.identity && state.destination===ctx.out &&
    state.headOnly===!ctx.expressions && state.productionAccepted===false && Array.isArray(state.completed) && state.completed.length<=ctx.stages.length,
    'RESUME_MISMATCH','Recipe, sources or job identity differ; use a fresh destination');
  requireThat(canonical(state.sourceBundles?.guides??null)===canonical(ctx.guideBundle),'RESUME_MISMATCH','Guide source bundle differs; use a fresh destination');
  for(let i=0;i<state.completed.length;i++) {
    const entry=state.completed[i];
    requireThat(entry.stage===ctx.stages[i] && typeof entry.attempt==='string' && new RegExp('^stages/'+entry.stage+'/[a-f0-9-]{36}$').test(entry.attempt) && Array.isArray(entry.files),'CACHE_CORRUPT','Completed stage journal is invalid');
    await verifyTree(path.join(ctx.out,entry.attempt),entry.files,{packOutput:true});
  }
  if(state.rawIncomplete) {
    const entry=state.rawIncomplete;
    requireThat(ctx.raw&&!ctx.rawCache&&!ctx.rawViewCache&&ctx.stages[state.completed.length]==='fluxRaw'&&
      typeof entry.attempt==='string'&&/^stages\/fluxRaw\/[a-f0-9-]{36}$/.test(entry.attempt)&&Array.isArray(entry.files),
      'CACHE_RAW_PARTIAL','Interrupted raw attempt needs inspection before retry');
    await verifyTree(path.join(ctx.out,entry.attempt),entry.files,{packOutput:true});
  }
  if(state.expressionIncomplete){
    const entry=state.expressionIncomplete;
    requireThat(ctx.expressions&&ctx.stages[state.completed.length]==='fluxExpressions'&&typeof entry.attempt==='string'&&/^stages\/fluxExpressions\/[a-f0-9-]{36}$/.test(entry.attempt)&&Array.isArray(entry.files),'CACHE_EXPRESSION','Interrupted expression attempt needs inspection');
    await verifyTree(path.join(ctx.out,entry.attempt),entry.files,{packOutput:true});
  }
  if(state.stableIncomplete){
    const entry=state.stableIncomplete;
    requireThat(ctx.stableAppearance&&ctx.stages[state.completed.length]==='fluxStable'&&typeof entry.attempt==='string'&&/^stages\/fluxStable\/[a-f0-9-]{36}$/.test(entry.attempt)&&Array.isArray(entry.files),'CACHE_STABLE','Interrupted stable appearance attempt needs inspection');
    await verifyTree(path.join(ctx.out,entry.attempt),entry.files,{packOutput:true});
  }
  requireThat(state.input && /^input\.(png|jpg|jpeg|webp)$/.test(state.input.file) && state.input.sha256===ctx.photoRecord.sha256,'CACHE_CORRUPT','Staged source identity differs');
  await fileRecord(path.join(ctx.out,state.input.file),{expected:state.input});
  return state;
}
function finalStage(ctx){return ctx.stableAppearance?'compileStable':ctx.lowerGrid?'compileLowerGrid':ctx.expressions?'compileExpressions':ctx.observed?'compileObserved':'compile';}
function report(state,ctx) {
  const completed=state.completed.map(r=>r.stage);
  const done=completed.includes(finalStage(ctx)),rawDone=ctx.raw&&!ctx.observed&&completed.length===ctx.stages.length,last=state.completed.at(-1);
  const candidate=done?path.join(ctx.out,last.attempt,'output','head.queen'):null;
  return {schema:'queen.head.result.v1',status:rawDone?'raw':done?'diagnostic':'staged',diagnostic:true,headOnly:!ctx?.expressions,productionAccepted:false,visualAccepted:false,
    fullExpressionsValidated:false,publicIntegration:false,fingerprint:ctx.identity,completedStages:completed,
    nextStage:done||rawDone?null:ctx.stages[completed.length],output:candidate,outputSha256:state.outputSha256??null,journal:path.join(ctx.out,journalName),
    ...(rawDone?{rawViews:state.rawViews,rawSourceSha256:state.rawSourceSha256}: {})};
}

/** Local, serial diagnostic head workflow. Commands/runtimes are caller-owned;
 * preflight never runs them. No production acceptance transition exists here. */
export async function generateQueenHead({photo,outputDir,runtime,template,onProgress,signal,resumeCheckpoint}) {
  requireThat(!active,'BUSY','A head job is already active in this process');
  active=true;let ctx,state,release;
  try {
    cancelled(signal);
    progress(onProgress,{stage:'preflight',status:'checking',headOnly:!runtime?.recipe?.expressionTracks});
    ctx=await prepareContext({photo,outputDir,runtime,template,signal});
    requireThat(ctx.blocked.length===0,'ADAPTER_REQUIRED','Configure the portable head preparation adapter before generation');
    requireThat(ctx.runtime.recipe.flux && typeof ctx.runtime.recipe.flux==='object','CONFIG','Pin the exact supplied FLUX recipe');
    cancelled(signal);release=await acquireLock(ctx.root);
    if(ctx.runtime.resume) {
      state=await loadState(ctx,resumeCheckpoint);
    } else {
      try {await fs.mkdir(ctx.out,{mode:0o700});}
      catch(error) {if(error.code==='EEXIST') throw new HeadPipelineError('DESTINATION_EXISTS','Choose a fresh destination or explicitly resume its verified job');throw error;}
      const ext=path.extname(ctx.photoRecord.path).toLowerCase(),name='input'+ext;
      const input=await copyExclusive(ctx.photoRecord.path,path.join(ctx.out,name),ctx.photoRecord);
      await fs.mkdir(path.join(ctx.out,'stages'),{mode:0o700});
      state={schema:'queen.head.job.v1',destination:ctx.out,fingerprint:ctx.identity,headOnly:!ctx?.expressions,productionAccepted:false,
        sourceBundles:{guides:ctx.guideBundle},status:'running',createdAt:new Date().toISOString(),input:{file:name,sha256:input.sha256,bytes:input.bytes},completed:[],failures:[]};
      await freshJson(path.join(ctx.out,journalName),envelope(state));
    }
    ctx.stagePaths=Object.fromEntries(state.completed.map(e=>[e.stage,path.join(ctx.out,e.attempt,'output')]));
    // On resume all completed artifacts are verified before any process starts.
    for(const entry of state.completed) progress(onProgress,{stage:entry.stage,status:'reused',headOnly:!ctx?.expressions});
    const finish=ctx.runtime.until===undefined?ctx.stages.length-1:ctx.stages.indexOf(ctx.runtime.until);
    const save=()=>replaceState(path.join(ctx.out,journalName),envelope(state));
    for(let i=state.completed.length;i<=finish;i++) {
      cancelled(signal);
      const stage=ctx.stages[i];
      const parent=path.join(ctx.out,'stages',stage);
      await noLinks(parent,{missing:true});await fs.mkdir(parent,{recursive:true,mode:0o700});
      const partial=stage==='visionRaw'?state.neutralIncomplete:stage==='fluxRaw'?state.rawIncomplete:stage==='fluxExpressions'?state.expressionIncomplete:stage==='fluxStable'?state.stableIncomplete:null;
      const attempt=partial?path.join(ctx.out,partial.attempt):path.join(parent,randomUUID()),out=path.join(attempt,'output'),scratch=path.join(attempt,'scratch');
      ctx.resumeNeutralFiles=stage==='visionRaw'&&partial?new Map(partial.files.map(r=>[path.join(attempt,r.file),{sha256:r.sha256,bytes:r.bytes}])):null;
      ctx.resumeRawPartial=stage==='fluxRaw'&&Boolean(partial);ctx.resumeExpressionPartial=stage==='fluxExpressions'&&Boolean(partial);
      ctx.resumeStablePartial=stage==='fluxStable'&&Boolean(partial);
      if(partial&&stage==='fluxRaw') {
        // Resume the native helper in its original scope: its cache deliberately
        // pins exact PNG paths. Preserve the prior receipt verbatim first.
        const prior=ctx.stagePaths.fluxRaw;ctx.stagePaths.fluxRaw=out;
        try {
          const rows=await readRawGeneration(ctx,{partial:true});
          const {value}=await readJson(path.join(out,'receipt.json'));
          requireThat(value.status==='complete'||rows.length<ctx.runtime.recipe.rawRequests.length,
            'CACHE_RAW_PARTIAL','All raw images exist but their native receipt is unfinished; inspect before retry');
        } finally {if(prior===undefined)delete ctx.stagePaths.fluxRaw;else ctx.stagePaths.fluxRaw=prior;}
        await copyExclusive(path.join(out,'receipt.json'),path.join(attempt,'resume-'+randomUUID()+'.native-receipt.json'),await fileRecord(path.join(out,'receipt.json')));
      } else if(!partial) {await fs.mkdir(attempt,{mode:0o700});await fs.mkdir(scratch,{mode:0o700});}
      state.status='running';state.running={stage,attempt:path.relative(ctx.out,attempt)};await save();
      progress(onProgress,{stage,status:'running',headOnly:!ctx?.expressions});
      ctx.run=async(command,variables={},execution={})=>{
        // Only sealed Vision outputs from this paused stage may be reused.
        if(stage==='visionRaw'&&command.executable==='vision'&&await resumedNeutralFile(ctx,command.args[1]))return;
        const timeoutMs=commandDeadline(ctx.runtime.timeoutMs??0,execution);
        cancelled(signal);await verifySources(ctx,{weights:false});
        const vars={writeRoot:ctx.root,job:ctx.out,photo:path.join(ctx.out,state.input.file),photoSha256:ctx.photoRecord.sha256,scratch,...variables};
        for(const item of ctx.inputs) vars['sha.'+item.role]=item.sha256;
        for(const [key,file] of Object.entries(ctx.runtime.sources)) vars['source.'+key]=file;
        for(const [key,file] of Object.entries(ctx.runtime.executables)) vars['runtime.'+key]=file;
        for(const [key,file] of Object.entries(ctx.template)) vars['template.'+key]=file;
        const configuredEnv=Object.fromEntries(Object.entries(ctx.runtime.env??{}).map(([key,value])=>[key,expand(value,vars)]));
        const env={LANG:'C',LC_ALL:'C',...configuredEnv,UV_OFFLINE:'1',HF_HUB_OFFLINE:'1',HF_DATASETS_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',
          PIP_NO_INDEX:'1',PYTHONDONTWRITEBYTECODE:'1',TMPDIR:scratch,TMP:scratch,TEMP:scratch,XDG_CACHE_HOME:scratch,
          NUMBA_CACHE_DIR:path.join(scratch,'numba-cache')};
        await runChild({executable:ctx.runtime.executables[command.executable],args:command.args.map(a=>expand(a,vars)),cwd:attempt,env,prefix:ctx.prefix,signal,
          graceMs:ctx.runtime.graceMs??1000,timeoutMs});
        cancelled(signal);
      };
      await executeStage(stage,ctx,out);
      cancelled(signal);await verifySources(ctx,{weights:false});
      // Earlier receipts/master files must remain immutable even when a later
      // native command is given paths to them.
      for(const previous of state.completed) await verifyTree(path.join(ctx.out,previous.attempt),previous.files,{packOutput:true});
      const files=await tree(attempt,{packOutput:true});
      requireThat(files.length>0,'CONTRACT','Stage produced no durable artifacts');
      state.completed.push({stage,attempt:path.relative(ctx.out,attempt),files,completedAt:new Date().toISOString()});
      if(stage==='visionRaw')delete state.neutralIncomplete;
      if(stage==='fluxRaw')delete state.rawIncomplete;
      if(stage==='fluxExpressions')delete state.expressionIncomplete;
      if(stage==='fluxStable')delete state.stableIncomplete;
      delete state.running;ctx.stagePaths[stage]=out;await save();
      progress(onProgress,{stage,status:'complete',headOnly:!ctx?.expressions});
    }
    cancelled(signal);await verifySources(ctx);
    state.status=state.completed.length===ctx.stages.length?(ctx.raw&&!ctx.observed?'raw':'diagnostic'):'staged';
    if(state.status==='raw') {
      const {value}=await readJson(path.join(ctx.stagePaths.rawManifest,'manifest.json'));
      state.rawViews=(await readRawGeneration(ctx)).map(({pointId,yaw,pitch,rgb,sha256})=>({pointId,yaw,pitch,rgb,sha256}));state.rawSourceSha256=value.source.sha256;
    }
    if(state.status==='diagnostic') state.outputSha256=(await fileRecord(path.join(ctx.stagePaths[finalStage(ctx)],'head.queen'),{packOutput:true})).sha256;
    state.finishedAt=new Date().toISOString();await save();
    return report(state,ctx);
  } catch(error) {
    const safe=safeError(error);
    if(state&&ctx) {
      // A raw attempt may already contain costly completed images. Seal it after
      // the child group has stopped; an explicit resume verifies this inventory
      // and the native partial receipt before starting another process.
      if(ctx.raw&&!ctx.rawCache&&!ctx.rawViewCache&&state.running?.stage==='fluxRaw') {
        const attempt=state.running.attempt;
        state.rawIncomplete={attempt,files:null};
        try {state.rawIncomplete.files=await tree(path.join(ctx.out,attempt),{packOutput:true});} catch { /* refuse an unsealed retry */ }
      }
      if(ctx.expressions&&state.running?.stage==='fluxExpressions'){
        const attempt=state.running.attempt;state.expressionIncomplete={attempt,files:null};
        try{state.expressionIncomplete.files=await tree(path.join(ctx.out,attempt),{packOutput:true});}catch{}
      }
      if(ctx.stableAppearance&&state.running?.stage==='fluxStable'){
        const attempt=state.running.attempt;state.stableIncomplete={attempt,files:null};
        try{state.stableIncomplete.files=await tree(path.join(ctx.out,attempt),{packOutput:true});}catch{}
      }
      state.status=safe.code==='CANCELLED'?'cancelled':'failed';
      const failure={stage:state.running?.stage??'verification',code:safe.code,at:new Date().toISOString()};
      if(state.running&&nativeCommandFailureCodes.has(safe.code)){
        // runChild has returned and closed its logs. Seal only command evidence;
        // failed outputs remain ineligible and no native process is inspected.
        try{failure.commandEvidence=await sealNativeCommandEvidence(ctx.out,state.running);}
        catch(e){failure.commandEvidenceUnavailable=safeError(e).code;}
      }
      state.failures.push(failure);
      delete state.running;
      try {await replaceState(path.join(ctx.out,journalName),envelope(state));} catch { /* preserve original error */ }
    }
    progress(onProgress,{stage:'job',status:safe.code==='CANCELLED'?'cancelled':'failed',code:safe.code,headOnly:!ctx?.expressions});
    throw safe;
  } finally {
    try {await release?.();} finally {active=false;}
  }
}
