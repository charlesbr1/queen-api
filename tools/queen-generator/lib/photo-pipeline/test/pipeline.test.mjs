import {readNativeCommandFailures} from '../lib/native-command-evidence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {generateQueenHead,preflightQueenHead,loadLocalManifest,STAGES,RAW_STAGES} from '../index.mjs';
import {parseArgs} from '../cli.mjs';
import {imageRecord} from '../lib/images.mjs';
import {prepareContext,verifySources} from '../lib/manifest.mjs';
import {fileRecord,canonical,sha} from '../lib/files.mjs';
import {png,hash} from './fixture-stage.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const working=path.join(root,'.test-work');
const fixture=fileURLToPath(new URL('./fixture-stage.mjs',import.meta.url));
const wrapper=fileURLToPath(new URL('./sandbox-prefix.mjs',import.meta.url));
const json=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function setup(t,{hold=false,failFirst=false}={}) {
  await fs.mkdir(working,{recursive:true});const folder=await fs.mkdtemp(path.join(working,'job-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const runtime={writeRoot:folder,executables:{node:process.execPath,python:process.execPath,cwebp:process.execPath},sources:{},dependencies:[fixture],weights:[],
    env:{HF_HUB_CACHE:folder,PATH:path.dirname(process.execPath)},recipe:{head:'synthetic-cpu-fixture',flux:{fixture:true,helperSha256:'{sha.source.flux}'}},graceMs:100,timeoutMs:10000};
  for(const role of ['prepare','flux','matting','guides','fit','media','compile','vision']) {
    const file=path.join(folder,role+'.mjs');
    await fs.writeFile(file,'#!/usr/bin/env node\nimport {fixture} from '+JSON.stringify(fixture)+';\nawait fixture('+JSON.stringify(role)+','+JSON.stringify({hold:role==='prepare'&&hold,failFirst:role==='prepare'&&failFirst})+');\n',{mode:0o700});
    if(role==='vision')runtime.executables.vision=file;else runtime.sources[role]=file;
  }
  runtime.prepare={command:{executable:'node',args:['{source.prepare}','--photo','{photo}','--output','{out}']},guide:'neutral-guide-gray1024.png',receipt:'receipt.json',requiredReceipt:{headOnly:true,gatePass:true}};
  const profile=path.join(folder,'fixture-policy.txt');await fs.writeFile(profile,'CPU forwarding fixture; no actual sandbox proof');
  runtime.sandbox={executable:process.execPath,args:[wrapper,'{sandboxProfile}','{writeRoot}'],profile,profileSha256:await fs.readFile(profile).then(hash),networkDenied:true,writesConfined:true,packReadsDenied:true};
  // Prefix wrapper source is an explicitly declared local dependency too.
  runtime.dependencies.push(wrapper);
  const weights=path.join(folder,'weights.bin');await fs.writeFile(weights,'FAKE WEIGHTS NEVER LOADED');runtime.weights=[{path:weights,sha256:await fs.readFile(weights).then(hash),bytes:(await fs.stat(weights)).size}];
  const template={resources:path.join(folder,'resources.json'),landmarks:path.join(folder,'landmarks.json'),validationWeights:path.join(folder,'validation.json')};
  await fs.writeFile(template.resources,JSON.stringify({blobs:[]}));await fs.writeFile(template.landmarks,'{}');await fs.writeFile(template.validationWeights,'{}');
  const photo=path.join(folder,'source.png');await fs.writeFile(photo,png(48));
  return {folder,photo,outputDir:path.join(folder,'fresh'),runtime,template};
}
async function run(f,options={}) {return generateQueenHead({...f,...options});}
async function completed(f) {const state=(await json(path.join(f.outputDir,'head-job.json'))).state;return Object.fromEntries(state.completed.map(e=>[e.stage,path.join(f.outputDir,e.attempt,'output')]));}
async function code(promise,expected) {await assert.rejects(promise,e=>e.code===expected);}
async function waitFor(fn) {const deadline=performance.now()+10000;while(performance.now()<deadline){const result=await fn();if(result)return result;await delay(10);}throw Error('Timed out waiting for CPU fixture');}
async function guidePackage(f) {
  const dir=path.join(f.folder,'head_guides');await fs.mkdir(dir);
  for(const name of ['__init__.py','geometry.py','policy.py','projection.py','support.py']) await fs.writeFile(path.join(dir,name),name==='__init__.py'?'':'# Synthetic hash fixture '+name+'\n');
  f.runtime.guideModules=dir;return dir;
}
async function rawSetup(t,{wrongPrompt=false,holdAfterFirst=false}={}) {
  const f=await setup(t);
  for(const key of ['guides','matting','fit','media','compile'])delete f.runtime.sources[key];
  delete f.runtime.executables.cwebp;
  await fs.writeFile(f.runtime.sources.flux,'#!/usr/bin/env node\nimport {fixture} from '+JSON.stringify(fixture)+';\nawait fixture("rawFlux",'+JSON.stringify({wrongPrompt,holdAfterFirst})+');\n',{mode:0o700});
  f.runtime.recipe={head:'synthetic-raw-probe',flux:{fixture:true,inputMode:'original-photo-only',helperSha256:'{sha.source.flux}',fixedHelperSha256:hash(await fs.readFile(fixture))},
    rawRequests:[{pointId:10,yaw:0,pitch:-20,prompt:'A centered upward nod.'},{pointId:3,yaw:0,pitch:20,prompt:'A centered downward nod.'}]};
  return f;
}

test('raw mode generates explicit observations from one original without guides, matting or a queen',async t=>{
  const f=await rawSetup(t);assert.deepEqual((await preflightQueenHead(f)).stages,RAW_STAGES);
  const events=[],result=await run(f,{onProgress:e=>events.push(e)});assert.equal(result.status,'raw');assert.equal(result.output,null);assert.equal(result.nextStage,null);
  assert.deepEqual(result.completedStages,RAW_STAGES);assert.deepEqual(result.rawViews.map(r=>r.pointId),[10,3]);
  const dirs=await completed(f),manifest=await json(path.join(dirs.rawManifest,'manifest.json')),native=await json(path.join(dirs.fluxRaw,'receipt.json'));
  assert.equal(manifest.source.path,path.join(dirs.preparePhoto,'neutral-guide-gray1024.png'));assert.equal(manifest.source.role,'original-head-photo');
  assert.ok(native.frames.every(f=>f.sourceSha256===manifest.source.sha256));assert.equal(result.rawSourceSha256,manifest.source.sha256);
  f.runtime.resume=true;events.length=0;assert.deepEqual((await run(f,{onProgress:e=>events.push(e)})).rawViews,result.rawViews);
  assert.equal(events.filter(e=>e.status==='running').length,0);
  f.runtime.recipe.rawRequests[0].prompt='Different';await code(run(f),'RESUME_MISMATCH');
});
test('raw mode refuses a receipt for a different prompt before committing the stage',async t=>{
  const f=await rawSetup(t,{wrongPrompt:true});await code(run(f),'CONTRACT');
  const state=(await json(path.join(f.outputDir,'head-job.json'))).state;
  assert.deepEqual(state.completed.map(s=>s.stage),['preparePhoto','rawManifest']);
  f.runtime.resume=true;await code(run(f),'CONTRACT');
  assert.equal((await fs.readdir(path.join(f.outputDir,'stages','fluxRaw'))).length,1);
});
async function interruptedRaw(t) {
  const f=await rawSetup(t,{holdAfterFirst:true}),controller=new AbortController();
  const running=run(f,{signal:controller.signal});const caught=running.catch(()=>{});
  let partial;
  try {partial=await waitFor(async()=>{
    try {const state=(await json(path.join(f.outputDir,'head-job.json'))).state;if(state.running?.stage!=='fluxRaw')return false;
      const out=path.join(f.outputDir,state.running.attempt,'output'),value=await json(path.join(out,'receipt.json'));
      return value.frames.length===1?{out,value}:false;
    } catch {return false;}
  });} finally {controller.abort();await caught;}
  await code(running,'CANCELLED');f.runtime.resume=true;
  return {f,...partial};
}
test('raw cancellation resumes only pending images, preserving PNG and the prior native receipt',async t=>{
  const {f,out,value}=await interruptedRaw(t),file=value.frames[0].rgb;
  const image=await fs.readFile(file),native=await fs.readFile(path.join(out,'receipt.json')),mtime=(await fs.stat(file)).mtimeMs;
  const result=await run(f);assert.equal(result.status,'raw');
  const dirs=await completed(f);assert.equal(dirs.fluxRaw,out);
  assert.deepEqual(await fs.readFile(file),image);assert.equal((await fs.stat(file)).mtimeMs,mtime);
  assert.deepEqual((await json(path.join(out,'fixture-pending-resume.json'))).pointIds,[3]);
  const attempt=path.dirname(out),copies=(await fs.readdir(attempt)).filter(n=>/^resume-.*\.native-receipt\.json$/.test(n));
  assert.equal(copies.length,1);assert.deepEqual(await fs.readFile(path.join(attempt,copies[0])),native);
  assert.equal((await json(result.journal)).state.rawIncomplete,undefined);
});
test('raw partial cache changes are refused before another child can run',async t=>{
  const {f,out,value}=await interruptedRaw(t);
  await fs.appendFile(value.frames[0].rgb,'changed');await code(run(f),'CACHE_CORRUPT');
  await assert.rejects(fs.stat(path.join(out,'fixture-pending-resume.json')),e=>e.code==='ENOENT');
});
test('raw observations import exact native cache bytes with an audited path mapping and no second inference',async t=>{
  const f=await rawSetup(t),first=await run(f),native=await completed(f);
  const original=await fs.readFile(path.join(native.fluxRaw,'receipt.json'));
  const helper=path.join(f.folder,'recorded-helper.mjs');await fs.copyFile(f.runtime.sources.flux,helper);
  f.runtime.rawCache={manifest:path.join(native.rawManifest,'manifest.json'),receipt:path.join(native.fluxRaw,'receipt.json'),helper,support:fixture};
  // A current I/O-only source revision must not rewrite the completed native
  // receipt, and must still be the code used by future uncached inference.
  await fs.appendFile(f.runtime.sources.flux,'\n// current output recovery change\n');
  for(const [key,value] of Object.entries({seed:87,steps:5,guidance:2,size:[512,512],scheduler:'changed',canvasPolicy:'changed',futureConditioning:'changed'})){
    f.runtime.recipe.flux[key]=value;await code(preflightQueenHead(f),'CACHE_RAW');delete f.runtime.recipe.flux[key];
  }
  const helperBytes=await fs.readFile(helper);await fs.appendFile(helper,'changed');await code(preflightQueenHead(f),'HASH_MISMATCH');await fs.writeFile(helper,helperBytes);
  f.outputDir=path.join(f.folder,'imported');const result=await run(f),dirs=await completed(f);
  assert.deepEqual(result.rawViews.map(r=>r.sha256),first.rawViews.map(r=>r.sha256));
  assert.deepEqual(await fs.readFile(path.join(dirs.fluxRaw,'receipt.json')),original);
  const proof=await json(path.join(dirs.fluxRaw,'cache-import.json'));assert.equal(proof.inferenceRun,false);assert.equal(proof.receiptCopiedVerbatim,true);
  assert.deepEqual(await fs.readFile(path.join(dirs.fluxRaw,proof.nativeCode.helper.file)),helperBytes);
  assert.equal(proof.nativeCode.support.sha256,hash(await fs.readFile(fixture)));
  assert.ok(result.rawViews.every(r=>r.rgb.startsWith(f.outputDir+'/')));
  await assert.rejects(fs.stat(path.join(dirs.fluxRaw,'fixture-invocation.json')),e=>e.code==='ENOENT');
  f.runtime.resume=true;assert.deepEqual((await run(f)).rawViews,result.rawViews);
  await fs.appendFile(first.rawViews[0].rgb,'changed');await code(preflightQueenHead(f),'HASH_MISMATCH');
});
test('raw mode refuses warped inputs, invalid requests and an old terminal stage',async t=>{
  const f=await rawSetup(t);f.runtime.sources.guides=f.runtime.sources.flux;await code(preflightQueenHead(f),'CONFIG');delete f.runtime.sources.guides;
  f.runtime.until='compile';await code(preflightQueenHead(f),'CONFIG');delete f.runtime.until;
  f.runtime.recipe.rawRequests[0].guide=f.photo;await code(preflightQueenHead(f),'CONFIG');delete f.runtime.recipe.rawRequests[0].guide;
  f.runtime.recipe.rawRequests[0].yaw=NaN;await code(preflightQueenHead(f),'CONFIG');
  assert.equal(parseArgs(['--photo','a','--output-dir','b','--until','fluxRaw'])['--until'],'fluxRaw');
});

test('preflight hashes local inputs without a child, destination or lock',async t=>{
  const f=await setup(t),before=(await fs.readdir(f.folder)).sort();
  const result=await preflightQueenHead(f);assert.equal(result.status,'ready');assert.equal(result.inferenceRun,false);assert.equal(result.checks.runtimeExecuted,false);
  assert.deepEqual((await fs.readdir(f.folder)).sort(),before);
  f.runtime.prepare=null;assert.deepEqual((await preflightQueenHead(f)).blocked,[{stage:'preparePhoto',code:'ADAPTER_REQUIRED'}]);
  await code(run(f),'ADAPTER_REQUIRED');
});
test('pack aliases, parent symlinks, oversized images and bad CLI flags are refused',async t=>{
  const f=await setup(t),pack=path.join(f.folder,'synthetic.queen'),alias=path.join(f.folder,'alias.png');
  await fs.writeFile(pack,'SYNTHETIC DENIAL FIXTURE');await fs.symlink(pack,alias);
  await code(preflightQueenHead({...f,photo:pack}),'PACK_INPUT');await code(preflightQueenHead({...f,photo:alias}),'SYMLINK');
  const dir=path.join(f.folder,'link-dir');await fs.symlink(f.folder,dir);await code(preflightQueenHead({...f,photo:path.join(dir,'source.png')}),'SYMLINK');
  const huge=path.join(f.folder,'huge.png');await fs.writeFile(huge,Buffer.alloc(20*1024*1024+1));await code(imageRecord(huge,{photo:true}),'FILE_LIMIT');
  const small=png(48);small.writeUInt32BE(2000000,16);await fs.writeFile(path.join(f.folder,'dimensions.png'),small);await code(imageRecord(path.join(f.folder,'dimensions.png'),{photo:true}),'IMAGE_LIMIT');
  for(const args of [['--photo'],['--resume','--resume'],['--batch','x'],['--photo','x','--output-dir','y','--until','notAStage']])assert.throws(()=>parseArgs(args),e=>e.code==='CLI');
});
test('weight pinning, explicit environment and write scope are enforced',async t=>{
  const f=await setup(t);f.runtime.weights[0].sha256='0'.repeat(64);await code(preflightQueenHead(f),'HASH_MISMATCH');
  f.runtime.weights[0].sha256=await fs.readFile(f.runtime.weights[0].path).then(hash);f.runtime.env.HF_TOKEN='NEVER_PERSIST_THIS_TOKEN';await code(preflightQueenHead(f),'ENV');
  delete f.runtime.env.HF_TOKEN;await code(preflightQueenHead({...f,outputDir:path.join(f.folder,'nested','child')}),'DESTINATION');
  f.runtime.sandbox.args=[wrapper,'{sandboxProfile}'];await code(preflightQueenHead(f),'SANDBOX');
});
test('complete CPU workflow uses original guide0, authentic neutral cache and one pending16 command',async t=>{
  const f=await setup(t);process.env.QUEEN_TEST_SECRET='NEVER_PERSIST_THIS_TOKEN';t.after(()=>delete process.env.QUEEN_TEST_SECRET);
  const events=[];const result=await run(f,{onProgress:e=>events.push(e)});assert.equal(result.status,'diagnostic');assert.equal(result.headOnly,true);assert.equal(result.productionAccepted,false);
  const dirs=await completed(f),single=await json(path.join(dirs.neutralPose,'manifest.json')),final=await json(path.join(dirs.fluxManifest17,'manifest.json')),rebuilt=await json(path.join(dirs.guides17,'receipt.json'));
  assert.equal(final.frames[0].guide,single.frames[0].guide);assert.equal(final.frames[0].sha256,single.frames[0].sha256);assert.notEqual(final.frames[0].sha256,rebuilt.frames[0].sha256);
  assert.equal((await json(path.join(dirs.fluxNeutral,'fixture-pending.json'))).count,1);assert.equal((await json(path.join(dirs.flux17,'fixture-pending.json'))).count,16);
  const nf=await json(path.join(dirs.fluxNeutral,'receipt.json')),ff=await json(path.join(dirs.flux17,'receipt.json'));assert.equal(ff.frames[0].sha256,nf.frames[0].sha256);assert.equal(ff.frames[0].rgb,nf.frames[0].rgb);
  assert.equal((await json(path.join(dirs.alphaNeutral,'fixture-invocation.json'))).args.pose,'0,0');assert.equal((await json(path.join(dirs.flux17,'cache-import.json'))).receiptCopiedVerbatim,true);
  for(const stage of ['preparePhoto','fluxNeutral','flux17']) assert.equal((await json(path.join(dirs[stage],'fixture-invocation.json'))).credentialInherited,false);
  assert.ok(!JSON.stringify(events).includes('NEVER_PERSIST'));assert.ok(!(await fs.readFile(result.journal,'utf8')).includes('NEVER_PERSIST'));
  f.runtime.resume=true;events.length=0;const reused=await run(f,{onProgress:e=>events.push(e)});assert.equal(reused.outputSha256,result.outputSha256);assert.equal(events.filter(e=>e.status==='reused').length,STAGES.length);assert.equal(events.filter(e=>e.status==='running').length,0);
});
test('staged continuation is explicit; existing output is never overwritten',async t=>{
  const f=await setup(t);f.runtime.until='neutralPose';const first=await run(f);assert.equal(first.status,'staged');assert.equal(first.output,null);assert.equal(first.nextStage,'fluxNeutral');
  const before=await fs.readFile(first.journal);await code(run(f),'DESTINATION_EXISTS');assert.deepEqual(await fs.readFile(first.journal),before);
  f.runtime.resume=true;delete f.runtime.until;assert.equal((await run(f)).status,'diagnostic');
});
test('resume refuses corrupted output, changed source/recipe and journal checksum',async t=>{
  const f=await setup(t);f.runtime.until='neutralPose';await run(f);const dirs=await completed(f);f.runtime.resume=true;
  const guide=path.join(dirs.preparePhoto,'neutral-guide-gray1024.png'),original=await fs.readFile(guide);await fs.writeFile(guide,png(1024,99));await code(run(f),'CACHE_CORRUPT');await fs.writeFile(guide,original);
  f.runtime.recipe.changed=true;await code(run(f),'RESUME_MISMATCH');delete f.runtime.recipe.changed;
  const source=f.runtime.sources.flux,sourceBytes=await fs.readFile(source);await fs.appendFile(source,'\n// mutation');await code(run(f),'RESUME_MISMATCH');await fs.writeFile(source,sourceBytes);
  const journal=path.join(f.outputDir,'head-job.json'),state=await json(journal);state.state.productionAccepted=true;await fs.writeFile(journal,JSON.stringify(state));await code(run(f),'CACHE_CORRUPT');
});
test('concurrency rejects a second job; cancellation kills the child group and releases lock',async t=>{
  const f=await setup(t,{hold:true}),controller=new AbortController();let running;
  const started=new Promise(resolve=>{running=run(f,{signal:controller.signal,onProgress:e=>{if(e.stage==='preparePhoto'&&e.status==='running')resolve();}});});
  const caught=running?.catch(()=>{}); // running is assigned synchronously by promise executor.
  await started;
  const descendant=await waitFor(async()=>{
    const state=await json(path.join(f.outputDir,'head-job.json'));
    const file=path.join(f.outputDir,state.state.running.attempt,'output','descendant.json');try{return await json(file);}catch{return null;}
  });
  await code(run({...f,outputDir:path.join(f.folder,'second')}),'BUSY');
  controller.abort('PRIVATE_ABORT_REASON');await code(running,'CANCELLED');await caught;
  await assert.rejects(fs.stat(path.join(f.folder,'.queen-head.lock')),e=>e.code==='ENOENT');
  await waitFor(async()=>{try{process.kill(descendant.pid,0);return false;}catch(e){return e.code==='ESRCH';}});
  assert.ok(!(await fs.readFile(path.join(f.outputDir,'head-job.json'),'utf8')).includes('PRIVATE_ABORT_REASON'));
  // The cancelled attempt is preserved; resumption uses a fresh attempt directory.
  const dirs=await fs.readdir(path.join(f.outputDir,'stages','preparePhoto'));assert.equal(dirs.length,1);
});
test('filesystem lock refuses an existing owner without starting a stage',async t=>{
  const f=await setup(t),lock=path.join(f.folder,'.queen-head.lock');await fs.mkdir(lock);await fs.writeFile(path.join(lock,'owner.json'),'{}');
  await code(run(f),'BUSY');await assert.rejects(fs.stat(f.outputDir),e=>e.code==='ENOENT');
});
test('failed stages retry in fresh attempts with immutable earlier artifacts',async t=>{
  const f=await setup(t,{failFirst:true});f.runtime.until='neutralPose';await code(run(f),'CHILD_FAILED');
  const failure=(await json(path.join(f.outputDir,'head-job.json'))).state.failures.at(-1);
  const commandFailures=await readNativeCommandFailures(f.outputDir,failure);
  assert.equal(commandFailures.length,1);assert.equal(commandFailures[0].stage,'preparePhoto');
  assert.equal(commandFailures[0].reason,'child-failed');
  const parent=path.join(f.outputDir,'stages','preparePhoto'),first=(await fs.readdir(parent))[0],file=path.join(parent,first,'output','fixture-invocation.json'),bytes=await fs.readFile(file);
  f.runtime.resume=true;assert.equal((await run(f)).status,'staged');assert.equal((await fs.readdir(parent)).length,2);assert.deepEqual(await fs.readFile(file),bytes);
  assert.ok(!(await fs.readFile(path.join(f.outputDir,'head-job.json'),'utf8')).includes('NEVER_PERSIST_THIS_TOKEN'));
});
test('literal metacharacters and observer failures do not invoke a shell or abandon work',async t=>{
  const f=await setup(t);f.outputDir=path.join(f.folder,'fresh $(touch injected); spaces');f.runtime.until='preparePhoto';
  assert.equal((await run(f,{onProgress:()=>{throw Error('PRIVATE_CALLBACK_ERROR');}})).status,'staged');
  await assert.rejects(fs.stat(path.join(f.folder,'injected')),e=>e.code==='ENOENT');
  assert.ok(!(await fs.readFile(path.join(f.outputDir,'head-job.json'),'utf8')).includes('PRIVATE_CALLBACK_ERROR'));
});
test('pre-aborted jobs and mismatched helper hashes launch no native stage',async t=>{
  const f=await setup(t),controller=new AbortController();controller.abort('PRIVATE_REASON');await code(run(f,{signal:controller.signal}),'CANCELLED');
  f.runtime.recipe.flux.helperSha256='0'.repeat(64);await code(preflightQueenHead(f),'RECIPE_HELPER');await assert.rejects(fs.stat(f.outputDir),e=>e.code==='ENOENT');
});
test('corrupted FLUX receipt blocks resume before a new native process',async t=>{
  const f=await setup(t);f.runtime.until='fluxNeutral';await run(f);const dirs=await completed(f),file=path.join(dirs.fluxNeutral,'receipt.json'),value=await json(file);
  value.frames[0].guideSha256='0'.repeat(64);await fs.writeFile(file,JSON.stringify(value));f.runtime.resume=true;delete f.runtime.until;await code(run(f),'CACHE_CORRUPT');
  await assert.rejects(fs.stat(path.join(f.outputDir,'stages','alphaNeutral')),e=>e.code==='ENOENT');
});
test('command timeout also terminates the group and releases the scope',async t=>{
  const f=await setup(t,{hold:true});f.runtime.timeoutMs=250;await code(run(f),'TIMEOUT');
  await assert.rejects(fs.stat(path.join(f.folder,'.queen-head.lock')),e=>e.code==='ENOENT');
});
test('another CLI process owns the same scope until process-group cancellation completes',async t=>{
  const f=await setup(t,{hold:true});f.runtime.timeoutMs=0;
  const manifest=path.join(f.folder,'manifest.json');await fs.writeFile(manifest,JSON.stringify({schema:'queen.head.photo-manifest.v1',runtime:f.runtime,template:f.template}));
  const child=spawn(process.execPath,[path.join(root,'cli.mjs'),'--manifest',manifest,'--photo',f.photo,'--output-dir',f.outputDir],{stdio:'ignore'});
  const closed=new Promise(resolve=>child.once('close',resolve));t.after(()=>{try{child.kill('SIGTERM');}catch{}});
  await waitFor(async()=>{try{const state=(await json(path.join(f.outputDir,'head-job.json'))).state;return state.running?.stage==='preparePhoto';}catch{return false;}});
  await code(run({...f,outputDir:path.join(f.folder,'second')}),'BUSY');child.kill('SIGTERM');assert.equal(await closed,130);
  await assert.rejects(fs.stat(path.join(f.folder,'.queen-head.lock')),e=>e.code==='ENOENT');
});
test('manifest paths resolve from its own directory and CLI --check stays local',async t=>{
  const f=await setup(t),file=path.join(f.folder,'manifest.json');
  const r=structuredClone(f.runtime),template=structuredClone(f.template);
  r.writeRoot='.';for(const k of Object.keys(r.sources))r.sources[k]=path.basename(r.sources[k]);
  for(const k of Object.keys(template))template[k]=path.basename(template[k]);
  await fs.writeFile(file,JSON.stringify({schema:'queen.head.photo-manifest.v1',runtime:r,template}));
  const loaded=await loadLocalManifest(file);assert.equal(loaded.runtime.sources.flux,f.runtime.sources.flux);
  const child=spawn(process.execPath,[path.join(root,'cli.mjs'),'--manifest',file,'--photo',f.photo,'--output-dir',f.outputDir,'--check'],{env:{QUEEN_TEST_SECRET:'NEVER_PERSIST_THIS_TOKEN'}});
  let output='',stderr='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>stderr+=b);const exit=await new Promise(resolve=>child.on('close',resolve));
  assert.equal(exit,0);assert.equal(JSON.parse(output).inferenceRun,false);assert.equal(stderr,'');assert.ok(!output.includes('NEVER_PERSIST'));await assert.rejects(fs.stat(f.outputDir),e=>e.code==='ENOENT');
});
test('all guide modules bind the cache even when generator bytes are unchanged',async t=>{
  const f=await setup(t),dir=await guidePackage(f);f.runtime.until='guides17';const first=await run(f);
  const dirs=await completed(f),record=await json(path.join(dirs.guides17,'orchestration-sources.json'));
  assert.equal(record.files.length,5);assert.equal(record.generatorSha256,(await fileRecord(f.runtime.sources.guides)).sha256);
  const journal=(await json(first.journal)).state;assert.deepEqual(journal.sourceBundles.guides.files,record.files);
  const before=await preflightQueenHead(f);
  for(const name of ['__init__.py','geometry.py','policy.py','projection.py','support.py']) {
    const file=path.join(dir,name),bytes=await fs.readFile(file);await fs.appendFile(file,'# Promoted conservative source support\n');
    const changed=await preflightQueenHead(f);assert.notEqual(changed.fingerprint,before.fingerprint);assert.notEqual(changed.checks.guideBundleSha256,before.checks.guideBundleSha256);
    assert.equal((await fileRecord(f.runtime.sources.guides)).sha256,record.generatorSha256);
    f.runtime.resume=true;await code(run(f),'RESUME_MISMATCH');await fs.writeFile(file,bytes);
  }
  const nested=path.join(dir,'extra');await fs.mkdir(nested);await fs.writeFile(path.join(nested,'footprint.py'),'# one texel bilinear footprint\n');
  assert.equal((await preflightQueenHead(f)).checks.guideModuleFiles,6);await code(run(f),'RESUME_MISMATCH');
  await assert.rejects(fs.stat(path.join(f.outputDir,'stages','fluxManifest17')),e=>e.code==='ENOENT');
});
test('native guide helper automatically requires its own complete sibling package',async t=>{
  const f=await setup(t),helper=path.join(f.folder,'generate_head_guides.py');await fs.writeFile(helper,'# Static Python source fixture; never executed\n');f.runtime.sources.guides=helper;
  await code(preflightQueenHead(f),'GUIDE_MODULES');const dir=await guidePackage(f);delete f.runtime.guideModules;
  const before=await preflightQueenHead(f);assert.equal(before.checks.guideModuleFiles,5);
  await fs.mkdir(path.join(dir,'__pycache__'));await fs.writeFile(path.join(dir,'__pycache__','ignored.pyc'),'Not executable source');assert.equal((await preflightQueenHead(f)).fingerprint,before.fingerprint);
  await fs.unlink(path.join(dir,'support.py'));await code(preflightQueenHead(f),'GUIDE_MODULES');
});
test('guide package changes during a job are detected including added files',async t=>{
  const f=await setup(t),dir=await guidePackage(f),ctx=await prepareContext(f);await verifySources(ctx);
  const file=path.join(dir,'late_module.py');await fs.writeFile(file,'# changed import inventory\n');await code(verifySources(ctx),'CHANGED');await fs.unlink(file);
  await fs.unlink(path.join(dir,'support.py'));await fs.symlink(path.join(dir,'geometry.py'),path.join(dir,'support.py'));await code(preflightQueenHead(f),'SYMLINK');
});
test('runtime environment keeps literals and seals the per-attempt Numba cache',async t=>{
  const f=await setup(t),file=path.join(f.folder,'manifest.json');
  f.runtime.env.CC='./clang';f.runtime.env.CXX='./clang++';f.runtime.env.MACOSX_DEPLOYMENT_TARGET='15.0';
  f.runtime.env.NUMBA_CACHE_DIR='{scratch}/ignored-cache';f.runtime.until='preparePhoto';
  f.runtime.env.MFLUX_MLX_CACHE_LIMIT_GB='0.25';
  await fs.writeFile(file,JSON.stringify({schema:'queen.head.photo-manifest.v1',runtime:f.runtime,template:f.template}));
  const loaded=await loadLocalManifest(file);
  assert.equal(loaded.runtime.env.CC,path.join(f.folder,'clang'));
  assert.equal(loaded.runtime.env.CXX,path.join(f.folder,'clang++'));
  assert.equal(loaded.runtime.env.MACOSX_DEPLOYMENT_TARGET,'15.0');
  assert.equal(loaded.runtime.env.NUMBA_CACHE_DIR,'{scratch}/ignored-cache');
  assert.equal(loaded.runtime.env.MFLUX_MLX_CACHE_LIMIT_GB,'0.25');
  await run({...f,...loaded});
  const dirs=await completed(f),invocation=await json(path.join(dirs.preparePhoto,'fixture-invocation.json'));
  assert.equal(invocation.environment.MACOSX_DEPLOYMENT_TARGET,'15.0');
  assert.equal(invocation.environment.NUMBA_CACHE_DIR,path.join(path.dirname(dirs.preparePhoto),'scratch','numba-cache'));
  assert.equal(invocation.environment.MFLUX_MLX_CACHE_LIMIT_GB,'0.25');
  f.runtime.env.NUMBA_CACHE_DIR='{unknown}/cache';await code(preflightQueenHead(f),'CONFIG');
});
test('MLX cache limits are bounded literals and cannot disable the cap with -1',async t=>{
 const f=await setup(t);
 for(const value of ['-1','Infinity','NaN','8.01','${SECRET}','0.25;true',' 0.25']){
  f.runtime.env.MFLUX_MLX_CACHE_LIMIT_GB=value;await code(preflightQueenHead(f),'ENV');
 }
});

test('native MLX manifest passes complete preflight with explicit bits and package roots',async t=>{
 const f=await rawSetup(t);
 const bound=async file=>({path:file,sha256:hash(await fs.readFile(file)),bytes:(await fs.stat(file)).size});
 const folder=path.dirname(f.runtime.sources.flux);
 for(const [key,name] of [['photographicBackendCore','flux3_backend.py'],['photographicDispatch','photographic_backend.py'],['photographicQuantizationCore','flux3_mlx_backend.py'],['photographicBackend','mlx-backend.json']]){
  const file=path.join(folder,name);await fs.writeFile(file,'synthetic preflight source; never executed');f.runtime.sources[key]=file;
 }
 const pkg=path.join(folder,'native-package');await fs.mkdir(pkg);await fs.writeFile(path.join(pkg,'__init__.py'),'');await fs.writeFile(path.join(pkg,'code.py'),'# Bound package fixture');f.runtime.dependencies.push(pkg);
 f.runtime.env={...f.runtime.env,QUEEN_FLUX3_BACKEND:f.runtime.sources.photographicBackend,QUEEN_FLUX3_WEIGHT_POLICY:'mlx-affine-group64-v1',QUEEN_FLUX3_MLX_BITS:'4'};
 f.runtime.recipe.flux={model:'black-forest-labs/flux-3-image-klein',revision:'55d9cc2b0d33255ccd4fe1c9724bc3754de0ae96',backend:'mflux-flux3-distilled-v1',mfluxCommit:'498387c6b6b4039dcbe354f6f66ca1b9c52f6209',steps:16,guidance:null,size:[768,768],scheduler:'flux3-distilled-flow-map',canvasPolicy:'native-reference',dtype:'bfloat16',device:'mlx-metal',promptUpsampler:false,executionPolicy:'mflux-native-components-v1',attentionPolicy:'mflux-native-sdpa-v1',randomGenerator:'mlx',seed:86,inputMode:'original-photo-only',helperSha256:'{sha.source.flux}',fixedHelperSha256:hash(await fs.readFile(fixture)),backendManifest:await bound(f.runtime.sources.photographicBackend),weightQuantization:{policy:'mlx-affine-group64-v1',bits:4,groupSize:64,components:['vae','transformer','text_encoder'],eligibleModules:'to_quantized',helper:await bound(f.runtime.sources.photographicQuantizationCore)}};
 const result=await preflightQueenHead(f);assert.equal(result.status,'ready');
 f.runtime.env.QUEEN_FLUX3_MLX_BITS='8';await code(preflightQueenHead(f),'CONFIG');
});
