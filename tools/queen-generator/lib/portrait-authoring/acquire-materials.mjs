import {readMaterialCache} from './material-cache.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readJson,fileRecord,freshJson,replaceState,fingerprint,tree,within,noLinks} from '../photo-pipeline/lib/files.mjs';
import {runChild} from '../photo-pipeline/lib/process.mjs';
import {requireThat,cancelled} from '../photo-pipeline/lib/errors.mjs';
import {readAcceptedObservation,verifyObservationSelection} from './selection-evidence.mjs';
import {readOralDonor} from '../portrait-build/oral-donor-input.mjs';
import {applyOralDonor} from '../portrait-build/oral-donor-materials.mjs';
import {compileLocalFeatures} from '../nodal2d/authoring-features.mjs';
import {decodeStableAppearance} from '../stable-appearance/codec.mjs';
const ROOT=path.resolve(import.meta.dirname,'../..');
export const ORAL_MATERIAL_POLICY=Object.freeze({kind:'separate-oral-material-acquisition-v3',maximumAttempts:4,seeds:[86,42],maximumSources:2,quantizationBits:4});
// Acquire exposed material immediately; this crop never supplies lip geometry.
export function materialAcquisitionSchedule(entries,candidates,cachedOnly=false){
 requireThat(typeof cachedOnly==='boolean','CONFIG','Boolean cache-only policy required');
 requireThat(!cachedOnly||entries.length>0,'ORAL_MATERIAL_CACHE_MISS','No retained material photograph; cache-only verification stops before FLUX');
 return [...entries,...(cachedOnly?[]:Array.from({length:4},(_,i)=>({source:candidates[i%2],seed:ORAL_MATERIAL_POLICY.seeds[Math.floor(i/2)],origin:'generated'})))];
}
export const ORAL_MATERIAL_PROMPT='Open this mouth a little more and gently lower the lower lip so the lower front teeth are clearly visible. Show natural, intact upper and lower teeth, with space between the rows. Preserve the same person, lighting and tongue.';
/** Unknown errors are never a reason to spend another model invocation. */
export function retryableMaterialFailure(error,failure,generation){
 return error?.code==='ORAL_DONOR_SUPPORT'||Boolean(failure?.schema==='queen.oral-donor-failure.v1'&&failure.stage==='quality'&&failure.retryable===true&&failure.code==='ORAL_DONOR_QUALITY'&&failure.generation?.sha256===generation?.sha256);
}
const exists=async p=>{try{await fs.access(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};

/** Prefer neutral full opening, then the qualified wide full opening. No
 * photograph is chosen by an operator, subject name or material beauty score. */
export function materialCandidates(rows){
 const selected=rows.filter(r=>r.row.opening===1&&[0,1].includes(r.row.width)&&!r.row.reference)
  .toSorted((a,b)=>a.row.width-b.row.width);
 requireThat(selected.length===2&&new Set(selected.map(r=>r.row.width)).size===2,'CONTRACT','Two distinct qualified frontal oral sources required');
 requireThat(selected.every(r=>Number.isFinite(r.row.mouth.centralOpeningPx)&&r.row.mouth.centralOpeningPx>0),'CONTRACT','Measurable open material sources required');
 return selected;
}

/** Probe the actual unchanged consumer using this native rig's measured frame.
 * Empty pose tiles ensure that no accepted archive or existing enamel can make
 * a deficient crop pass the independent-material admission gate. */
export async function probeOralDonor({native,donor,directory,runPython}){
 const local=compileLocalFeatures(native.rig),e=donor.evidence;
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,tileSize:256,xRange:[-.65,.65],
  upperDentalRegistration:{kind:'shared-upper-incisal-v1',sourceY:Array(5).fill(e.upperIncisalY),targetY:Array(5).fill(e.upperIncisalY)},mandibularPlane:{},
  anchors:Array.from({length:5},(_,index)=>{const f=local.routes.get(index+':jawOpen').features[0];return {index,reference:{frame:Array.from(f.frames[0]),inner8:f.points[0]},oralPartition:{splitY:e.splitY,lowerY:e.lowerY,cavityBand:e.cavityBand},nodes:[-1,0,1].flatMap(width=>[0,.5,1].map(opening=>({width,opening,sourceRgbSha256:native.manifest.sources[index].rgbSha256})))}})};
 const records=Object.entries(donor.layerRecords).map(([role,source])=>({role,source,output:path.join(directory,role+'.rgba')}));
 const request=path.join(directory,'decode.json');await freshJson(request,records);
 await runPython(path.join(ROOT,'lib/portrait-build/python/decode_oral_donor.py'),[request]);
 const layers=Object.fromEntries(await Promise.all(records.map(async r=>[r.role,new Uint8Array(await fs.readFile(r.output))])));
 const checked=applyOralDonor(bank,Array.from({length:45},()=>new Uint8Array(256*256*4)),{...donor,layers});
 return checked.diagnostics;
}

/** A stage runs only after the native-pose worker has exited. Four attempts at
 * most, retaining failed evidence and valid poses. Resume never replays a UUID. */
export async function acquireOralMaterials({observations,sourcePhoto,photoPreparation,nativeSource,runtime,outputDir,cachedSourceUsed=false,materialCache,cachedOnly=false,signal,onProgress=()=>{}}){
 requireThat(typeof cachedOnly==='boolean'&&(!cachedOnly||materialCache),'CONFIG','Cache-only materials require a closed photograph cache');
 const root=path.dirname(observations.input),config=(await readJson(path.join(root,'work.json'))).value,report=(await readJson(observations.report)).value;
 await verifyObservationSelection({input:observations.input,config,report});
 requireThat(config.oralStrategy==='separate-oral-materials-v1','CONFIG','Independent pose strategy required');
 const rows=[];
 for(const job of config.jobs.filter(j=>j.angle==='front'&&j.kind==='grid'&&j.frame.expression.jawOpen===1&&[0,1].includes(j.frame.expression.mouthWidth))){
  const selected=await readAcceptedObservation({root,config,report,job,frame:report.frames.find(f=>f.key===job.key)});
  const decision=(await readJson(selected.decision.path,{expected:selected.decision})).value;
  rows.push({...selected,measurement:decision.measurement});
 }
 const candidates=materialCandidates(rows),photo=await fileRecord(sourcePhoto),preparation=await fileRecord(photoPreparation);
 const nativeRecord=await fileRecord(nativeSource,{packOutput:true}),native=await decodeStableAppearance(await fs.readFile(nativeSource));
 requireThat(native.manifest.version===4,'CONTRACT','Native measurements required for material support');
 const out=path.resolve(outputDir);await noLinks(out,{missing:true});requireThat(within(runtime.writeRoot,out),'CONFIG','Material output escaped job root');
 const code=await tree(path.join(ROOT,'lib/portrait-build'),{skip:['__pycache__']}),worker=await fileRecord(path.join(import.meta.dirname,'python/independent_oral.py'));
 const photographicCode=path.dirname(runtime.sources.photographicQuantizationCore),backend=await fileRecord(runtime.sources.photographicBackend);
 const dependencies=await Promise.all(['flux3_mlx_backend.py','flux3_backend.py'].map(n=>fileRecord(path.join(photographicCode,n))));
 const cache=await readMaterialCache(materialCache,candidates,backend);
 const schedule=materialAcquisitionSchedule(cache.entries,candidates,cachedOnly);
 const identity={...(cachedOnly?{cachedOnly:true}:{}),materialCache:cache.record,policy:ORAL_MATERIAL_POLICY,prompt:ORAL_MATERIAL_PROMPT,photo,preparation,nativeRecord,candidates:candidates.map(c=>({decision:c.decision,measurement:c.measurement,source:c.row.rgb})),code,worker,backend,dependencies,acquisitionHelper:await fileRecord(import.meta.filename),cropHelper:await fileRecord(path.join(import.meta.dirname,'python/dental_crop.py')),cachedSourceUsed};
 if(await exists(out))requireThat(fingerprint((await readJson(path.join(out,'identity.json'))).value)===fingerprint(identity),'CACHE_CORRUPT','Material acquisition changed; choose a new job');
 else{await fs.mkdir(out);await freshJson(path.join(out,'identity.json'),identity);}
 const stateFile=path.join(out,'state.json');
 const state=await exists(stateFile)?(await readJson(stateFile)).value:{schema:'queen.independent-oral-acquisition.v1',status:'running',attempts:[],policy:ORAL_MATERIAL_POLICY,visualAccepted:false};
 const sb=runtime.sandbox,prefix={executable:sb.executable,args:sb.args.map(s=>s.replaceAll('{writeRoot}',runtime.writeRoot).replaceAll('{sandboxProfile}',sb.profile))};
 async function child(executable,args,cwd,timeoutMs=300000){await runChild({executable,args,cwd,prefix,signal,timeoutMs,env:{...runtime.env,PYTHONDONTWRITEBYTECODE:'1',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',TMPDIR:path.join(cwd,'scratch'),TMP:path.join(cwd,'scratch'),TEMP:path.join(cwd,'scratch'),PYTHONPATH:path.join(ROOT,'python')}});}
 for(const previous of state.attempts){
  if(previous.status==='accepted'){const donor=await readOralDonor(previous.donor.path,photo.sha256);requireThat(donor.record.sha256===previous.donor.sha256,'CACHE_CORRUPT','Accepted donor changed');const consumer=(await readJson(previous.consumer.path,{expected:previous.consumer})).value;requireThat(consumer.status==='accepted'&&consumer.donor.sha256===donor.record.sha256&&consumer.nativeSource.sha256===nativeRecord.sha256,'CACHE_CORRUPT','Donor consumer binding differs');return {...previous,attempts:state.attempts,report:stateFile};}
  if(previous.status==='running'){previous.status='interrupted';previous.message='The owning invocation ended before qualification; this attempt is not replayed.';}
 }
 for(let i=state.attempts.length;i<schedule.length;i++){
  cancelled(signal);
  const previous=state.attempts.at(-1);
  const slot=schedule[i],prompt=slot.prompt??ORAL_MATERIAL_PROMPT;
  const {source,seed}=slot,attempt={id:randomUUID(),index:i,status:'running',origin:slot.origin,seed,source:source.row.rgb,prompt,feedback:previous?.failure??null,startedAt:new Date().toISOString()};
  const folder=path.join(out,attempt.id);await fs.mkdir(folder);await fs.mkdir(path.join(folder,'scratch'));state.attempts.push(attempt);await replaceState(stateFile,state);
  const request={output:folder,writeRoot:runtime.writeRoot,photographicCode,backend,measurement:source.measurement,rowId:source.row.id,seed,bits:4,cachedSourceUsed,prompt,evidence:[...dependencies,backend,source.measurement,source.row.rgb,worker,identity.cropHelper]};
  const requestFile=path.join(folder,'request.json');await freshJson(requestFile,request);
  onProgress({stage:'acquireOralMaterials',status:'running',attempt:i+1,maximumNewAttempts:4,cachedCandidates:cache.entries.length,origin:slot.origin,prompt});
  try{
   if(slot.generation){
    await fileRecord(slot.generation.path,{expected:slot.generation});
    await fs.copyFile(slot.generation.path,path.join(folder,'receipt.json'),fs.constants.COPYFILE_EXCL);
    attempt.generation=slot.generation;
   }else{
    requireThat(!cachedOnly,'ORAL_MATERIAL_CACHE_MISS','Cache-only material qualification cannot generate a photograph');
    await child(runtime.executables.pythonFlux,[worker.path,requestFile],folder,0);
    attempt.generation=await fileRecord(path.join(folder,'receipt.json'));
   }
   const generated=(await readJson(attempt.generation.path,{expected:attempt.generation})).value;attempt.image=generated.image;attempt.seconds=generated.seconds;
   onProgress({stage:'acquireOralMaterials',status:slot.origin==='cache'?'image-reused':'image-generated',image:generated.image,prompt:generated.prompt});
   await child(runtime.executables.pythonEyelids,[path.join(ROOT,'lib/portrait-build/python/oral_donor.py'),'--generation',attempt.generation.path,'--photo-preparation',photoPreparation,'--vision',runtime.executables.vision,'--model',runtime.sources.eyelidModel,'--output',path.join(folder,'extraction')],folder);
   const donor=await readOralDonor(path.join(folder,'extraction/donor.json'),photo.sha256);
   const diagnostics=await probeOralDonor({native,donor,directory:folder,runPython:(file,args)=>child(runtime.executables.pythonScientific,[file,...args],folder)});
   const consumer=path.join(folder,'consumer.json');await freshJson(consumer,{status:'accepted',donor:donor.record,diagnostics,nativeSource:nativeRecord,visualAccepted:false});
   attempt.donor=donor.record;attempt.consumer=await fileRecord(consumer);attempt.status='accepted';state.status='complete';
  }catch(error){
   let failure;const failureFile=path.join(folder,'extraction/failure.json');
   if(await exists(failureFile)){const proof=await readJson(failureFile);failure=proof.value;attempt.failure=proof.record;}
   const retryable=Boolean(attempt.image)&&retryableMaterialFailure(error,failure,attempt.generation);
   attempt.status=signal?.aborted?'interrupted':retryable?'rejected':'execution-failed';
   attempt.error={code:failure?.code??error.code??'ORAL_MATERIAL_EXECUTION',message:failure?.message??error.message,details:error.details??null,retryable};
   if(!retryable)state.status='execution-failed';
  }
  attempt.finishedAt=new Date().toISOString();if(!attempt.image&&attempt.status!=='accepted')state.status='execution-failed';await replaceState(stateFile,state);cancelled(signal);
  requireThat(state.status!=='execution-failed','ORAL_MATERIAL_EXECUTION','Oral material execution failed; preserved image and diagnostics, inspect '+folder);
  if(attempt.status==='accepted'){onProgress({stage:'acquireOralMaterials',status:'complete',attempts:state.attempts.length});return {...attempt,attempts:state.attempts,report:stateFile};}
 }
 state.status='quality-exhausted';await replaceState(stateFile,state);
 requireThat(false,'ORAL_MATERIAL_QUALITY',(cachedOnly?'Retained oral photographs failed unchanged qualification; no new inference allowed; inspect ':'Separate oral materials exhausted cached qualifications and four new attempts; inspect ')+stateFile);
}
