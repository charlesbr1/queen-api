import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {freshJson,readJson,fileRecord,tree,fingerprint} from '../lib/files.mjs';
import {applyNeutralCheckpoint} from '../lib/neutral-resume.mjs';
async function fixture(t){
 const out=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-neutral-resume-')));t.after(()=>fs.rm(out,{recursive:true,force:true}));
 const attempt='stages/visionRaw/'+randomUUID(),stage=path.join(out,attempt);await fs.mkdir(stage,{recursive:true});await fs.writeFile(path.join(stage,'evidence.txt'),'preserved pixels');
 const state={fingerprint:'old',destination:out,status:'running',completed:[{stage:'fluxRaw'}],running:{stage:'visionRaw',attempt}};
 const original=path.join(out,'head-job.json');await freshJson(original,{state,sha256:fingerprint(state)});const journal=await fileRecord(original);
 const dir=path.join(out,'continuation-'+randomUUID());await fs.mkdir(dir);const prior=path.join(dir,'prior.json');await fs.copyFile(original,prior);
 const c={schema:'queen.neutral-continuation.v1',destination:out,previousFingerprint:'old',nextFingerprint:'new',sourceSha256:'photo',previousJournal:await fileRecord(prior),stage:{stage:'visionRaw',attempt,files:await tree(stage)}};
 const file=path.join(dir,'checkpoint.json');await freshJson(file,c);const ctx={out,identity:'new',photoRecord:{sha256:'photo'},runtime:{resume:true},stages:['fluxRaw','visionRaw']};
 return {ctx,state,c,file,journal,stage};
}
test('explicit checkpoint retains the open stage and records a code transition without replaying a closed selection',async t=>{
 const f=await fixture(t),proof=await fileRecord(f.file);await applyNeutralCheckpoint(f.ctx,f.state,proof,f.journal);
 assert.equal(f.state.fingerprint,'new');assert.equal(f.state.neutralIncomplete.attempt,f.c.stage.attempt);assert.deepEqual(f.state.continuations,[proof]);
 await assert.rejects(applyNeutralCheckpoint(f.ctx,f.state,proof,f.journal),{code:'RESUME_MISMATCH'});
});
test('wrong code, source, changed files, changed journal and closed stages fail before reuse',async t=>{
 for(const kind of ['code','source','files','journal','closed']){
  const f=await fixture(t);
  if(kind==='code')f.c.nextFingerprint='other';if(kind==='source')f.c.sourceSha256='other';
  if(kind==='files')await fs.appendFile(path.join(f.stage,'evidence.txt'),'changed');
  if(kind==='journal')f.journal.sha256='other';
  if(kind==='closed'){await fs.mkdir(path.join(f.stage,'output'));await freshJson(path.join(f.stage,'output/neutral-selection.json'),{status:'complete'});f.c.stage.files=await tree(f.stage);}
  await fs.writeFile(f.file,JSON.stringify(f.c));await assert.rejects(applyNeutralCheckpoint(f.ctx,f.state,await fileRecord(f.file),f.journal));assert.equal(f.state.fingerprint,'old');
 }
});
