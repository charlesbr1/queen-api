import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {encodeContainer} from '../lib/nodal2d/container-writer.mjs';
import {loadNativePoseCapture,loadNativeBuildPoseCapture,loadHistoricalNativePoseCapture,loadNativeBuildWithHistoricalReader,serveNativePoseCapture,validateNativePosePlan,nativePoseJavascript,applyNativePoseJob,nativePoseRuntimeInput,validateNativePoseDiagnostics} from '../lib/portrait-review/native-pose-capture.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
// Authenticated synthetic header fixture: these loader tests bind the native
// head contract, not photographic content or successful browser rendering.
const v7Header=headVersion=>encodeContainer([{kind:0,codec:1,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify({schema:'queen.portrait.runtime',version:7,headVersion,body:{schema:'queen.body.foundation'}}))}]);
async function fixture(t){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-native-poses-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const bytes=async(name,data)=>{const p=path.join(root,name),b=Buffer.from(data);await fs.writeFile(p,b);return{path:p,sha256:hash(b),bytes:b.length};},json=(n,x)=>bytes(n,JSON.stringify(x));
 const archive=await bytes('candidate.queen','synthetic archive'),client=await bytes('reader.js','export const value = 1;');
 const run=await json('run.json',{schema:'queen.autonomy-review-run.v1',finished:true,tasks:[{reader:'candidate',sha256:archive.sha256,clientSha256:client.sha256}],candidateBinding:{client},evaluatedResult:{archive}});
 await fs.mkdir(path.join(root,'packages/queen-client/src/head/stable-appearance'),{recursive:true});const entry=await bytes('packages/queen-client/src/index.ts','entry'),identity=await bytes('packages/queen-client/src/head/stable-appearance/observed-head-build-identity.mjs','identity'),sourceBinding=await json('source-binding.json',{kind:'queen.frozen-public-reader.v1',reader:client,modules:[entry,identity]});
 const plan=await json('plan.json',{schema:'queen.public-native-pose-plan.v1',jobs:[{id:'reported-pose',controls:{yaw:.55,speechOpening:.25,speechTongueTip:.65}}]});
 return{root,bytes,json,archive,client,run,plan,sourceBinding,read:binding=>loadNativePoseCapture(root,run.path,plan.path,binding?.path)};
}
test('public native capture binds the completed archive and reader and keeps anatomy acceptance open',async t=>{
 const f=await fixture(t),r=await f.read();assert.deepEqual(r.archive,f.archive);assert.deepEqual(r.client,f.client);assert.equal(r.jobs[0].controls.speechTongueTip,.65);assert.equal(r.visualAccepted,false);assert.equal(r.productionAccepted,false);assert.deepEqual(r.crops.find(x=>x.id==='wide').rect,[220,430,330,260]);
 await fs.appendFile(f.client.path,'changed');await assert.rejects(f.read(),/hash or length differs/);
});
test('historical reference benchmarks resolve only the exact completed catalogue archive',async t=>{
 const f=await fixture(t);await fs.mkdir(path.join(f.root,'content/queen/portraits'),{recursive:true});
 const row={subject:'historical',file:path.relative(f.root,f.archive.path),sha256:f.archive.sha256,bytes:f.archive.bytes};
 await f.json('content/queen/portraits/catalogue.json',{portraits:[row]});
 await f.json('run.json',{schema:'queen.autonomy-review-run.v1',finished:true,tasks:[{reader:'reference',kind:'reference-only',key:'reference-historical',subject:'historical',sha256:f.archive.sha256,clientSha256:f.client.sha256}],client:f.client});
 assert.deepEqual((await f.read()).archive,f.archive);
 await f.json('content/queen/portraits/catalogue.json',{portraits:[{...row,sha256:'a'.repeat(64)}]});
 await assert.rejects(f.read(),/no longer matches/);
 await f.json('content/queen/portraits/catalogue.json',{portraits:[{...row,file:'../outside.queen'}]});
 await assert.rejects(f.read(),/escaped project/);
});
test('undeclared controls, out-of-range inputs and duplicate captures cannot enter the plan',()=>{
 for(const jobs of[[{id:'x',controls:{unknown:1}}],[{id:'x',controls:{yaw:1.01}}],[{id:'x',controls:{speechOpening:NaN}}],[{id:'x',controls:{yaw:0}},{id:'x',controls:{yaw:0}}]])assert.throws(()=>validateNativePosePlan({schema:'queen.public-native-pose-plan.v1',jobs}));
});
test('a diagnostic reader must equal exactly its declared source edits',async t=>{
 const f=await fixture(t),reader=await f.bytes('ablation.js','export const value = 0;');
 const binding=await f.json('ablation.json',{schema:'queen.public-reader-ablation.v1',diagnosticOnly:true,source:f.client,reader,edits:[{from:'value = 1',to:'value = 0',reason:'isolated diagnostic'}]});
 assert.equal((await f.read(binding)).candidateBinding.diagnosticOnly,true);
 const other=await f.bytes('other.js','export const value = 0; // undeclared');
 const forged=await f.json('forged.json',{schema:'queen.public-reader-ablation.v1',diagnosticOnly:true,source:f.client,reader:other,edits:[{from:'value = 1',to:'value = 0',reason:'isolated diagnostic'}]});await assert.rejects(f.read(forged),/outside declared/);
});
test('browser capture entry bundles workspace imports instead of shipping bare specifiers',async t=>{
 const f=await fixture(t),root=path.resolve(import.meta.dirname,'../../..');
 const client=await f.bytes('workspace-reader.js',`import {QUEENS_HEAD_MOTION_CHANNEL_COUNT} from '@cercle/queen-commons/internal/buddy/motion/queens-motion-layout';export class QueensStablePortrait {static load(){return QUEENS_HEAD_MOTION_CHANNEL_COUNT;}}`);
 const {build}=createRequire(path.join(root,'package.json'))('esbuild');
 const r=await build({stdin:{contents:nativePoseJavascript,sourcefile:'native-pose-entry.mjs',resolveDir:root},bundle:true,format:'esm',platform:'browser',alias:{'queen-native-client':client.path},nodePaths:[path.join(root,'node_modules')],write:false,metafile:true});
 assert.deepEqual(Object.values(r.metafile.outputs)[0].imports,[]);assert.doesNotThrow(()=>new Function(new TextDecoder().decode(r.outputFiles[0].contents)));
});

test('a native build capture keeps build provenance distinct and rejects incomplete or changed archives',async t=>{
 const f=await fixture(t),build=await f.json('build.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v6',output:f.archive});
 await assert.rejects(loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path),/explicit bundle\/module binding/);
 const r=await loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path);assert.equal(r.sourceReview,null);assert.deepEqual(r.sourceBuild,build);assert.equal(r.visualAccepted,false);
 const incomplete=await f.json('incomplete.json',{schema:'queen.current-portrait-build.v1',status:'running',format:'queen.portrait.runtime.v6',output:f.archive});
 await assert.rejects(loadNativeBuildPoseCapture(f.root,incomplete.path,f.client.path,f.plan.path,f.sourceBinding.path),/Completed native/);
 await fs.appendFile(f.archive.path,'changed');await assert.rejects(loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path),/hash or length differs/);
});

test('native oral v5 builds without observed-head extras remain capturable with exact source proof',async t=>{
 const f=await fixture(t),build=await f.json('v5.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v5',output:f.archive});
 const r=await loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path);
 assert.deepEqual(r.archive,f.archive);assert.deepEqual(r.sourceBuild,build);assert.equal(r.currentSource,true);assert.equal(r.visualAccepted,false);
 const unsupported=await f.json('unsupported.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v4',output:f.archive});
 await assert.rejects(loadNativeBuildPoseCapture(f.root,unsupported.path,f.client.path,f.plan.path,f.sourceBinding.path),/Completed native/);
 await fs.appendFile(f.archive.path,'changed');await assert.rejects(loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path),/hash or length differs/);
});

test('current native builds retain source graph proof through an exact diagnostic ablation',async t=>{
 const f=await fixture(t),build=await f.json('build.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v6',output:f.archive}),reader=await f.bytes('diagnostic.js','export const value = 0;');
 const binding=await f.json('diagnostic.json',{schema:'queen.public-reader-ablation.v1',diagnosticOnly:true,source:f.client,reader,edits:[{from:'value = 1',to:'value = 0',reason:'declared diagnostic'}]});
 const r=await loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path,binding.path);assert.equal(r.client.sha256,reader.sha256);assert.equal(r.baselineClient.sha256,f.client.sha256);assert.deepEqual(r.sourceClientBinding,f.sourceBinding);assert.equal(r.currentSource,true);
 await fs.appendFile(reader.path,'undeclared');await assert.rejects(loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path,binding.path),/hash or length differs/);
});

test('body runtime v7 captures accept native v5/v6 heads and reject older heads or mismatched envelopes',async t=>{
 const f=await fixture(t);
 for(const headVersion of[5,6]){
  const archive=await f.bytes('body-'+headVersion+'.queen',v7Header(headVersion));
  const build=await f.json('body-'+headVersion+'.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v7',output:archive});
  const r=await loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path);
  assert.deepEqual(r.archive,archive);assert.equal(r.currentSource,true);assert.equal(r.visualAccepted,false);
 }
 for(const headVersion of[3,4,7]){
  const archive=await f.bytes('old-head-'+headVersion+'.queen',v7Header(headVersion));
  const build=await f.json('old-head-'+headVersion+'.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v7',output:archive});
  await assert.rejects(loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path),/native v5\/v6 head/);
 }
 const archive=await f.bytes('wrong-envelope.queen',encodeContainer([{kind:0,codec:1,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify({schema:'queen.portrait.runtime',version:6,headVersion:6,body:{schema:'queen.body.foundation'}}))}]));
 const build=await f.json('wrong-envelope.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v7',output:archive});
 await assert.rejects(loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path),/native v5\/v6 head/);
});

function semanticJob(){const headMotion=Array(19).fill(0);headMotion[3]=16;return{id:'semantic-bilabial-left',api:'semantic',headMotion,speechPose:{width:0,cornerY:0,opening:.5,stretchY:0,rest:false,activity:'speaking',source:'static',closure:1,labiodental:0,tongueTip:0,jawOpening:.2,labialRounding:0},expectedNormalizedHead:{yaw:-1,pitch:0},expectedArticulation:{speechOpening:-.16,speechWidth:0}};}
test('semantic capture calls the two public setters with exact full arguments, never raw controls',()=>{
 const plan={schema:'queen.public-native-pose-plan.v1',jobs:[semanticJob()]},[job]=validateNativePosePlan(plan),calls=[];
 applyNativePoseJob({setControls(){throw Error('Raw controls would invalidate the semantic test');},setHeadMotionState(v){assert(v instanceof Float64Array);calls.push(['head',[...v]]);},setSpeechPose(v){calls.push(['speech',v]);}},job);
 assert.deepEqual(calls,[['head',job.headMotion],['speech',job.speechPose]]);assert.deepEqual(nativePoseRuntimeInput(job),{api:['setHeadMotionState','setSpeechPose'],headMotion:job.headMotion,speechPose:job.speechPose});assert.equal(job.controls,undefined);
 const good={speechArticulation:{speechOpening:-.16,speechWidth:0},motion:{controls:{yaw:-1,pitch:0}}};assert.doesNotThrow(()=>validateNativePoseDiagnostics(job,good));
 assert.throws(()=>validateNativePoseDiagnostics(job,{...good,speechArticulation:null}),/Semantic public API/);
 assert.throws(()=>validateNativePoseDiagnostics(job,{...good,motion:{controls:{yaw:-1/16,pitch:0}}}),/units or angle/);
 assert.throws(()=>validateNativePoseDiagnostics(job,{...good,speechArticulation:{speechOpening:.5,speechWidth:0}}),/articulation differs/);
});
test('partial, mixed or coerced semantic inputs cannot masquerade as a complete public pose',()=>{
 for(const mutate of[j=>j.controls={speechContact:1},j=>j.headMotion.pop(),j=>j.headMotion[3]=NaN,j=>delete j.speechPose.rest,j=>j.speechPose.closure='1',j=>j.speechPose.labiodental=2,j=>j.speechPose.unknown=0,j=>delete j.expectedNormalizedHead,j=>delete j.expectedArticulation]){const job=semanticJob();mutate(job);assert.throws(()=>validateNativePosePlan({schema:'queen.public-native-pose-plan.v1',jobs:[job]}));}
 const raw={id:'legacy',controls:{yaw:.55,speechOpening:.25}},[legacy]=validateNativePosePlan({schema:'queen.public-native-pose-plan.v1',jobs:[raw]});assert.equal(legacy.api,undefined);assert.equal(legacy.speechPose,undefined);const calls=[];applyNativePoseJob({setControls:c=>calls.push(c),setHeadMotionState(){throw Error('Semantic API must not replace a legacy job');}},legacy);assert.deepEqual(calls,[legacy.controls]);
});
test('actual public adapter units distinguish semantic sealing from explicit raw opening',async()=>{
 const root=path.resolve(import.meta.dirname,'../../..'),{build}=createRequire(path.join(root,'package.json'))('esbuild');
 const r=await build({entryPoints:[path.join(root,'packages/queen-client/src/head/stable-appearance/speech-controls.ts')],bundle:true,format:'esm',platform:'node',nodePaths:[path.join(root,'node_modules')],write:false});
 const mod=await import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].contents).toString('base64')),job=semanticJob();
 const seal=mod.composeStablePortraitControls(job.headMotion,job.speechPose,{yaw:16,pitch:9},true);assert.equal(seal.yaw,-1);assert.equal(seal.pitch,0);assert.equal(seal.speechOpening,-.16);assert.equal(seal.speechJaw,.2);
 const f=mod.composeStablePortraitControls(job.headMotion,{...job.speechPose,opening:.2,closure:0,labiodental:1},{yaw:16,pitch:9},true);assert.equal(f.speechOpening,.2);assert.equal(f.speechLabiodental,1);assert.notEqual(f.speechOpening,seal.speechOpening);
});

async function historicalFixture(t){
 const f=await fixture(t),build=await f.json('build.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v6',output:f.archive});
 const jobs=validateNativePosePlan(JSON.parse(await fs.readFile(f.plan.path,'utf8')));
 // Deliberately synthetic PNG headers: loader verifies retained bytes and
 // dimensions; it does not claim independently decoded RGBA or visual proof.
 const png=async(name,w,h)=>{const bytes=Buffer.alloc(120);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);bytes.writeUInt32BE(w,16);bytes.writeUInt32BE(h,20);return f.bytes(name,bytes);};
 const crop={id:'oral',rect:[275,480,205,150]},image=await png('reported-pose.png',768,768),cropImage=await png('reported-pose-oral.png',205,150);
 const bundle={javascript:f.client,entry:f.client,dependencies:[f.client]};
 const bindingValue={schema:'queen.public-native-pose-capture.v1',newPublicCapture:true,mediaTranscoded:false,sourceReview:null,sourceBuild:build,sourcePlan:f.plan,archive:f.archive,client:f.client,baselineClient:f.client,candidateBinding:null,currentSource:true,jobs,canvas:[768,768],crops:[crop],bundle,tool:f.client,visualAccepted:false,productionAccepted:false};
 const snapshot={schema:'queen.public-native-pose-snapshot.v1',job:jobs[0],archive:f.archive,client:f.client,baselineClient:f.client,sourceBuild:build,candidateBinding:null,bundle,image,crops:[{...crop,image:cropImage}],rgbaSha256:hash('synthetic RGBA declaration'),visualAccepted:false,productionAccepted:false};
 const binding=await f.json('binding.json',bindingValue),snapshotRecord=await f.json('reported-pose.json',snapshot),resultValue={complete:true,captures:[snapshot],visualAccepted:false,productionAccepted:false},result=await f.json('result.json',resultValue);
 return{...f,build,binding,bindingValue,snapshot,snapshotRecord,result,resultValue,readHistorical:c=>loadHistoricalNativePoseCapture(f.root,binding.path,result.path,f.plan.path,c?.path)};
}

test('new native data can use a verified historical reader without claiming current SDK sources',async t=>{
 const f=await historicalFixture(t),archive=await f.bytes('new-data.queen','new native data'),build=await f.json('new-build.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v5',output:archive});
 await fs.appendFile(path.join(f.root,'packages/queen-client/src/index.ts'),' concurrent SDK change');
 const read=()=>loadNativeBuildWithHistoricalReader(f.root,build.path,f.binding.path,f.result.path,f.plan.path),r=await read();
 assert.deepEqual(r.archive,archive);assert.deepEqual(r.sourceBuild,build);assert.deepEqual(r.client,f.client);assert.deepEqual(r.historicalReaderBuild.archive,f.archive);assert.equal(r.currentSource,false);assert.equal(r.historicalSource,true);assert.equal(r.visualAccepted,false);
 const retainedClient=await fs.readFile(f.client.path);await fs.appendFile(f.client.path,' mutation');await assert.rejects(read(),/hash or length differs/);await fs.writeFile(f.client.path,retainedClient);
 const incomplete=await f.json('incomplete-result.json',{...f.resultValue,complete:false});await assert.rejects(loadNativeBuildWithHistoricalReader(f.root,build.path,f.binding.path,incomplete.path,f.plan.path),/complete historical/);
 await fs.appendFile(archive.path,' mutation');await assert.rejects(read(),/hash or length differs/);
});

test('a body runtime v7 can use a verified historical reader without weakening native head requirements',async t=>{
 const f=await historicalFixture(t);
 for(const headVersion of[5,6,4]){
  const archive=await f.bytes('historical-body-'+headVersion+'.queen',v7Header(headVersion));
  const build=await f.json('historical-body-'+headVersion+'.json',{schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v7',output:archive});
  const read=()=>loadNativeBuildWithHistoricalReader(f.root,build.path,f.binding.path,f.result.path,f.plan.path);
  if(headVersion===4){await assert.rejects(read(),/native v5\/v6 head/);continue;}
  const r=await read();assert.deepEqual(r.archive,archive);assert.equal(r.currentSource,false);assert.equal(r.historicalSource,true);assert.equal(r.visualAccepted,false);
 }
});
test('historical native mode retains exact completed capture evidence without claiming a current graph',async t=>{
 const f=await historicalFixture(t);await fs.appendFile(path.join(f.root,'packages/queen-client/src/index.ts'),'source moved on');
 await assert.rejects(loadNativeBuildPoseCapture(f.root,f.build.path,f.client.path,f.plan.path,f.sourceBinding.path),/hash or length/);
 const r=await f.readHistorical();assert.equal(r.historicalSource,true);assert.equal(r.currentSource,false);assert.equal(r.historicalCapture.verifiedSnapshots,1);
 assert.equal(r.historicalCaptureVerification.pngHashesVerified,true);assert.equal(r.historicalCaptureVerification.rgbaIndependentlyDecoded,false);assert.equal(r.historicalCaptureVerification.workspaceModuleGraphClaimedCurrent,false);
 assert.deepEqual(r.client,f.client);assert.deepEqual(r.historicalCapture.binding,f.binding);assert.deepEqual(r.historicalCapture.result,f.result);assert.equal(r.visualAccepted,false);
});
test('historical plan accepts serialized negative zero but rejects a changed nonzero control',async t=>{
 const f=await historicalFixture(t),raw=await fs.readFile(f.plan.path,'utf8');
 const plan=await f.bytes('negative-zero-plan.json',raw.replace('"yaw":0.55','"pitch":-0,"yaw":0.55'));
 const binding=await f.json('binding.json',{...f.bindingValue,sourcePlan:plan});
 await loadHistoricalNativePoseCapture(f.root,binding.path,f.result.path,f.plan.path);
 const changed=await f.bytes('changed-plan.json',raw.replace('"yaw":0.55','"pitch":0.001,"yaw":0.55'));
 await f.json('binding.json',{...f.bindingValue,sourcePlan:changed});
 await assert.rejects(()=>loadHistoricalNativePoseCapture(f.root,binding.path,f.result.path,f.plan.path),/Historical jobs differ/);
});
test('historical ablation still has to equal its complete declared frozen-reader edits',async t=>{
 const f=await historicalFixture(t),reader=await f.bytes('historical-ablation.js','export const value = 0;'),c=await f.json('ablation.json',{schema:'queen.public-reader-ablation.v1',diagnosticOnly:true,source:f.client,reader,edits:[{from:'value = 1',to:'value = 0',reason:'historical isolated hypothesis'}]});
 const r=await f.readHistorical(c);assert.equal(r.currentSource,false);assert.equal(r.client.sha256,reader.sha256);assert.equal(r.candidateBinding.diagnosticOnly,true);
 await fs.appendFile(reader.path,' // undeclared');await assert.rejects(f.readHistorical(c),/hash or length/);
});
test('historical mode refuses incomplete, missing, reordered or differently bound snapshots',async t=>{
 for(const mutate of [r=>r.complete=false,r=>r.captures=[],r=>r.captures.push(r.captures[0]),r=>r.captures[0].client={...r.captures[0].client,sha256:'0'.repeat(64)},r=>r.captures[0].job.id='different-job']){
  const f=await historicalFixture(t),r=structuredClone(f.resultValue);mutate(r);await f.json('result.json',r);await assert.rejects(f.readHistorical(),/complete|binding differs|job or order/);
 }
});
test('historical snapshot JSON and every retained PNG remain hash bound',async t=>{
 for(const change of ['json','full','crop']){
  const f=await historicalFixture(t);
  if(change==='json')await fs.appendFile(f.snapshotRecord.path,' ');
  else await fs.appendFile(change==='full'?f.snapshot.image.path:f.snapshot.crops[0].image.path,'changed');
  if(change==='json')assert.equal((await f.readHistorical()).historicalCaptureVerification.captures[0].snapshot.sha256,hash(await fs.readFile(f.snapshotRecord.path)));
  else await assert.rejects(f.readHistorical(),/hash or length/);
 }
 const f=await historicalFixture(t);await f.json('reported-pose.json',{...f.snapshot,rgbaSha256:'0'.repeat(64)});await assert.rejects(f.readHistorical(),/snapshot JSON differs/);
});
test('historical reader mode cannot be combined with a source review or a current-source claim',async t=>{
 const f=await historicalFixture(t),base={root:f.root,planPath:f.plan.path,outputDir:path.join(f.root,'never-created'),historicalCaptureBindingPath:f.binding.path,historicalCaptureResultPath:f.result.path};
 for(const extra of [{runPath:f.run.path},{clientPath:f.client.path},{sourceBindingPath:f.sourceBinding.path},{historicalCaptureResultPath:undefined}])await assert.rejects(serveNativePoseCapture({...base,...extra}),/Exactly one|Historical mode/);
 await assert.rejects(fs.access(base.outputDir),/ENOENT/);
});

 test('large complete build evidence is bounded separately from small input JSON',async t=>{
 const f=await fixture(t),base={schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v6',output:f.archive};
 const build=await f.json('large-build.json',{...base,evidence:'x'.repeat(3*1024*1024)});
 const r=await loadNativeBuildPoseCapture(f.root,build.path,f.client.path,f.plan.path,f.sourceBinding.path);
 assert.deepEqual(r.sourceBuild,build);assert.equal(r.visualAccepted,false);
 const excessive=await f.json('excessive-build.json',{...base,evidence:'x'.repeat(16*1024*1024)});
 await assert.rejects(loadNativeBuildPoseCapture(f.root,excessive.path,f.client.path,f.plan.path,f.sourceBinding.path),/limit|large|bound/i);
});

test('installed historical snapshots cannot invent build provenance or bypass native archive decoding',async t=>{
 const f=await historicalFixture(t);
 f.bindingValue.installedSnapshot=true;
 await f.json('binding.json',f.bindingValue);
 await assert.rejects(f.readHistorical(),/cannot invent a build receipt/);
 f.bindingValue.sourceBuild=null;f.snapshot.sourceBuild=null;
 await f.json('binding.json',f.bindingValue);await f.json('reported-pose.json',f.snapshot);
 await f.json('result.json',{...f.resultValue,captures:[f.snapshot]});
 // The complete retained PNG records do not authenticate a non-native archive.
 await assert.rejects(f.readHistorical(),/Queen|container|magic|format|codec/i);
});
