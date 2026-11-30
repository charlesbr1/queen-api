import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {sealNativeCommandEvidence,readNativeCommandFailures} from '../lib/photo-pipeline/lib/native-command-evidence.mjs';
import {fileRecord,fingerprint} from '../lib/photo-pipeline/lib/files.mjs';
import {failureDiagnostic} from '../lib/portrait-build/failure-diagnostic.mjs';
async function fixture(t){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-command-proof-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const attempt='stages/prepareExpressions/01234567-0123-0123-0123-0123456789ab',dir=path.join(root,attempt);await fs.mkdir(dir,{recursive:true});
 async function command(id,events){const stem=path.join(dir,'native-01234567-0123-0123-0123-'+id.padStart(12,'0'));await fs.writeFile(stem+'.stdout.log','');await fs.writeFile(stem+'.stderr.log','PRIVATE NATIVE ERROR');await fs.writeFile(stem+'.lifecycle.json',JSON.stringify({schema:'queen.command-lifecycle.v1',status:events.at(-1).status,events}));}
 await command('1',[{status:'complete',code:0,signal:null}]);await command('2',[{status:'complete',code:1,signal:null}]);
 const failure={stage:'prepareExpressions',code:'CHILD_FAILED',commandEvidence:await sealNativeCommandEvidence(root,{stage:'prepareExpressions',attempt})};
 return {root,dir,failure,command};
}
test('native technical evidence includes only failed command and preserves empty private logs',async t=>{
 const {root,failure}=await fixture(t),rows=await readNativeCommandFailures(root,failure);
 assert.equal(rows.length,1);assert.equal(rows[0].stage,'prepareExpressions');assert.equal(rows[0].reason,'child-failed');assert.equal(rows[0].logs.stdout.bytes,0);assert.ok(!JSON.stringify(rows).includes('PRIVATE NATIVE ERROR'));
});
test('changed lifecycle, log, escaped path and duplicate receipt are rejected',async t=>{
 const {root,failure}=await fixture(t),c=failure.commandEvidence.commands[1];
 for(const mutate of [f=>f.commandEvidence.attempt='../outside',f=>f.commandEvidence.commands.push(f.commandEvidence.commands[0]),f=>f.commandEvidence.commands[1].stderr.path=path.join(root,'other.log')]){const f=structuredClone(failure);mutate(f);await assert.rejects(()=>readNativeCommandFailures(root,f));}
 await fs.appendFile(c.stderr.path,'changed');await assert.rejects(()=>readNativeCommandFailures(root,failure),e=>e.code==='HASH_MISMATCH');
 c.stderr=await fileRecord(c.stderr.path);await fs.appendFile(c.lifecycle.path,' ');await assert.rejects(()=>readNativeCommandFailures(root,failure),e=>e.code==='HASH_MISMATCH');
});
test('deadline and interruption remain distinct from quality exhaustion',async t=>{
 const {root,failure,command}=await fixture(t);
 for(const [reason,expected] of [['deadline','deadline-exceeded'],['SIGINT','interrupted']]){
  await command('2',[{status:'stop-requested',reason},{status:'forced-stop-requested',signal:'SIGKILL'}]);failure.commandEvidence=await sealNativeCommandEvidence(root,{stage:failure.stage,attempt:failure.commandEvidence.attempt});
  assert.equal((await readNativeCommandFailures(root,failure))[0].reason,expected);
 }
 await command('2',[{status:'complete'}]);failure.commandEvidence=await sealNativeCommandEvidence(root,{stage:failure.stage,attempt:failure.commandEvidence.attempt});await assert.rejects(()=>readNativeCommandFailures(root,failure),/Incomplete native terminal event/);
 await command('2',[{status:'complete',code:0,signal:null}]);failure.commandEvidence=await sealNativeCommandEvidence(root,{stage:failure.stage,attempt:failure.commandEvidence.attempt});await assert.rejects(()=>readNativeCommandFailures(root,failure),/No authenticated failed command/);
});
test('failure report authenticates native logs and never publishes their text',async t=>{
 const {root,failure}=await fixture(t),state={status:'failed',completed:[],failures:[failure]};await fs.writeFile(path.join(root,'head-job.json'),JSON.stringify({state,sha256:fingerprint(state)}));
 const request={out:root,nativeRoot:root,stage:'prepareExpressions',error:{code:'CHILD_FAILED'},evidence:{kind:'fresh-photo-only'}},report=await failureDiagnostic(request);
 assert.equal(report.technicalFailures[0].phase,'native-command');assert.match(report.nextAction,/Native command/);assert.equal(report.compiled,false);assert.ok(!JSON.stringify(report).includes('PRIVATE NATIVE ERROR'));
 await fs.appendFile(failure.commandEvidence.commands[1].stderr.path,'changed');const changed=await failureDiagnostic(request);assert.equal(changed.technicalFailures,undefined);assert.ok(changed.evidenceUnavailable.some(e=>e.kind==='native-command-failure'));assert.match(changed.nextAction,/could not be authenticated/);
});
