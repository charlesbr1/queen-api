import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,noLinks,within,sha} from './files.mjs';
import {requireThat} from './errors.mjs';

const token='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const name=new RegExp('^native-('+token+')\\.lifecycle\\.json$');
const LIMIT=16*1024*1024;
export const nativeCommandFailureCodes=new Set(['CHILD_FAILED','SPAWN_FAILED','TIMEOUT','CANCELLED']);
function attemptPath(root,stage,attempt){
 requireThat(typeof stage==='string'&&/^[A-Za-z][A-Za-z0-9]*$/.test(stage)&&typeof attempt==='string'&&new RegExp('^stages/'+stage+'/'+token+'$').test(attempt),'CONTRACT','Exact native failure attempt required');
 const dir=path.join(root,attempt);requireThat(within(root,dir),'CONTRACT','Native failure escaped its job');return dir;
}
async function logRecord(file){
 await noLinks(file);const size=(await fs.stat(file)).size;
 return fileRecord(file,{limit:LIMIT,...(size===0?{expected:{bytes:0,sha256:sha(Buffer.alloc(0))}}:{})});
}
/** Called only after runChild has returned. Hash private evidence; never read or
 * classify stderr text, inspect processes, or turn failed stages into inputs. */
export async function sealNativeCommandEvidence(root,{stage,attempt}){
 const dir=attemptPath(root,stage,attempt);await noLinks(dir);
 const files=await fs.readdir(dir);requireThat(files.length<=1024,'FILE_LIMIT','Native attempt directory exceeds evidence budget');
 const names=files.filter(f=>name.test(f)).sort();requireThat(names.length<=256,'FILE_LIMIT','Native command history exceeds evidence budget');
 const commands=[];
 for(const filename of names){
  const lifecycle=await fileRecord(path.join(dir,filename),{limit:64*1024}),base=filename.slice(0,-'.lifecycle.json'.length);
  commands.push({lifecycle,stdout:await logRecord(path.join(dir,base+'.stdout.log')),stderr:await logRecord(path.join(dir,base+'.stderr.log'))});
 }
 return {schema:'queen.native-command-evidence.v1',attempt,commands};
}
/** Consume only records sealed into the checksummed native journal. A directory
 * discovered after failure is not authenticated execution provenance. */
export async function readNativeCommandFailures(root,failure){
 const evidence=failure.commandEvidence;
 requireThat(nativeCommandFailureCodes.has(failure.code)&&evidence?.schema==='queen.native-command-evidence.v1'&&Array.isArray(evidence.commands)&&evidence.commands.length<=256,'CONTRACT','Bound native command failure required');
 const dir=attemptPath(root,failure.stage,evidence.attempt),seen=new Set(),rows=[];
 for(const command of evidence.commands){
  const p=command.lifecycle?.path,filename=typeof p==='string'?path.basename(p):'',match=name.exec(filename);
  requireThat(match&&p===path.join(dir,filename)&&!seen.has(p),'CONTRACT','Unique in-attempt command receipt required');seen.add(p);
  const {value,record}=await readJson(p,{expected:command.lifecycle,limit:64*1024});
  requireThat(value.schema==='queen.command-lifecycle.v1'&&Array.isArray(value.events)&&value.events.length<=16,'CONTRACT','Bounded lifecycle receipt required');
  const base=filename.slice(0,-'.lifecycle.json'.length),logs={};
  for(const role of ['stdout','stderr']){
   requireThat(command[role]?.path===path.join(dir,base+'.'+role+'.log'),'CONTRACT','Command log escaped its receipt');
   logs[role]=await fileRecord(command[role].path,{expected:command[role],limit:LIMIT});
  }
  const complete=value.events.findLast(e=>e.status==='complete'),stop=value.events.findLast(e=>e.status==='stop-requested');
  requireThat(value.status===value.events.at(-1)?.status&&
    (!complete||((complete.code===null||Number.isInteger(complete.code))&&(complete.signal===null||typeof complete.signal==='string')))&&
    (!stop||['deadline','SIGTERM','SIGINT','SIGHUP'].includes(stop.reason)),
    'CONTRACT','Incomplete native terminal event');
  let reason;
  if(value.events.some(e=>e.status==='spawn-failed'))reason='spawn-failed';
  else if(stop)reason=stop.reason==='deadline'||failure.code==='TIMEOUT'?'deadline-exceeded':'interrupted';
  else if(complete&&(complete.code!==0||complete.signal))reason='child-failed';
  if(reason)rows.push({phase:'native-command',stage:failure.stage,reason,proof:record,logs});
 }
 requireThat(rows.length>0,'CONTRACT','No authenticated failed command in this attempt');return rows;
}
