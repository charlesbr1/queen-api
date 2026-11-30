#!/usr/bin/env node
/** Own a long local generation independently of the invoking tool session.
 * No process inventory or resource probing. Only this child's exit is observed.
 * Repeated launch IDs fail closed; an unfinished worker cannot remain 'running'. */
import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import {createHash,randomUUID} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=async p=>JSON.parse(await fs.readFile(p));
async function write(p,v,exclusive=false){
 const bytes=JSON.stringify(v,null,2)+'\n',t=p+'.'+randomUUID()+'.tmp';
 await fs.writeFile(t,bytes,{flag:'wx',mode:0o600});
 // Even the first observable lifecycle must be complete JSON. A direct wx
 // write exposes an empty/partial file to the read-only progress observer.
 // link publishes without replacing an existing launch identity.
 try{if(exclusive)await fs.link(t,p);else await fs.rename(t,p);}
 finally{await fs.unlink(t).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}
const supervise=process.argv[2]==='--supervise',file=path.resolve(process.argv[supervise?3:2]??'');
const cfg=await read(file);
if(cfg.schema!=='queen.durable-launch.v1'||!path.isAbsolute(cfg.outputDir)||!path.isAbsolute(cfg.driver?.path??'')||!path.isAbsolute(cfg.qualification??'')||!/^[a-f0-9-]{36}$/.test(cfg.runId))throw Error('Explicit durable job descriptor required');
const bytes=await fs.readFile(cfg.driver.path);if(hash(bytes)!==cfg.driver.sha256)throw Error('Worker driver changed');
const launch=path.join(cfg.outputDir,'launch.json'),lifecycle=path.join(cfg.outputDir,'lifecycle.json');
if(!supervise){
 await write(launch,{schema:'queen.durable-launch-receipt.v1',runId:cfg.runId,descriptor:{path:file,sha256:hash(await fs.readFile(file))},startedAt:new Date().toISOString()},true);
 const child=spawn(process.execPath,[import.meta.filename,'--supervise',file],{cwd:cfg.outputDir,stdio:'ignore',detached:true});
 await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();
 console.log(JSON.stringify({runId:cfg.runId,lifecycle,qualification:cfg.qualification,detached:true}));
}else{
 const bound=await read(launch);if(bound.runId!==cfg.runId||hash(await fs.readFile(file))!==bound.descriptor.sha256)throw Error('Launch binding differs');
 const state={schema:'queen.durable-job-lifecycle.v1',runId:cfg.runId,status:'starting',startedAt:new Date().toISOString(),driver:cfg.driver};await write(lifecycle,state,true);
 const stdout=await fs.open(path.join(cfg.outputDir,'worker.stdout.log'),'wx',0o600),stderr=await fs.open(path.join(cfg.outputDir,'worker.stderr.log'),'wx',0o600);
 try{
  const child=spawn(process.execPath,[cfg.driver.path],{cwd:cfg.outputDir,stdio:['ignore',stdout.fd,stderr.fd],detached:false});
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
  state.status='running';await write(lifecycle,state);state.exit=await done;
  let owner;try{owner=await read(cfg.qualification);}catch(e){if(e.code!=='ENOENT')throw e;}
  const terminal=owner&&['compiled-awaiting-real-render','complete','failed','interrupted'].includes(owner.status);
  if(!terminal){owner={...owner,runId:cfg.runId,status:'failed',error:{code:'OWNER_EXITED_BEFORE_FINALIZATION',message:'Owned worker exited before a terminal qualification was recorded.'},fullAutonomyDemonstrated:false};await write(cfg.qualification,owner);}
  state.status=state.exit.code===0&&!state.exit.signal&&['compiled-awaiting-real-render','complete'].includes(owner.status)?'complete':'failed';state.qualificationStatus=owner.status;
 }catch(error){state.status='failed';state.error=error.message;}
 finally{state.finishedAt=new Date().toISOString();await write(lifecycle,state);await stdout.close();await stderr.close();}
}
