// Synthetic provenance/measurements test the real import and selection paths.
// Every image, receipt, historical key and private copy exists on disk. FLUX
// must never run; the stdlib verifier is executed, not mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {png} from './fixture-stage.mjs';
import {fileRecord,freshJson,readJson,fingerprint} from '../lib/files.mjs';
import {bindNativeAttemptCache,importNativeAttempt,readImportedNativeAttempt,nativeAttemptIdentity} from '../lib/native-attempt-cache.mjs';
import {selectNeutralViews,readSelectedNeutralViews} from '../lib/neutral-views.mjs';
import {prepareContext,loadLocalManifest,verifySources} from '../lib/manifest.mjs';
import {NATIVE_POSE_POLICY,measureNativePose} from '../lib/native-pose.mjs';
import {poseFeedbackRequest} from '../lib/pose-feedback.mjs';
import {neutralCorrectionPrompt} from '../lib/neutral-correction.mjs';
import {chooseNativeBank,coverageRetryPlan} from '../lib/native-bank.mjs';
const exec=promisify(execFile),ids=[5,10,13,1],controls=[[-1,0],[0,-1],[1,0],[0,1]],topology=[[0,1,2],[0,2,3],[0,3,4],[0,4,1]];
const request=id=>({pointId:id,yaw:controls[ids.indexOf(id)][0]*22,pitch:controls[ids.indexOf(id)][1]*14,prompt:'Synthetic pose '+id});
const contour=h=>[[0,0],[25,-h],[75,-h],[100,0],[75,h],[25,h]];
const vision=(eye=14,mouth=1)=>({imageSize:[768,768],regions:{leftEye:contour(eye),rightEye:contour(eye),innerLips:contour(mouth)}});
const angles=(yaw=0,pitch=0,roll=0)=>({yaw,pitch,roll});
const defaultPoses=ids.map(id=>angles(request(id).yaw,request(id).pitch));
const parts=e=>Object.fromEntries(['manifest','receipt','helper','support'].map(k=>[k,e[k]]));
async function setup(t,{initial={},poses=defaultPoses,retries=1,correction=false}={}){
 const working=fileURLToPath(new URL('../.test-work/',import.meta.url));await fs.mkdir(working,{recursive:true});const dir=await fs.mkdtemp(path.join(working,'native-import-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const cache=path.join(dir,'historical'),tools=path.join(dir,'tools'),raw=path.join(dir,'raw'),out=path.join(dir,'vision');for(const p of[cache,tools,raw,out])await fs.mkdir(p);
 const helper=path.join(tools,'producer.py'),expression=path.join(tools,'expression.py'),support=path.join(tools,'generate_flux_views.py');for(const p of[helper,expression,support])await fs.writeFile(p,'# Synthetic source identity fixture; never executed. '+path.basename(p)+'\n');
 const verifier=fileURLToPath(new URL('../python/verify-native-attempt.py',import.meta.url));
 const runtime={sources:{flux:helper,expressionFlux:expression,nativeAttemptVerify:verifier,poseMeasure:'synthetic-pose',eyelidModel:'synthetic-model'},recipe:{flux:{model:'AbstractFramework/flux.2-klein-4b-4bit',revision:'4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd',mlxGen:'0.38.0',steps:4,guidance:1,seed:86,size:[768,768],inputMode:'original-photo-only',helperSha256:(await fileRecord(helper)).sha256,fixedHelperSha256:(await fileRecord(support)).sha256},rawRequests:ids.map(request),nativePosePolicy:NATIVE_POSE_POLICY,neutralViewPolicy:{schema:'queen.head.neutral-view-policy.v1',retries:retries?ids.map(pointId=>({pointId,attempts:Array.from({length:retries},(_,i)=>({...request(pointId),prompt:'Synthetic retry '+pointId+' '+(i+1)}))})):[]},observedBank:{routes:ids.map((pointId,i)=>({pointId,control:controls[i],label:'Synthetic '+pointId})),topology,boundarySpan:210,coverageInterpolation:'signed-distance-native-alpha-v1'},...(correction?{nativeNeutralCorrection:{schema:'queen.native-neutral-correction-policy.v1',prompt:'Synthetic neutral-only correction'}}:{})}};
 const measurements=new Map();let color=50,flux=0,verifications=0;
 async function image(folder,name,size,measurement){const p=path.join(folder,name);await fs.writeFile(p,png(size,color++));const record=await fileRecord(p);if(measurement)measurements.set(record.sha256,measurement);return record;}
 const original=await image(raw,'original.png',1024,{vision:vision(),angles:angles()});const source={role:'original-head-photo',path:original.path,sha256:original.sha256};
 await freshJson(path.join(raw,'manifest.json'),{schema:'queen.head.raw-photo-input.v1',source,frames:ids.map(request)});
 const rows=[];for(const[id,i]of ids.map((id,i)=>[id,i])){const img=await image(raw,'node'+id+'.png',768,{vision:initial[id]??vision(),angles:poses[i]});rows.push({...request(id),rgb:img.path,sha256:img.sha256});await freshJson(path.join(out,id+'.json'),initial[id]??vision());}
 const manifest=await fileRecord(path.join(raw,'manifest.json'));
 const nativeRows=rows.map(r=>({...r,sourceSha256:source.sha256,requestKey:fingerprint({recipe:runtime.recipe.flux,sourceSha256:source.sha256,request:request(r.pointId)}),seconds:10}));
 await freshJson(path.join(raw,'receipt.json'),{schema:'queen.head.raw-photo-generation.v1',status:'complete',finishedUtc:'2026-10-01T00:00:00Z',manifestSha256:manifest.sha256,sourceSha256:source.sha256,recipe:runtime.recipe.flux,rawPhotoOnly:true,posedGuideUsed:false,targetPackUsed:false,frames:nativeRows});
 const parent={manifest,receipt:await fileRecord(path.join(raw,'receipt.json')),helper:await fileRecord(helper),support:await fileRecord(support)},entries=[];
 async function addRaw(req,{v=vision(),a=angles(req.yaw,req.pitch),requestKey}={}){
  const folder=path.join(cache,'raw-'+entries.length);await fs.mkdir(folder);const img=await image(folder,'native.png',768,{vision:v,angles:a});
  const m=path.join(folder,'manifest.json');await freshJson(m,{schema:'queen.head.raw-photo-input.v1',source,frames:[req]});const manifest=await fileRecord(m),frame={...req,sourceSha256:source.sha256,rgb:img.path,sha256:img.sha256,requestKey:requestKey??fingerprint({recipe:runtime.recipe.flux,sourceSha256:source.sha256,request:req}),seconds:10};
  const r=path.join(folder,'receipt.json');await freshJson(r,{schema:'queen.head.raw-photo-generation.v1',status:'complete',finishedUtc:'2026-10-01T00:00:00Z',manifestSha256:manifest.sha256,sourceSha256:source.sha256,recipe:runtime.recipe.flux,rawPhotoOnly:true,posedGuideUsed:false,targetPackUsed:false,frames:[frame]});
  const entry={kind:'raw',pointId:req.pointId,manifest,receipt:await fileRecord(r),helper:parent.helper,support:parent.support};entries.push(entry);return{entry,frame,request:req};
 }
 async function addCorrection(id,{v=vision(),a=poses[ids.indexOf(id)],historicalId='separate-diagnostic-output-id',parentEvidence=parent,parentFrame=rows.find(r=>r.pointId===id)}={}){
  const folder=path.join(cache,'correction-'+entries.length);await fs.mkdir(folder);const img=await image(folder,'native.png',768,{vision:v,angles:a});
  const req={id:historicalId,input:{role:'native-head-observation',path:parentFrame.rgb,sha256:parentFrame.sha256,receipt:parentEvidence.receipt.path,receiptSha256:parentEvidence.receipt.sha256},expression:{blink:0,jawOpen:0},prompt:neutralCorrectionPrompt(runtime.recipe.nativeNeutralCorrection)};
  const rootPhoto={path:source.path,sha256:source.sha256},recipe={...runtime.recipe.flux,inputMode:'source-native-expression-edit',helperSha256:(await fileRecord(expression)).sha256};
  const m=path.join(folder,'manifest.json');await freshJson(m,{schema:'queen.face.expression-input.v1',rootPhoto,frames:[req]});const manifest=await fileRecord(m);
  const frame={...req,rgb:img.path,sha256:img.sha256,requestKey:fingerprint({recipe,rootPhoto,request:req}),seconds:10};
  const r=path.join(folder,'receipt.json');await freshJson(r,{schema:'queen.face.expression-generation.v1',status:'complete',finishedUtc:'2026-10-01T00:00:00Z',manifestSha256:manifest.sha256,rootPhoto,recipe,posedGuideUsed:false,targetPackUsed:false,frames:[frame]});
  const entry={kind:'neutral-correction',pointId:id,manifest,receipt:await fileRecord(r),helper:await fileRecord(expression),support:parent.support,parent:parentEvidence};entries.push(entry);return{entry,frame,request:req};
 }
 const ctx={runtime,stagePaths:{rawManifest:raw,fluxRaw:raw,visionRaw:out},run:async(command)=>{
  if(command.executable==='pythonFlux'){flux++;throw Error('FLUX forbidden in cache-only tests');}
  if(command.executable==='python'){verifications++;await exec('/usr/bin/python3',command.args,{env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});return;}
  if(command.executable==='vision'){const rgb=await fileRecord(command.args[0]);assert(measurements.has(rgb.sha256));await freshJson(command.args[1],measurements.get(rgb.sha256).vision);return;}
  assert.equal(command.executable,'pythonEyelids');const input=(await readJson(command.args[2])).value.images[0];assert(measurements.has(input.rgb.sha256));
  await freshJson(command.args[6],{schema:'queen.native-pose.measurements.v1',modelSha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',mediapipeVersion:'0.10.21',sourceRgbEdited:false,rows:[{id:input.id,imageSha256:input.rgb.sha256,faces:1,angles:measurements.get(input.rgb.sha256).angles}]});
 }};
 async function bind(){const index=path.join(dir,'index-'+Math.random().toString(16).slice(2)+'.json');await freshJson(index,{schema:'queen.native-attempt-cache.v1',entries});runtime.nativeAttemptCache={index,mode:'only'};const inputs=[];ctx.nativeAttemptCache=await bindNativeAttemptCache(runtime,inputs);return inputs;}
 const select=()=>selectNeutralViews(ctx,out,rows,async file=>{assert.deepEqual((await readJson(file)).value.imageSize,[768,768]);});
 const proof=async()=>{for(const name of['neutral-selection.json','neutral-selection.failed.json'])try{return(await readJson(path.join(out,name))).value;}catch(error){if(error.code!=='ENOENT')throw error;}return null;};
 const freshOut=async()=>{const p=await fs.mkdtemp(path.join(dir,'attempt-'));return p;};
 return{ctx,dir,cache,out,rows,source,entries,parent,addRaw,addCorrection,bind,select,proof,freshOut,measurements,flux:()=>flux,verifications:()=>verifications};
}

test('exact raw hit is remeasured, selected and reread; originals remain unchanged and are no longer required by import',async t=>{
 const f=await setup(t,{initial:{1:vision(1)}}),req=poseFeedbackRequest(request(1),measureNativePose({faces:1,angles:angles(0,14)},{faces:1,angles:angles()},request(1)),null,1,NATIVE_POSE_POLICY).request;const c=await f.addRaw(req);const nativeBefore=await fs.readFile(c.entry.receipt.path);await f.bind();await f.select();
 assert.equal(f.flux(),0);assert.equal(f.verifications(),1);let selected=await readSelectedNeutralViews(f.ctx,f.rows);assert.equal(selected.find(r=>r.pointId===1).sha256,c.frame.sha256);
 assert.deepEqual(await fs.readFile(c.entry.receipt.path),nativeBefore);const proof=await f.proof();assert.deepEqual(proof.attempts.filter(a=>a.pointId===1).map(a=>[a.attempt,a.quality.accepted]),[[0,false],[1,true]]);
 await fs.rm(f.cache,{recursive:true});selected=await readSelectedNeutralViews(f.ctx,f.rows);assert.equal(selected.length,4);
 const local=selected.find(r=>r.pointId===1).nativeGeneration.receipt;await fs.appendFile(local.path,' ');await assert.rejects(readSelectedNeutralViews(f.ctx,f.rows),e=>e.code==='HASH_MISMATCH');
});
test('rejected imported hits consume the same finite logical slots, with no FLUX and no doubled attempt numbers',async t=>{
 const f=await setup(t,{initial:{1:vision(1)},retries:3});let feedback=null;for(let i=1;i<=3;i++){const next=poseFeedbackRequest(request(1),measureNativePose({faces:1,angles:angles(0,14)},{faces:1,angles:angles()},request(1)),feedback,i,NATIVE_POSE_POLICY);await f.addRaw(next.request,{v:vision(1)});feedback=next.feedback;}await f.bind();
 await assert.rejects(f.select(),e=>e.code==='NATIVE_NEUTRAL_QUALITY');assert.equal(f.verifications(),3);assert.equal(f.flux(),0);assert.deepEqual((await f.proof()).attempts.filter(a=>a.pointId===1).map(a=>a.attempt),[0,1,2,3]);
 await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),{code:'ENOENT'});
});
test('an exact initial rejection followed by an unseen retry stops cache-only before any inference',async t=>{
 const f=await setup(t,{initial:{1:vision(1)},retries:2});await f.addRaw(poseFeedbackRequest(request(1),measureNativePose({faces:1,angles:angles(0,14)},{faces:1,angles:angles()},request(1)),null,1,NATIVE_POSE_POLICY).request,{v:vision(1)});await f.bind();
 await assert.rejects(f.select(),e=>e.code==='NATIVE_ATTEMPT_CACHE_MISS');assert.equal(f.verifications(),1);assert.equal(f.flux(),0);await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),{code:'ENOENT'});
});
test('neutral correction output ID is I/O only; accepted imported correction retains exact historical ID and raw lineage',async t=>{
 const f=await setup(t,{initial:{1:vision(1)},retries:0,correction:true}),c=await f.addCorrection(1);await f.bind();await f.select();const selected=await readSelectedNeutralViews(f.ctx,f.rows),row=selected.find(r=>r.pointId===1);
 assert.equal(row.nativeCorrection.generationId,'separate-diagnostic-output-id');assert.equal(row.sha256,c.frame.sha256);assert.equal(row.nativeCorrection.parent.sha256,f.rows.at(-1).sha256);assert.equal(f.flux(),0);
 assert.equal((await f.proof()).attempts.at(-1).pose.correctionStable,true);
});
test('a cached neutral correction with pose drift is rejected by current measurements despite good absolute pose and mouth',async t=>{
 const f=await setup(t,{initial:{1:vision(1)},retries:0,correction:true});await f.addCorrection(1,{a:angles(0,18)});await f.bind();await assert.rejects(f.select(),e=>e.code==='NATIVE_POSE_QUALITY'&&e.message.includes('neutral-correction-pose-drift'));
 const last=(await f.proof()).attempts.at(-1);assert.equal(last.quality.accepted,true);assert.equal(last.pose.quality.accepted,true);assert.equal(last.pose.correctionStable,false);assert.equal(f.flux(),0);
});
test('coverage is recomputed and consumes an existing retry slot; a cached covering hit is independently reread',async t=>{
 const poses=[angles(-17.375,-6.327),angles(1.826,-14.033),angles(28.771,-6.047),angles(-.352,19.337)],f=await setup(t,{poses});
 const candidates=f.rows.map((r,i)=>({pointId:r.pointId,attempt:0,request:request(r.pointId),quality:{accepted:true},rgb:{sha256:r.sha256},pose:{quality:measureNativePose({faces:1,angles:poses[i]},{faces:1,angles:angles()},r)}}));
 const bank=chooseNativeBank(candidates,f.ctx.runtime.recipe),plan=coverageRetryPlan(bank,f.ctx.runtime.recipe,()=>1),q=candidates.find(c=>c.pointId===plan.pointId).pose.quality;
 assert.equal(bank.coverage.accepted,false);const feedback=poseFeedbackRequest(request(plan.pointId),q,null,1,NATIVE_POSE_POLICY,plan.scale);
 await f.addRaw(feedback.request,{a:angles(-24,-1)});await f.bind();await f.select();await readSelectedNeutralViews(f.ctx,f.rows);const proof=await f.proof();assert.equal(proof.coverage.accepted,true);assert.equal(proof.attempts.at(-1).coverageRetry.pointId,5);assert.equal(f.verifications(),1);assert.equal(f.flux(),0);
 proof.attempts.at(-1).coverageRetry.scale+=.1;await fs.writeFile(path.join(f.out,'neutral-selection.json'),JSON.stringify(proof));await assert.rejects(readSelectedNeutralViews(f.ctx,f.rows),e=>e.code==='CONTRACT');
});
test('coverage insufficiency is not hidden by accepted cached candidates or extra inventory entries',async t=>{
 const poses=[angles(-17.375,-6.327),angles(1.826,-14.033),angles(28.771,-6.047),angles(-.352,19.337)],f=await setup(t,{poses,retries:0});await f.addRaw({...request(5),prompt:'Unused candidate outside declared logical budget'},{a:angles(-24,-1)});await f.bind();
 await assert.rejects(f.select(),e=>e.code==='NATIVE_POSE_QUALITY'&&e.message.includes('common playback'));assert.equal(f.verifications(),0);assert.equal(f.flux(),0);assert.equal((await f.proof()).coverage.accepted,false);
});
test('lookup excludes neutral ID and paths only; prompt, source, parent, seed, canvas, weights and code remain strict',async t=>{
 const f=await setup(t,{correction:true}),c=await f.addCorrection(1),r=(await readJson(c.entry.receipt.path)).value;
 const query={kind:'neutral-correction',pointId:1,recipe:r.recipe,sourceSha256:f.source.sha256,request:c.request},base=nativeAttemptIdentity(query);
 assert.equal(nativeAttemptIdentity({...query,request:{...c.request,id:'different-output-name',input:{...c.request.input,path:'/other.png',receipt:'/other.json'}}}),base);
 for(const mutate of[q=>q.request.prompt+=' changed',q=>q.sourceSha256='0'.repeat(64),q=>q.request.input.sha256='0'.repeat(64),q=>q.request.input.receiptSha256='0'.repeat(64),q=>q.recipe.seed++,q=>q.recipe.size=[1024,1024],q=>q.recipe.revision='other',q=>q.recipe.helperSha256='0'.repeat(64),q=>q.recipe.fixedHelperSha256='0'.repeat(64)]){const changed=structuredClone(query);mutate(changed);assert.notEqual(nativeAttemptIdentity(changed),base);}
});
test('changed historical receipt, helper, parent lineage or duplicate identity is rejected at binding',async t=>{
 for(const mode of['receipt-bytes','code','parent','duplicate'])await t.test(mode,async t=>{
  const f=await setup(t,{correction:true}),c=await f.addCorrection(1);
  if(mode==='receipt-bytes')await fs.appendFile(c.entry.receipt.path,' ');
  if(mode==='code')f.ctx.runtime.recipe.flux.fixedHelperSha256='0'.repeat(64);
  if(mode==='parent'){const m=(await readJson(c.entry.manifest.path)).value;m.frames[0].input.receiptSha256='0'.repeat(64);await fs.writeFile(c.entry.manifest.path,JSON.stringify(m));c.entry.manifest=await fileRecord(c.entry.manifest.path);const r=(await readJson(c.entry.receipt.path)).value;r.manifestSha256=c.entry.manifest.sha256;await fs.writeFile(c.entry.receipt.path,JSON.stringify(r));c.entry.receipt=await fileRecord(c.entry.receipt.path);}
  if(mode==='duplicate')f.entries.push(structuredClone(c.entry));await assert.rejects(f.bind());assert.equal(f.flux(),0);
 });
});
test('forged request key is rejected by executed verifier even when receipt and index hashes were rebuilt',async t=>{
 const f=await setup(t),req=request(1);await f.addRaw(req,{requestKey:'0'.repeat(64)});await f.bind();const out=await f.freshOut();await assert.rejects(importNativeAttempt(f.ctx,out,'raw',f.source,req,1),e=>e.stderr?.includes('historical native request key differs'));await assert.rejects(fs.stat(path.join(out,'native-import/import.json')),{code:'ENOENT'});assert.equal(f.flux(),0);
});
test('abort before import or during verification publishes no receipt; a fresh retry succeeds from immutable originals',async t=>{
 for(const when of['before','verification'])await t.test(when,async t=>{
  const f=await setup(t),req=request(1);await f.addRaw(req);await f.bind();const out=await f.freshOut(),abort=new AbortController();f.ctx.signal=abort.signal;
  if(when==='before')abort.abort();else{const run=f.ctx.run;f.ctx.run=async(...args)=>{await run(...args);abort.abort();};}
  await assert.rejects(importNativeAttempt(f.ctx,out,'raw',f.source,req,1),e=>e.code==='CANCELLED');await assert.rejects(fs.stat(path.join(out,'native-import/import.json')),{code:'ENOENT'});
  delete f.ctx.signal;const next=await f.freshOut(),native=await importNativeAttempt(f.ctx,next,'raw',f.source,req,1);assert(native.import);assert.equal(f.flux(),0);
 });
});
test('real copy fault leaves no adopted import; concurrent private stages remain independent and same destination cannot overwrite',async t=>{
 const f=await setup(t),req=request(1);await f.addRaw(req);await f.bind();const out=await f.freshOut(),copy=fs.copyFile;let calls=0;
 fs.copyFile=async(...args)=>{if(++calls===3)throw Object.assign(Error('Synthetic EIO at third actual copy'),{code:'EIO'});return copy(...args);};
 try{await assert.rejects(importNativeAttempt(f.ctx,out,'raw',f.source,req,1),{code:'EIO'});}finally{fs.copyFile=copy;}
 await assert.rejects(fs.stat(path.join(out,'native-import/import.json')),{code:'ENOENT'});const dirs=await Promise.all([f.freshOut(),f.freshOut()]);const results=await Promise.all(dirs.map(p=>importNativeAttempt(f.ctx,p,'raw',f.source,req,1)));
 assert.equal(results[0].sha256,results[1].sha256);assert.notEqual(results[0].rgb,results[1].rgb);await assert.rejects(importNativeAttempt(f.ctx,dirs[0],'raw',f.source,req,1),{code:'EEXIST'});await readImportedNativeAttempt(f.ctx,dirs[0],results[0].import,'raw',f.source,req,1);
});

test('manifest loading and prepareContext bind the explicit index and verifier into journal identity without executing a child',async t=>{
 const f=await setup(t),c=await f.addRaw(request(1));await f.bind();const runtime=f.ctx.runtime;
 runtime.writeRoot=f.dir;runtime.dependencies=[];runtime.executables=Object.fromEntries(['node','python','vision','cwebp','pythonMatting','pythonScientific','pythonEyelids','pythonFlux'].map(k=>[k,process.execPath]));
 runtime.sources.fluxSupport=f.parent.support.path;for(const k of['bank','observedPrepare','fit','media','compile','poseMeasure','eyelidModel'])runtime.sources[k]=runtime.sources.flux;
 runtime.rawCache=Object.fromEntries(Object.entries(f.parent).map(([k,v])=>[k,v.path]));
 const weights=path.join(f.dir,'fake-weights.bin');await fs.writeFile(weights,'Synthetic test only; never loaded');runtime.weights=[await fileRecord(weights)];runtime.env={HF_HUB_CACHE:f.dir};
 const profile=path.join(f.dir,'profile.txt');await fs.writeFile(profile,'Synthetic sandbox metadata only; no child is executed');runtime.sandbox={executable:process.execPath,args:['{sandboxProfile}','{writeRoot}'],profile,profileSha256:(await fileRecord(profile)).sha256,networkDenied:true,writesConfined:true,packReadsDenied:true};
 const template=Object.fromEntries(['resources','landmarks','validationWeights'].map(k=>[k,path.join(f.dir,k+'.json')]));for(const[k,p]of Object.entries(template))await freshJson(p,k==='resources'?{blobs:[]}:{});
 delete runtime.sources.nativeAttemptVerify;const manifest=path.join(f.dir,'runtime.json');await freshJson(manifest,{schema:'queen.head.photo-manifest.v1',runtime:{...runtime,nativeAttemptCache:{...runtime.nativeAttemptCache,index:path.basename(runtime.nativeAttemptCache.index)}},template});
 const loaded=await loadLocalManifest(manifest);assert.equal(loaded.runtime.nativeAttemptCache.index,runtime.nativeAttemptCache.index);
 const outputDir=path.join(f.dir,'fresh-preflight'),options={...loaded,photo:f.source.path,outputDir};const ctx=await prepareContext(options);assert.equal(ctx.nativeAttemptCache.rows.length,1);assert(ctx.inputs.some(i=>i.role==='source.nativeAttemptVerify'));assert(ctx.inputs.some(i=>i.role.startsWith('nativeAttemptCache.')&&i.sha256===c.entry.receipt.sha256));assert.equal(f.verifications(),0);await assert.rejects(fs.stat(outputDir),{code:'ENOENT'});
 const missing=structuredClone(options);delete missing.runtime.rawCache;await assert.rejects(prepareContext(missing),e=>e.code==='CONFIG'&&e.message.includes('initial raw cache'));
 await fs.appendFile(c.entry.receipt.path,' ');await assert.rejects(verifySources(ctx),e=>e.code==='HASH_MISMATCH');
});

test('a correction of an imported retry authenticates both historical requests and rereads the two-hop selected lineage',async t=>{
 const poses=defaultPoses.map(a=>({...a}));poses[3]=angles(0,1);const f=await setup(t,{poses,correction:true});
 const quality=measureNativePose({faces:1,angles:poses[3]},{faces:1,angles:angles()},request(1));
 const plan=poseFeedbackRequest(request(1),quality,null,1,NATIVE_POSE_POLICY),raw=await f.addRaw(plan.request,{a:angles(0,14),v:vision(1)});
 const correction=await f.addCorrection(1,{a:angles(0,14),parentEvidence:parts(raw.entry),parentFrame:raw.frame});await f.bind();await f.select();
 const row=(await readSelectedNeutralViews(f.ctx,f.rows)).find(r=>r.pointId===1);assert.equal(row.sha256,correction.frame.sha256);assert.equal(row.nativeCorrection.parent.sha256,raw.frame.sha256);assert(row.nativeGeneration.import);assert(row.nativeCorrection.import);assert.equal(f.verifications(),2);assert.equal(f.flux(),0);
 const attempts=(await f.proof()).attempts.filter(a=>a.pointId===1);assert.deepEqual(attempts.map(a=>[a.attempt,a.kind??'raw']),[[0,'raw'],[1,'raw'],[1,'native-neutral-correction']]);
});
test('changed current prompt, parent, source, seed or canvas is an actual cache miss, without creating import files',async t=>{
 const f=await setup(t,{correction:true}),c=await f.addCorrection(1);await f.bind();
 for(const mutate of[q=>q.request.prompt+=' changed',q=>q.request.input.sha256='0'.repeat(64),q=>q.source.sha256='0'.repeat(64),q=>q.runtime.recipe.flux.seed++,q=>q.runtime.recipe.flux.size=[1024,1024]]){
  const q={request:structuredClone(c.request),source:{...f.source},runtime:structuredClone(f.ctx.runtime)};mutate(q);const out=await f.freshOut();
  await assert.rejects(importNativeAttempt({...f.ctx,runtime:q.runtime},out,'neutral-correction',q.source,q.request,1),e=>e.code==='NATIVE_ATTEMPT_CACHE_MISS');assert.deepEqual(await fs.readdir(out),[]);
 }assert.equal(f.verifications(),0);assert.equal(f.flux(),0);
});

test('a changed instruction cannot relabel old cached pixels as a new corrective photograph',async t=>{
 const f=await setup(t,{initial:{1:vision(1)}});
 const old=await f.addRaw(f.ctx.runtime.recipe.neutralViewPolicy.retries.at(-1).attempts[0]);
 const original=await fs.readFile(old.entry.receipt.path);await f.bind();
 await assert.rejects(f.select(),e=>e.code==='NATIVE_ATTEMPT_CACHE_MISS');
 assert.equal(f.flux(),0);assert.deepEqual(await fs.readFile(old.entry.receipt.path),original);
});
