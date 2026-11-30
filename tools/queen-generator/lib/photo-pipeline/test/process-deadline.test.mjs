import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {runChild} from '../lib/process.mjs';
const prefix={executable:'/usr/bin/env',args:[]};
async function folder(t){const p=await fs.mkdtemp(path.join(os.tmpdir(),'queen-deadline-'));t.after(()=>fs.rm(p,{recursive:true,force:true}));return p;}
async function lifecycle(cwd){const name=(await fs.readdir(cwd)).find(n=>n.endsWith('.lifecycle.json'));return name?JSON.parse(await fs.readFile(path.join(cwd,name),'utf8')):null;}
async function until(fn){for(let i=0;i<100;i++){if(await fn())return;await wait(50);}throw Error('Fixture deadline elapsed');}
const hold="process.on('SIGTERM',()=>{});require('node:fs').writeFileSync('ready','yes');setTimeout(()=>require('node:fs').writeFileSync('too-late','bad'),2000);setInterval(()=>{},100);";
test('bounded success preserves argv and exit evidence',async t=>{
 const cwd=await folder(t);await runChild({executable:process.execPath,args:['-e',"console.log(process.argv[1])",'literal $()` text'],cwd,env:process.env,prefix,timeoutMs:3000});
 const state=await lifecycle(cwd);assert.equal(state.status,'complete');assert.equal(state.events.at(-1).code,0);
 const log=(await fs.readdir(cwd)).find(n=>n.endsWith('.stdout.log'));assert.equal(await fs.readFile(path.join(cwd,log),'utf8'),'literal $()` text\n');
});
test('deadline reaches a command that ignores TERM',async t=>{
 const cwd=await folder(t);
 await assert.rejects(runChild({executable:process.execPath,args:['-e',hold],cwd,env:process.env,prefix,timeoutMs:400,graceMs:100}),e=>e.code==='TIMEOUT');
 const state=await lifecycle(cwd);assert.ok(state.events.some(e=>e.status==='stop-requested'));
 await assert.rejects(fs.stat(path.join(cwd,'too-late')),e=>e.code==='ENOENT');
});
test('deadline survives the disappearance of its caller',async t=>{
 const cwd=await folder(t),owner=path.join(cwd,'owner.mjs');
 await fs.writeFile(owner,`import fs from 'node:fs';import {runChild} from ${JSON.stringify(new URL('../lib/process.mjs',import.meta.url).href)};
 runChild({executable:process.execPath,args:['-e',${JSON.stringify(hold)}],cwd:${JSON.stringify(cwd)},env:process.env,prefix:${JSON.stringify(prefix)},timeoutMs:500,graceMs:100});
 const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(path.join(cwd,'ready'))}))process.exit(0);},10);`);
 const child=spawn(process.execPath,[owner],{cwd,stdio:'ignore'});await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('owner failed')));});
 await until(async()=>{const s=await lifecycle(cwd);return s?.events.some(e=>e.status==='forced-stop-requested');});
 const state=await lifecycle(cwd);assert.equal(state.events.find(e=>e.status==='stop-requested').reason,'deadline');
 await wait(1600);await assert.rejects(fs.stat(path.join(cwd,'too-late')),e=>e.code==='ENOENT');
});
