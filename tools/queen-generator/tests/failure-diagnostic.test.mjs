import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fingerprint,fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {failureDiagnostic} from '../lib/portrait-build/failure-diagnostic.mjs';

test('an exhausted role retains a verifiable report and separate unfinished denominator', async t => {
  const out = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'queen-failure-'));
  t.after(() => fs.rm(out, {recursive: true, force: true}));
  await fs.mkdir(path.join(out, 'oral'));
  const file = path.join(out, 'oral/quality-report.json');
  await fs.writeFile(file, JSON.stringify({status:'interrupted', expectedRoles:44, frames:[
    {key:'mouth', status:'rejected', attempts:[{attempt:1,status:'rejected',origin:'generated',reasons:[{code:'mouth-over-open'}]}]},
  ]}));
  const report = await failureDiagnostic({out,nativeRoot:out,stage:'qualifyOral',error:{code:'TIMEOUT',message:'Bounded run exhausted'},evidence:{kind:'fresh-photo-only'}});
  assert.equal(report.observations.counts.rejected,1);
  assert.equal(report.observations.counts.unfinished,43);
  assert.equal(report.visualAccepted,false);
  assert.equal(report.proofs[0].path,file);
  assert.match(report.proofs[0].sha256,/^[a-f0-9]{64}$/);
  assert.match(report.nextAction,/accepted roles remain preserved/);
});

 test('native refusal is linked to a checksummed journal without accepting a failed stage', async t => {
  const out=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-native-failure-'));t.after(()=>fs.rm(out,{recursive:true,force:true}));
  const state={status:'failed',completed:[]};await fs.writeFile(path.join(out,'head-job.json'),JSON.stringify({state,sha256:fingerprint(state)}));
  const dir=path.join(out,'stages/visionExpressions/01234567-0123-0123-0123-0123456789ab/output');await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,'selection.failed.json'),JSON.stringify({status:'failed',rejected:['left-blink'],attempts:[{},{},{}]}));
  const report=await failureDiagnostic({out,nativeRoot:out,stage:'visionExpressions',error:{code:'NATIVE_EXPRESSION_QUALITY'},evidence:{kind:'fresh-photo-only'}});
  assert.deepEqual(report.native.refusals[0].rejected,['left-blink']);assert.equal(report.proofs.at(-1).acceptedStage,false);assert.equal(report.native.completedStages.length,0);
  await fs.writeFile(path.join(out,'head-job.json'),JSON.stringify({state,sha256:'corrupt'}));
  const corrupt=await failureDiagnostic({out,nativeRoot:out,stage:'visionExpressions',error:{code:'NATIVE_EXPRESSION_QUALITY'},evidence:{kind:'fresh-photo-only'}});
  assert.equal(corrupt.native,undefined);assert.equal(corrupt.evidenceUnavailable[0].error,'CACHE_CORRUPT');
});

test('a later failure retains successful native counts and rejects changed upstream evidence',async t=>{
 const out=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-native-success-failure-'));
 t.after(()=>fs.rm(out,{recursive:true,force:true}));
 const hash=n=>n.toString(16).padStart(64,'0'),state={status:'diagnostic',completed:[]};
 async function stage(name,file,value){
  const attempt='stages/'+name+'/01234567-0123-0123-0123-0123456789ab',dir=path.join(out,attempt,'output');
  await fs.mkdir(dir,{recursive:true});const p=path.join(dir,file);await fs.writeFile(p,JSON.stringify(value));
  const {sha256,bytes}=await fileRecord(p);state.completed.push({stage:name,attempt,files:[{file:'output/'+file,sha256,bytes}]});return p;
 }
 const raw=await stage('rawManifest','manifest.json',{frames:[{pointId:5}]});
 const first={pointId:5,rgb:{sha256:hash(1)},landmarks:{sha256:hash(2)},quality:{accepted:false}};
 const retry={...first,rgb:{sha256:hash(3)},quality:{accepted:true}};
 await stage('visionRaw','neutral-selection.json',{schema:'queen.head.neutral-view-selection.v1',status:'complete',attempts:[first,retry],selected:[retry],coverage:{accepted:true}});
 await stage('expressionManifest','manifest.json',{frames:[{id:'frontal-blink'}]});
 const frame={id:'frontal-blink',rgb:{sha256:hash(4)},landmarks:{sha256:hash(5)}};
 await stage('visionExpressions','selection.json',{schema:'queen.expression-selection.v1',status:'complete',attempts:[{frame,quality:{accepted:true}}],frames:[frame]});
 await fs.writeFile(path.join(out,'head-job.json'),JSON.stringify({state,sha256:fingerprint(state)}));
 const request={out,nativeRoot:out,stage:'calibratePortrait',error:{code:'CHILD_FAILED'},evidence:{kind:'fresh-photo-only'}};
 const report=await failureDiagnostic(request);
 assert.equal(report.native.quality.head.counts.afterRetry,1);
 assert.equal(report.native.quality.expressions.counts.firstCandidate,1);
 assert.equal(report.native.quality.head.stagePassed,true);
 assert.equal(report.compiled,false);assert.equal(report.visualAccepted,false);
 await fs.writeFile(raw,JSON.stringify({frames:[{pointId:13}]}));
 const changed=await failureDiagnostic(request);
 assert.equal(changed.native.quality.head,undefined);
 assert.equal(changed.native.quality.expressions.counts.firstCandidate,1);
 assert.ok(changed.evidenceUnavailable.some(e=>e.kind==='visionRaw-completed-summary'));
});


test('caption timeout stays distinct from prior quality refusals and does not expose child messages', async t => {
  const out=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-caption-failure-'));
  t.after(()=>fs.rm(out,{recursive:true,force:true}));
  const dir=path.join(out,'oral/prompt-expansions/role/attempt');await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,'failure.json');
  await fs.writeFile(file,JSON.stringify({type:'TimeoutExpired',message:'PRIVATE CHILD COMMAND'}));
  const value={status:'error',expectedRoles:3,current:{key:'pending'},frames:[
    {key:'accepted',status:'accepted',attempts:[{attempt:1,status:'accepted',origin:'cache'}]},
    {key:'refused',status:'rejected',attempts:[{attempt:1,status:'rejected',origin:'generated',reasons:[{code:'mouth-not-open'}]}]},
    {key:'pending',status:'running',attempts:[]},
  ],failedPromptExpansion:await fileRecord(file)};
  const quality=path.join(out,'oral/quality-report.json');await fs.writeFile(quality,JSON.stringify(value));
  const request={out,nativeRoot:out,stage:'qualifyOral',error:{code:'CHILD_FAILED'},evidence:{kind:'cached-observations'}};
  const report=await failureDiagnostic(request);
  assert.deepEqual(report.technicalFailures,[{phase:'prompt-expansion',reason:'deadline-exceeded',proof:value.failedPromptExpansion,role:'pending'}]);
  assert.equal(report.observations.counts.rejected,1);assert.equal(report.observations.counts.unfinished,1);
  assert.equal(report.observations.counts.acceptedFromCache,1);assert.equal(report.observations.captionPreparation.generated,0);
  assert.match(report.nextAction,/Prompt preparation failed/);assert.doesNotMatch(report.nextAction,/attempts are exhausted/);
  assert.ok(!JSON.stringify(report).includes('PRIVATE CHILD COMMAND'));assert.equal(report.compiled,false);
  await fs.writeFile(file,JSON.stringify({type:'OtherFailure'}));
  const changed=await failureDiagnostic(request);
  assert.equal(changed.technicalFailures,undefined);
  assert.match(changed.nextAction,/could not be authenticated/);
  assert.ok(changed.evidenceUnavailable.some(e=>e.kind==='oral-prompt-expansion-failure'&&e.error==='HASH_MISMATCH'));
  const outside=path.join(out,'outside.json');await fs.writeFile(outside,JSON.stringify({type:'TimeoutExpired'}));
  value.failedPromptExpansion=await fileRecord(outside);await fs.writeFile(quality,JSON.stringify(value));
  const escaped=await failureDiagnostic(request);assert.equal(escaped.technicalFailures,undefined);
  assert.match(escaped.nextAction,/before classifying the terminal stop/);
  assert.ok(escaped.evidenceUnavailable.some(e=>e.kind==='oral-prompt-expansion-failure'&&e.error==='CACHE_CORRUPT'));
});

test('photographic child failure is classified separately without changing observation counts', async t => {
  const out=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-photo-child-failure-'));
  t.after(()=>fs.rm(out,{recursive:true,force:true}));await fs.mkdir(path.join(out,'oral'));
  const file=path.join(out,'oral/photograph-failure.json');await fs.writeFile(file,JSON.stringify({type:'CalledProcessError',message:'PRIVATE COMMAND'}));
  await fs.writeFile(path.join(out,'oral/quality-report.json'),JSON.stringify({status:'error',expectedRoles:1,current:{key:'mouth'},
    frames:[{key:'mouth',status:'running',attempts:[]}],failedAcquisition:await fileRecord(file)}));
  const report=await failureDiagnostic({out,nativeRoot:out,stage:'qualifyOral',error:{code:'CHILD_FAILED'},evidence:{kind:'fresh-photo-only'}});
  assert.equal(report.technicalFailures[0].phase,'photographic-acquisition');assert.equal(report.technicalFailures[0].reason,'child-failed');
  assert.equal(report.observations.counts.newPhotographs,0);assert.equal(report.observations.counts.rejected,0);
  assert.equal(report.observations.counts.unfinished,1);assert.match(report.nextAction,/Photographic acquisition stopped technically/);
  assert.ok(!JSON.stringify(report).includes('PRIVATE COMMAND'));
});


test('native retry interruption exposes prior accepted and refused measurements without declaring quality exhaustion',async t=>{
 const out=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-native-incomplete-'));
 t.after(()=>fs.rm(out,{recursive:true,force:true}));
 const id='01234567-0123-0123-0123-0123456789ab',upstream='stages/expressionManifest/'+id;
 await fs.mkdir(path.join(out,upstream,'output'),{recursive:true});
 const requestFile=path.join(out,upstream,'output/manifest.json');
 await fs.writeFile(requestFile,JSON.stringify({frames:[{id:'mouth'},{id:'blink'}]}));
 const request=await fileRecord(requestFile),state={status:'failed',completed:[{stage:'expressionManifest',attempt:upstream,files:[{file:'output/manifest.json',sha256:request.sha256,bytes:request.bytes}]}]};
 await fs.writeFile(path.join(out,'head-job.json'),JSON.stringify({state,sha256:fingerprint(state)}));
 const dir=path.join(out,'stages/visionExpressions',id,'output');await fs.mkdir(dir,{recursive:true});
 const frame=(id,n)=>({id,rgb:{sha256:String(n).repeat(64)},landmarks:{sha256:String(n+2).repeat(64)}}),mouth=frame('mouth',1),blink=frame('blink',2);
 const refusal={schema:'queen.expression-selection.v1',status:'failed',attempts:[{frame:mouth,quality:{accepted:false}},{frame:blink,quality:{accepted:true}}],frames:[blink],rejected:[],unfinished:['mouth'],termination:{kind:'incomplete',phase:'prompt-preparation',attempt:1,error:{code:'TIMEOUT'}}};
 await fs.writeFile(path.join(dir,'selection.failed.json'),JSON.stringify(refusal));
 const report=await failureDiagnostic({out,nativeRoot:out,stage:'visionExpressions',error:{code:'TIMEOUT'},evidence:{kind:'fresh-photo-only'}});
 const summary=report.native.refusals[0].summary;
 assert.equal(summary.counts.firstCandidate,1);assert.equal(summary.counts.unfinished,1);assert.equal(summary.counts.rejected,0);
 assert.equal(summary.counts.logicalAttempts,2);assert.equal(summary.stagePassed,false);
 assert.equal(report.compiled,false);assert.equal(report.visualAccepted,false);assert.equal(report.evidenceUnavailable.length,0);
 assert.equal(report.proofs.at(-1).acceptedStage,false);
});
