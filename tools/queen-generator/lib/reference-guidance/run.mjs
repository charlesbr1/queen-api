/** Bounded, declared reference-conditioning pilot. Never publishes an archive. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {runChild} from '../photo-pipeline/lib/process.mjs';
const configPath=process.argv[2];
const sha=b=>createHash('sha256').update(b).digest('hex');
async function record(p){const b=await fs.readFile(p);return {path:p,sha256:sha(b),bytes:b.length};}
async function verify(r){const v=await record(r.path);if(v.sha256!==r.sha256||v.bytes!==r.bytes)throw Error('Evidence changed: '+r.path);return v;}
async function json(p){return JSON.parse(await fs.readFile(p,'utf8'));}
const config=await json(configPath),planBound=await verify(config.plan),plan=await json(planBound.path);
if(config.schema!=='queen.reference-trial-runtime.v1'||plan.maximumDurationMs!==10800000||plan.maximumPhotographs!==6||plan.maximumCaptions!==6||plan.frames.length!==6)throw Error('Bounded pilot configuration required');
const toolRoot=path.resolve(import.meta.dirname,'../..');
const captionHelper=await record(path.join(toolRoot,'python/flux3_mlx_prompt.py'));
const photoHelper=await record(path.join(import.meta.dirname,'photo.py'));
await verify(config.captionBackend);await verify(config.photoBackend);await verify(config.sandboxProfile);
for(const a of plan.archiveSources)await verify(a.archive);
const id=randomUUID(),out=path.join(config.outputRoot,'reference-trial-'+id);
await fs.mkdir(out);await fs.copyFile(configPath,path.join(out,'runtime.json'));
const started=Date.now(),deadline=started+plan.maximumDurationMs;
const status={schema:'queen.reference-guidance-run.v1',id,out,startedAt:new Date(started).toISOString(),plan:planBound,runtime:await record(path.join(out,'runtime.json')),captionHelper,photoHelper,status:'preflight',current:null,cells:[],captionsStarted:0,photoWorkersStarted:0,acceptedArchivesUsed:true,singlePhotoAutonomyEvidence:false,visualAccepted:false};
const save=async()=>{await fs.writeFile(path.join(out,'status.tmp'),JSON.stringify(status,null,2)+'\n');await fs.rename(path.join(out,'status.tmp'),path.join(out,'status.json'));};
await save();await fs.writeFile('/private/tmp/queen-reference-trial-current.json',JSON.stringify({id,out}));console.log(JSON.stringify({event:'created',id,out}));
async function command(executable,args,cwd,limit){
  const remaining=deadline-Date.now();if(remaining<=0)throw Error('Total trial deadline exceeded');
  await verify(planBound);
  const temp=path.join(cwd,'scratch');await fs.mkdir(temp,{recursive:true});
  const env={...config.env,PYTHONPATH:path.join(toolRoot,'python'),PYTHONDONTWRITEBYTECODE:'1',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',TMPDIR:temp,TMP:temp,TEMP:temp,XDG_CACHE_HOME:temp};
  await runChild({executable,args,cwd,env,timeoutMs:Math.min(remaining,limit),prefix:{executable:'/usr/bin/sandbox-exec',args:['-f',config.sandboxProfile.path,'-D','WRITE_ROOT='+out]}});
}
try{
  await command(config.validationPython,['-B',path.join(import.meta.dirname,'contract.py'),planBound.path],out,60000);
  status.status='running';await save();
  for(const frame of plan.frames){
    if(Date.now()>=deadline){status.status='deadline-exhausted';break;}
    const cellDir=path.join(out,frame.id);await fs.mkdir(cellDir);
    const cell={id:frame.id,kind:frame.kind,arm:frame.arm,status:'running',startedAt:new Date().toISOString(),path:cellDir};status.cells.push(cell);
    try{
      const requestPath=path.join(cellDir,'caption-request.json');
      await fs.writeFile(requestPath,JSON.stringify({schema:'queen.flux3-prompt-input.v1',frames:[{id:frame.id,prompt:frame.instruction,references:frame.references}]},null,2)+'\n',{flag:'wx'});
      status.current={id:frame.id,phase:'caption'};status.captionsStarted++;await save();console.log(JSON.stringify(status.current));
      await command(config.captionPython,['-B',captionHelper.path,'--request',requestPath,'--backend',config.captionBackend.path,'--output',path.join(cellDir,'caption')],cellDir,900000);
      const receipt=await record(path.join(cellDir,'caption/receipt.json'));
      const job={plan:planBound,frameId:frame.id,captionRequest:await record(requestPath),captionReceipt:receipt,captionBackend:config.captionBackend,captionHelper,photoBackend:config.photoBackend};
      const jobPath=path.join(cellDir,'job.json');await fs.writeFile(jobPath,JSON.stringify(job,null,2)+'\n',{flag:'wx'});
      status.current={id:frame.id,phase:'photograph'};status.photoWorkersStarted++;await save();console.log(JSON.stringify(status.current));
      await command(config.photoPython,['-B',photoHelper.path,jobPath],cellDir,1800000);
      const result=await json(path.join(cellDir,'photograph/receipt.json'));
      if(result.status!=='complete')throw Error('Photograph did not complete');
      cell.status='generated-unreviewed';cell.image=await verify(result.image);cell.receipt=await record(path.join(cellDir,'photograph/receipt.json'));cell.effectivePrompt=result.effectivePrompt;
    }catch(e){cell.status='failed';cell.error={code:e.code??null,message:e.message};}
    cell.finishedAt=new Date().toISOString();await save();console.log(JSON.stringify({event:'cell-closed',...cell}));
  }
  await verify(planBound);for(const a of plan.archiveSources)await verify(a.archive);
  if(status.status==='running')status.status='closed';
}catch(e){status.status='failed';status.error={message:e.message};}
try{await verify(planBound);for(const a of plan.archiveSources)await verify(a.archive);status.archiveIntegrityVerified=true;}catch(e){status.archiveIntegrityVerified=false;status.status='failed';status.integrityError=e.message;}
status.photographsGenerated=status.cells.filter(c=>c.status==='generated-unreviewed').length;
status.current=null;status.finishedAt=new Date().toISOString();status.seconds=(Date.now()-started)/1000;await save();console.log(JSON.stringify({event:'closed',out,status:status.status,cells:status.cells.map(c=>({id:c.id,status:c.status}))}));
