import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const exec=promisify(execFile),launcher=path.resolve(import.meta.dirname,'../scripts/launch-durable.mjs');
async function fixture(body){const root=await fs.mkdtemp(path.join(os.tmpdir(),'queen-durable-test-')),driver=path.join(root,'driver.mjs'),qualification=path.join(root,'qualification.json');await fs.writeFile(driver,"import fs from 'node:fs/promises';\n"+body);const cfg={schema:'queen.durable-launch.v1',runId:randomUUID(),outputDir:root,driver:{path:driver,sha256:createHash('sha256').update(await fs.readFile(driver)).digest('hex')},qualification};const input=path.join(root,'input.json');await fs.writeFile(input,JSON.stringify(cfg));return {root,input,cfg};}
async function closed(root){const deadline=Date.now()+10000;while(Date.now()<deadline){let r;try{r=JSON.parse(await fs.readFile(path.join(root,'lifecycle.json')));}catch(e){if(e.code!=='ENOENT')throw e;}if(r?.finishedAt)return r;await new Promise(r=>setTimeout(r,30));}throw Error('Fixture lifecycle did not close');}
test('durable worker completes after the launcher returns and rejects duplicate launch',async()=>{
 const f=await fixture("await new Promise(r=>setTimeout(r,400));await fs.writeFile('qualification.json',JSON.stringify({status:'complete'}));");
 await exec(process.execPath,[launcher,f.input]);const r=await closed(f.root);assert.equal(r.status,'complete');assert.equal(r.exit.code,0);await assert.rejects(exec(process.execPath,[launcher,f.input]),/EEXIST/);
});
test('an owner exiting without finalization cannot leave a running qualification',async()=>{
 const f=await fixture("await fs.writeFile('qualification.json',JSON.stringify({status:'running'}));");await exec(process.execPath,[launcher,f.input]);const r=await closed(f.root),q=JSON.parse(await fs.readFile(f.cfg.qualification));assert.equal(r.status,'failed');assert.equal(q.status,'failed');assert.equal(q.error.code,'OWNER_EXITED_BEFORE_FINALIZATION');
});
test('changed driver bytes are refused before launch',async()=>{
 const f=await fixture('');await fs.appendFile(f.cfg.driver.path,'// changed');await assert.rejects(exec(process.execPath,[launcher,f.input]),/changed/);await assert.rejects(fs.access(path.join(f.root,'launch.json')));
});

test('a terminal qualification failure remains a failed lifecycle even when caught by the driver',async()=>{
 const f=await fixture("await fs.writeFile('qualification.json',JSON.stringify({status:'failed',error:{code:'PREFLIGHT'}}));");await exec(process.execPath,[launcher,f.input]);const r=await closed(f.root);assert.equal(r.status,'failed');assert.equal(r.qualificationStatus,'failed');assert.equal(r.exit.code,0);
});
