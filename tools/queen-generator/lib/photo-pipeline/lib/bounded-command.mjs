// This worker carries its own deadline if the calling session disappears.
// It only signals its own detached command group; it never inspects processes.
import fs from 'node:fs';
import {spawn} from 'node:child_process';
const config=JSON.parse(process.argv[2]);
const {executable,args,timeoutMs,graceMs,receipt}=config;
if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2147483647||
   !Number.isSafeInteger(graceMs)||graceMs<1||graceMs>60000||
   typeof executable!=='string'||!Array.isArray(args)||!args.every(a=>typeof a==='string')||
   typeof receipt!=='string')throw Error('Invalid bounded command');
const started=Date.now(),state={schema:'queen.command-lifecycle.v1',startedAt:new Date(started).toISOString(),
  deadlineAt:new Date(started+timeoutMs).toISOString(),timeoutMs,graceMs,status:'starting',events:[]};
fs.writeFileSync(receipt,JSON.stringify(state,null,2),{flag:'wx',mode:0o600});
function record(status,detail={}) {
 state.status=status;state.events.push({status,at:new Date().toISOString(),...detail});
 const temp=receipt+'.tmp';fs.writeFileSync(temp,JSON.stringify(state,null,2),{mode:0o600});fs.renameSync(temp,receipt);
}
let stopping=false,escalation,deadline;
function group(signal) {try{process.kill(-process.pid,signal);}catch(error){if(error.code!=='ESRCH')throw error;}}
function stop(reason) {
 if(stopping)return;stopping=true;
 record('stop-requested',{reason});
 escalation=setTimeout(()=>{record('forced-stop-requested',{signal:'SIGKILL'});group('SIGKILL');},graceMs);
 group('SIGTERM');
}
for(const signal of ['SIGTERM','SIGINT','SIGHUP'])process.on(signal,()=>stop(signal));
const child=spawn(executable,args,{shell:false,detached:false,stdio:'inherit'});
child.once('spawn',()=>record('running'));
child.once('error',error=>{clearTimeout(deadline);record('spawn-failed',{code:error.code??'ERROR'});process.exitCode=1;});
child.once('close',(code,signal)=>{
 record('native-closed',{code,signal});
 if(stopping)return; // Escalation also reaches any native descendants.
 clearTimeout(deadline);clearTimeout(escalation);record('complete',{code,signal});
 process.exitCode=code===0&&!signal?0:1;
});
deadline=setTimeout(()=>stop('deadline'),Math.max(1,started+timeoutMs-Date.now()));
