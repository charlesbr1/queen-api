import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {parseArgs,isDeepStrictEqual} from 'node:util';
import {fileRecord, readJson, freshJson, noLinks, within, sha} from '../photo-pipeline/lib/files.mjs';
import {currentSourceClient} from './reference-client.mjs';
import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';

const need=(condition,message)=>{if(!condition)throw Error(message);};
async function nativeBuildArchive(build,root){
 need(build.schema==='queen.current-portrait-build.v1'&&build.status==='complete'&&['queen.portrait.runtime.v5','queen.portrait.runtime.v6','queen.portrait.runtime.v7'].includes(build.format),'Completed native runtime build required');
 const archive=build.output;need(archive&&within(root,archive.path),'Native build archive escaped project');await fileRecord(archive.path,{expected:archive,packOutput:true});
 if(build.format==='queen.portrait.runtime.v7'){
  // A body envelope can wrap an older head too. Preserve this capture mode's
  // native oral v5/v6 requirement rather than admitting every v7 head.
  const bytes=await fs.readFile(archive.path);need(sha(bytes)===archive.sha256,'Native build archive changed');
  const c=parseQueenContainerV2(bytes);await verifyQueenContainerDirectoryV2(c);
  need(c.chunks[0]?.kind===K.manifest&&c.chunks[0].logicalByteLength<=8*1024*1024,'Native runtime manifest required');
  const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(c.chunks[0])));
  need(doc.schema==='queen.portrait.runtime'&&doc.version===7&&[5,6].includes(doc.headVersion)&&doc.body?.schema==='queen.body.foundation','Body runtime requires a native v5/v6 head');
 }
 return archive;
}
const defaults={yaw:0,pitch:0,roll:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0};
const limits={yaw:[-1,1],pitch:[-1,1],roll:[-1,1],jawOpen:[0,1],blink:[0,1],speechOpening:[-.16,1],speechWidth:[-1,1],eyeHorizontal:[-1,1],eyeVertical:[-1,1],speechTongueTip:[0,1],speechLabiodental:[0,1],speechContact:[0,1],speechJaw:[0,1]};
const speechLimits={width:[-1,1],cornerY:[-1,1],opening:[-.16,1],stretchY:[0,1],closure:[0,1],labiodental:[0,1],tongueTip:[0,1],jawOpening:[0,1],labialRounding:[0,1]};
export function nativePoseRuntimeInput(job){return job.api==='semantic'?{api:['setHeadMotionState','setSpeechPose'],headMotion:job.headMotion,speechPose:job.speechPose}:{api:['setControls'],controls:job.controls};}
/** Semantic head channels3/4 are final rig yaw/pitch degree deltas, not the
 * normalized calibrated fractions accepted by setControls. The public adapter
 * maps yaw=-head[3]/yawLimit and pitch=head[4]/pitchLimit. No conversion occurs
 * in this harness: every complete19-channel argument is explicit and retained. */
export function applyNativePoseJob(player,job){if(job.api==='semantic'){player.setHeadMotionState(new Float64Array(job.headMotion));player.setSpeechPose({...job.speechPose});}else player.setControls(job.controls);}
export function validateNativePoseDiagnostics(job,diagnostics){
 if(job.api!=='semantic')return;
 need(diagnostics?.speechArticulation!==null&&typeof diagnostics?.speechArticulation==='object','Semantic public API diagnostics required');
 for(const key of['yaw','pitch'])need(diagnostics?.motion?.controls?.[key]===job.expectedNormalizedHead[key],'Semantic head units or angle differ: '+key);
 for(const[key,value]of Object.entries(job.expectedArticulation))need(diagnostics.speechArticulation[key]===value,'Semantic articulation differs: '+key);
}
export function validateNativePosePlan(plan){
 need(plan?.schema==='queen.public-native-pose-plan.v1'&&Array.isArray(plan.jobs)&&plan.jobs.length>0&&plan.jobs.length<=96,'Bounded explicit public pose plan required');
 const ids=new Set();
 for(const job of plan.jobs){
  need(/^[a-z0-9][a-z0-9-]{0,100}$/.test(job.id)&&!ids.has(job.id),'Unique portable pose ID required');ids.add(job.id);
  if(job.api==='semantic'){
   need(job.controls===undefined&&Array.isArray(job.headMotion)&&job.headMotion.length===19&&job.headMotion.every(v=>Number.isFinite(v)&&Math.abs(v)<=80),'Semantic jobs require a complete bounded19-channel head vector and no raw controls');
   need(job.expectedNormalizedHead&&Object.keys(job.expectedNormalizedHead).sort().join(',')==='pitch,yaw'&&Object.values(job.expectedNormalizedHead).every(v=>Number.isFinite(v)&&Math.abs(v)<=1),'Explicit expected normalized semantic head required');
   const p=job.speechPose;need(p&&typeof p.rest==='boolean'&&['idle','speaking'].includes(p.activity)&&['static','timeline'].includes(p.source)&&['width','cornerY','opening','stretchY','closure'].every(k=>typeof p[k]==='number'),'Complete explicit public speech pose required');
   for(const[key,value]of Object.entries(p)){if(['rest','activity','source'].includes(key))continue;need(speechLimits[key]&&Number.isFinite(value)&&value>=speechLimits[key][0]&&value<=speechLimits[key][1],'Unsupported or out-of-domain semantic speech field: '+key);}
   need(job.expectedArticulation&&Object.keys(job.expectedArticulation).length>0&&Object.entries(job.expectedArticulation).every(([k,v])=>['speechOpening','speechWidth','mouthCorner','mouthStretch'].includes(k)&&Number.isFinite(v)&&Math.abs(v)<=1),'Explicit expected semantic articulation required');
   continue;
  }
  need(job.api===undefined||job.api==='setControls','Unknown public pose API');
  need(job.controls&&Object.keys(job.controls).length>0,'Explicit controls required');
  for(const [key,value]of Object.entries(job.controls))need(limits[key]&&Number.isFinite(value)&&value>=limits[key][0]&&value<=limits[key][1],'Unsupported or out-of-domain public control: '+key);
 }
 return plan.jobs.map(job=>job.api==='semantic'?{...job,headMotion:[...job.headMotion],speechPose:{...job.speechPose}}:{...job,controls:{...defaults,...job.controls}});
}

export async function loadNativePoseCapture(root,runPath,planPath,candidateBindingPath){
 root=path.resolve(root);const run=await readJson(path.resolve(runPath)),plan=await readJson(path.resolve(planPath));
 const checked=async(record,packOutput=false)=>{need(within(root,record.path),'Capture source escaped the declared project');return fileRecord(record.path,{expected:record,packOutput});};
 await checked(run.record);await checked(plan.record);
 const s=run.value;need(s.schema==='queen.autonomy-review-run.v1'&&s.finished===true&&s.tasks.length===1,'One completed source review required');
 const task=s.tasks[0],baselineClient=task.reader==='candidate'?s.candidateBinding.client:s.client;let archive=s.evaluatedResult?.archive,client=baselineClient,candidateBinding=null;
 if(!archive){
  need(task.reader==='reference'&&task.kind==='reference-only'&&task.key==='reference-'+task.subject,'Explicit historical reference task required');
  const catalogue=await readJson(path.join(root,'content/queen/portraits/catalogue.json'));
  const matches=catalogue.value.portraits.filter(p=>p.subject===task.subject&&p.sha256===task.sha256);
  need(matches.length===1,'Historical reference archive no longer matches its catalogue');
  const record=matches[0],file=path.resolve(root,record.file);
  need(within(root,file),'Historical reference archive escaped project');
  archive=await fileRecord(file,{expected:record,packOutput:true});
 }
 need(task.sha256===archive.sha256&&task.clientSha256===baselineClient.sha256,'Public archive/reader binding differs');
 await checked(baselineClient);
 if(candidateBindingPath){const candidate=await readJson(path.resolve(candidateBindingPath));await checked(candidate.record);const v=candidate.value;need(v.schema==='queen.public-reader-ablation.v1'&&v.diagnosticOnly===true&&v.source?.sha256===baselineClient.sha256&&v.source?.path===baselineClient.path&&v.reader?.sha256!==baselineClient.sha256&&Array.isArray(v.edits)&&v.edits.length>0,'Explicit diagnostic reader ablation binding required');await checked(v.source);await checked(v.reader);let expected=await fs.readFile(v.source.path,'utf8');for(const edit of v.edits){need(typeof edit.from==='string'&&edit.from.length>0&&typeof edit.to==='string'&&typeof edit.reason==='string'&&expected.split(edit.from).length===2,'Each declared diagnostic source edit must have exactly one hook');expected=expected.replace(edit.from,edit.to);}need(expected===await fs.readFile(v.reader.path,'utf8'),'Diagnostic reader differs outside declared source edits');client=v.reader;candidateBinding={...candidate.record,sourceClient:baselineClient,diagnosticOnly:true};}
 await checked(archive,true);await checked(client);
 return {sourceReview:run.record,sourcePlan:plan.record,archive,client,baselineClient,candidateBinding,jobs:validateNativePosePlan(plan.value),canvas:[768,768],crops:[{id:'oral',rect:[275,480,205,150]},{id:'wide',rect:[220,430,330,260]},{id:'left',rect:[220,430,165,260]},{id:'right',rect:[385,430,165,260]}],visualAccepted:false,productionAccepted:false};
}

/** A completed native assembly can be reviewed before any capture run exists.
 * Its source receipt is retained distinctly from a completed visual review. */
export async function loadNativeBuildPoseCapture(root,buildPath,clientPath,planPath,sourceBindingPath,candidateBindingPath){
 root=path.resolve(root);const build=await readJson(path.resolve(buildPath),{limit:16*1024*1024}),plan=await readJson(path.resolve(planPath));
 for(const record of[build.record,plan.record])need(within(root,record.path),'Capture source escaped the declared project');
 const archive=await nativeBuildArchive(build.value,root);
 need(typeof clientPath==='string'&&within(root,path.resolve(clientPath)),'Explicit local native reader required');
 const sourceProof=await currentSourceClient({referenceRoot:root,sourceBinding:sourceBindingPath,clientPath}),baselineClient=sourceProof.client;let client=baselineClient,candidateBinding=null;
 if(candidateBindingPath){
  const loaded=await readJson(path.resolve(candidateBindingPath)),v=loaded.value;
  need(within(root,loaded.record.path)&&v.schema==='queen.public-reader-ablation.v1'&&v.diagnosticOnly===true&&v.source?.path===baselineClient.path&&v.source?.sha256===baselineClient.sha256&&Array.isArray(v.edits)&&v.edits.length>0,'Explicit diagnostic reader ablation binding required');
  for(const r of[v.source,v.reader]){need(within(root,r.path),'Diagnostic source escaped project');await fileRecord(r.path,{expected:r});}
  let code=await fs.readFile(baselineClient.path,'utf8');for(const edit of v.edits){need(typeof edit.from==='string'&&edit.from.length>0&&typeof edit.to==='string'&&typeof edit.reason==='string'&&code.split(edit.from).length===2,'Each declared diagnostic source edit must have exactly one hook');code=code.replace(edit.from,edit.to);}
  need(code===await fs.readFile(v.reader.path,'utf8'),'Diagnostic reader differs outside declared source edits');client=v.reader;candidateBinding={...loaded.record,sourceClient:baselineClient,diagnosticOnly:true};
 }
 return{sourceReview:null,sourceBuild:build.record,sourcePlan:plan.record,archive,client,baselineClient,candidateBinding,sourceClientBinding:sourceProof.sourceBinding,sourceClientModules:sourceProof.modules,currentSource:true,jobs:validateNativePosePlan(plan.value),canvas:[768,768],crops:[{id:'oral',rect:[275,480,205,150]},{id:'wide',rect:[220,430,330,260]},{id:'left',rect:[220,430,165,260]},{id:'right',rect:[385,430,165,260]}],visualAccepted:false,productionAccepted:false};
}

/** Revisit an immutable, completed native capture after workspace sources have
 * moved on. Its frozen reader is historical evidence, never current-source
 * proof. A result and binding are both mandatory; no review-run is invented. */
export async function loadHistoricalNativePoseCapture(root,bindingPath,resultPath,planPath,candidateBindingPath){
 root=path.resolve(root);
 const binding=await readJson(path.resolve(bindingPath),{limit:16*1024*1024}),result=await readJson(path.resolve(resultPath),{limit:16*1024*1024}),plan=await readJson(path.resolve(planPath));
 const verified=new Map(),checked=async(record,packOutput=false)=>{
  need(record&&path.isAbsolute(record.path??'')&&within(root,record.path),'Historical capture source escaped the declared project');
  const key=JSON.stringify(record);if(!verified.has(key))verified.set(key,await fileRecord(record.path,{expected:record,packOutput}));return verified.get(key);
 };
 for(const record of[binding.record,result.record,plan.record])await checked(record);
 need(path.dirname(binding.record.path)===path.dirname(result.record.path),'Historical binding and result must belong to the same native capture');
 const b=binding.value,r=result.value;
 need(b.schema==='queen.public-native-pose-capture.v1'&&b.newPublicCapture===true&&b.mediaTranscoded===false&&b.candidateBinding===null&&isDeepStrictEqual(b.client,b.baselineClient),'A non-ablation public native capture binding is required');
 need(r.complete===true&&r.visualAccepted===false&&r.productionAccepted===false&&Array.isArray(r.captures)&&Array.isArray(b.jobs)&&r.captures.length===b.jobs.length&&b.jobs.length>0,'A complete historical native capture result is required');
 need(isDeepStrictEqual(b.canvas,[768,768])&&Array.isArray(b.crops)&&b.crops.length>0,'Historical native canvas and crops required');
 await checked(b.sourcePlan);const oldPlan=await readJson(b.sourcePlan.path,{expected:b.sourcePlan});
 // Bind the serialized plan: JSON capture records represent -0 as 0.
 // Validation still checks every control before this lossless JSON comparison.
 need(isDeepStrictEqual(JSON.parse(JSON.stringify(validateNativePosePlan(oldPlan.value))),b.jobs),'Historical jobs differ from their retained source plan');
 await checked(b.archive,true);await checked(b.client);await checked(b.tool);await checked(b.bundle?.javascript);await checked(b.bundle?.entry);
 for(const dep of b.bundle?.dependencies??[])await checked(dep);
 if(b.installedSnapshot===true){
  need(b.sourceBuild===null&&b.sourceReview===null,'Installed historical snapshot cannot invent a build receipt');
  const {decodeRuntimePortrait}=await import('../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs');
  const decoded=await decodeRuntimePortrait(await fs.readFile(b.archive.path));
  need([5,6].includes(decoded.manifest.headVersion??decoded.manifest.version),'Historical installed snapshot requires a decoded native head');
 }else{
  need(b.sourceBuild,'Historical native capture requires its completed source build receipt');
  await checked(b.sourceBuild);const build=await readJson(b.sourceBuild.path,{expected:b.sourceBuild,limit:16*1024*1024});
  need(build.value.schema==='queen.current-portrait-build.v1'&&build.value.status==='complete'&&isDeepStrictEqual(build.value.output,b.archive),'Historical archive differs from its completed native build');
 }
 const captures=[];
 for(const[i,s]of r.captures.entries()){
  need(s.schema==='queen.public-native-pose-snapshot.v1'&&isDeepStrictEqual(s.job,b.jobs[i])&&s.visualAccepted===false&&s.productionAccepted===false,'Historical snapshot job or order differs');
  for(const key of['archive','client','baselineClient','sourceBuild','candidateBinding','bundle'])need(isDeepStrictEqual(s[key],b[key]),'Historical snapshot binding differs: '+key);
  need(/^[a-f0-9]{64}$/.test(s.rgbaSha256??''),'Historical RGBA declaration missing');
  const snapshot=await readJson(path.join(path.dirname(binding.record.path),s.job.id+'.json'),{limit:16*1024*1024});await checked(snapshot.record);
  need(isDeepStrictEqual(snapshot.value,s),'Historical snapshot JSON differs from the complete result');
  const image=await checked(s.image),pixels=await fs.readFile(image.path);
  need(pixels.length>100&&pixels.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&pixels.readUInt32BE(16)===768&&pixels.readUInt32BE(20)===768,'Historical full PNG dimensions differ');
  need(Array.isArray(s.crops)&&s.crops.length===b.crops.length,'Historical crop coverage differs');
  const crops=[];
  for(const[cropIndex,crop]of s.crops.entries()){
   need(isDeepStrictEqual({id:crop.id,rect:crop.rect},b.crops[cropIndex]),'Historical crop declaration differs');
   const record=await checked(crop.image),bytes=await fs.readFile(record.path);
   need(bytes.length>100&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(16)===crop.rect[2]&&bytes.readUInt32BE(20)===crop.rect[3],'Historical crop PNG dimensions differ');crops.push(record);
  }
  captures.push({id:s.job.id,snapshot:snapshot.record,image,crops,rgbaSha256:s.rgbaSha256});
 }
 let client=b.client,candidateBinding=null;
 if(candidateBindingPath){
  const candidate=await readJson(path.resolve(candidateBindingPath));await checked(candidate.record);const v=candidate.value;
  need(v.schema==='queen.public-reader-ablation.v1'&&v.diagnosticOnly===true&&isDeepStrictEqual(v.source,b.client)&&v.reader?.sha256!==b.client.sha256&&Array.isArray(v.edits)&&v.edits.length>0,'Explicit historical diagnostic reader ablation binding required');
  await checked(v.reader);let code=await fs.readFile(b.client.path,'utf8');
  for(const edit of v.edits){need(typeof edit.from==='string'&&edit.from.length>0&&typeof edit.to==='string'&&typeof edit.reason==='string'&&code.split(edit.from).length===2,'Each declared diagnostic source edit must have exactly one hook');code=code.replace(edit.from,edit.to);}
  need(code===await fs.readFile(v.reader.path,'utf8'),'Diagnostic reader differs outside declared source edits');client=v.reader;candidateBinding={...candidate.record,sourceClient:b.client,diagnosticOnly:true};
 }
 await fileRecord(binding.record.path,{expected:binding.record});await fileRecord(result.record.path,{expected:result.record});
 return{sourceReview:null,sourceBuild:b.sourceBuild,sourcePlan:plan.record,archive:b.archive,client,baselineClient:b.client,candidateBinding,historicalSource:true,currentSource:false,
  historicalCapture:{binding:binding.record,result:result.record,verifiedSnapshots:captures.length},historicalCaptureVerification:{captures,pngHashesVerified:true,rgbaIndependentlyDecoded:false,workspaceModuleGraphClaimedCurrent:false},
  jobs:validateNativePosePlan(plan.value),canvas:b.canvas,crops:b.crops,visualAccepted:false,productionAccepted:false};
}

/** Compare new native data with a reader that has actually rendered before.
 * Concurrent SDK edits do not make that retained reader current-source proof.
 * Its complete prior capture and the new build are verified independently. */
export async function loadNativeBuildWithHistoricalReader(root,buildPath,bindingPath,resultPath,planPath,candidateBindingPath){
 const historical=await loadHistoricalNativePoseCapture(root,bindingPath,resultPath,planPath,candidateBindingPath);
 const build=await readJson(path.resolve(buildPath),{limit:16*1024*1024});
 need(within(path.resolve(root),build.record.path),'Capture build escaped the declared project');
 const archive=await nativeBuildArchive(build.value,path.resolve(root));
 return {...historical,sourceBuild:build.record,archive,historicalReaderBuild:{sourceBuild:historical.sourceBuild,archive:historical.archive},currentSource:false};
}

export const nativePoseHtml=`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Queen · poses publiques natives</title><style>body{background:#24212b;color:#fff;font:16px system-ui;margin:20px}button{font:inherit;padding:10px}canvas{display:block;width:min(768px,90vw);height:auto;background:#7a7a7a}pre{white-space:pre-wrap}</style><h1>Queen · capture ciblée des poses publiques</h1><button id="capture">Capturer le plan déclaré</button><p id="status">Prêt</p><canvas width="768" height="768"></canvas><pre id="result"></pre><script type="module" src="/app.js"></script></html>`;

export const nativePoseJavascript=String.raw`import{QueensStablePortrait}from'queen-native-client';
const applyNativePoseJob=${applyNativePoseJob.toString()},nativePoseRuntimeInput=${nativePoseRuntimeInput.toString()};
const button=document.querySelector('#capture'),status=document.querySelector('#status'),canvas=document.querySelector('canvas'),sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
button.onclick=async()=>{button.disabled=true;let player;try{const c=await(await fetch('/config')).json(),bytes=await(await fetch('/archive')).arrayBuffer();if(await sha(bytes)!==c.archive.sha256)throw Error('Archive binding differs');player=await QueensStablePortrait.load(canvas,bytes);player.resize(768,768);const read=document.createElement('canvas');read.width=read.height=768;const ctx=read.getContext('2d',{willReadFrequently:true});let count=0;for(const job of c.jobs){status.textContent='Capture '+(count+1)+'/'+c.jobs.length+' · '+job.id;const controlsStartedMs=performance.now();applyNativePoseJob(player,job);const controlsAppliedMs=performance.now();player.render();const renderReturnedMs=performance.now();ctx.clearRect(0,0,768,768);ctx.drawImage(canvas,0,0);const rgbaSha256=await sha(ctx.getImageData(0,0,768,768).data);const crops=[];for(const crop of c.crops){const target=document.createElement('canvas');const[x,y,w,h]=crop.rect;target.width=w;target.height=h;target.getContext('2d').drawImage(read,x,y,w,h,0,0,w,h);crops.push({id:crop.id,rect:crop.rect,png:target.toDataURL('image/png')});}const response=await fetch('/snapshot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:c.token,id:job.id,controls:job.controls,...(job.api==='semantic'?{semanticInput:nativePoseRuntimeInput(job)}:{}),rgbaSha256,png:read.toDataURL('image/png'),crops,timing:{controlsStartedMs,controlsAppliedMs,renderReturnedMs},diagnostics:player.diagnostics})});if(!response.ok)throw Error(await response.text());count++;await new Promise(requestAnimationFrame);}status.textContent='Terminé · '+count+' poses natives · acceptation visuelle ouverte';document.querySelector('#result').textContent=JSON.stringify({count,archive:c.archive.sha256,client:c.client.sha256,visualAccepted:false,productionAccepted:false},null,2);}catch(e){status.textContent='Refus : '+e.message;}finally{await player?.dispose();}};`;

/** Review an installed archive snapshot without claiming its old build receipt
 * still describes later style/body or source repairs. Decode the actual file. */
export async function loadInstalledNativePoseCapture(root,archivePath,clientPath,planPath,sourceBindingPath,candidateBindingPath){
 root=path.resolve(root);archivePath=path.resolve(archivePath);
 need(within(root,archivePath),'Installed snapshot escaped project');
 const archive=await fileRecord(archivePath,{packOutput:true});
 const {decodeRuntimePortrait}=await import('../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs');
 const decoded=await decodeRuntimePortrait(await fs.readFile(archivePath));
 need([5,6].includes(decoded.manifest.headVersion??decoded.manifest.version),'Native oral archive required');
 const plan=await readJson(path.resolve(planPath));need(within(root,plan.record.path),'Pose plan escaped project');
 const proof=await currentSourceClient({referenceRoot:root,sourceBinding:sourceBindingPath,clientPath});
 const baselineClient=proof.client;let client=baselineClient,candidateBinding=null;
 if(candidateBindingPath){
  const loaded=await readJson(path.resolve(candidateBindingPath)),v=loaded.value;
  need(within(root,loaded.record.path)&&v.schema==='queen.public-reader-ablation.v1'&&v.diagnosticOnly===true&&v.source?.path===baselineClient.path&&v.source?.sha256===baselineClient.sha256&&Array.isArray(v.edits)&&v.edits.length>0,'Explicit diagnostic reader ablation binding required');
  for(const r of[v.source,v.reader]){need(within(root,r.path),'Diagnostic source escaped project');await fileRecord(r.path,{expected:r});}
  let code=await fs.readFile(baselineClient.path,'utf8');for(const edit of v.edits){need(typeof edit.from==='string'&&edit.from.length>0&&typeof edit.to==='string'&&typeof edit.reason==='string'&&code.split(edit.from).length===2,'Each declared diagnostic source edit must have exactly one hook');code=code.replace(edit.from,edit.to);}
  need(code===await fs.readFile(v.reader.path,'utf8'),'Diagnostic reader differs outside declared source edits');client=v.reader;candidateBinding={...loaded.record,sourceClient:baselineClient,diagnosticOnly:true};
 }
 return{sourceReview:null,sourceBuild:null,installedSnapshot:true,sourcePlan:plan.record,archive,client,baselineClient,candidateBinding,sourceClientBinding:proof.sourceBinding,sourceClientModules:proof.modules,currentSource:true,jobs:validateNativePosePlan(plan.value),canvas:[768,768],crops:[{id:'oral',rect:[275,480,205,150]},{id:'wide',rect:[220,430,330,260]},{id:'left',rect:[220,430,165,260]},{id:'right',rect:[385,430,165,260]}],visualAccepted:false,productionAccepted:false};
}
export async function serveNativePoseCapture({root,archivePath,runPath,planPath,candidateBindingPath,buildPath,clientPath,sourceBindingPath,historicalCaptureBindingPath,historicalCaptureResultPath,outputDir,port=60930}){
 const historical=Boolean(historicalCaptureBindingPath||historicalCaptureResultPath);
 need([Boolean(archivePath),Boolean(runPath),Boolean(buildPath)&&!historical,historical].filter(Boolean).length===1,'Exactly one native build, source review or historical native capture required');
 if(historical)need(historicalCaptureBindingPath&&historicalCaptureResultPath&&!clientPath&&!sourceBindingPath,'Historical mode requires both capture records and excludes current-source reader arguments');
 const selected=archivePath?await loadInstalledNativePoseCapture(root,archivePath,clientPath,planPath,sourceBindingPath,candidateBindingPath):historical?(buildPath?await loadNativeBuildWithHistoricalReader(root,buildPath,historicalCaptureBindingPath,historicalCaptureResultPath,planPath,candidateBindingPath):await loadHistoricalNativePoseCapture(root,historicalCaptureBindingPath,historicalCaptureResultPath,planPath,candidateBindingPath)):buildPath?await loadNativeBuildPoseCapture(root,buildPath,clientPath,planPath,sourceBindingPath,candidateBindingPath):await loadNativePoseCapture(root,runPath,planPath,candidateBindingPath),out=path.resolve(outputDir);await noLinks(out,{missing:true});await fs.mkdir(out,{recursive:false});
 const snapshot=path.join(out,'native-pose-capture.mjs');await fs.copyFile(import.meta.filename,snapshot,fs.constants.COPYFILE_EXCL);
 // The retained client has declared workspace imports. Bundle the frozen client
 // and bind every resolved dependency, as the ordinary public review does.
 const {build}=createRequire(path.join(path.resolve(root),'package.json'))('esbuild');
 const built=await build({stdin:{contents:nativePoseJavascript,sourcefile:'native-pose-entry.mjs',resolveDir:path.resolve(root)},bundle:true,format:'esm',platform:'browser',nodePaths:[path.join(path.resolve(root),'node_modules')],alias:{'queen-native-client':selected.client.path},metafile:true,write:false});
 const javascript=built.outputFiles[0].contents;await fs.writeFile(path.join(out,'app.js'),javascript,{flag:'wx'});await fs.writeFile(path.join(out,'entry.mjs'),nativePoseJavascript,{flag:'wx'});
 const dependencies=[];for(const input of Object.keys(built.metafile.inputs)){if(input==='native-pose-entry.mjs')continue;dependencies.push(await fileRecord(path.resolve(input)));}
 const bundle={javascript:await fileRecord(path.join(out,'app.js')),entry:await fileRecord(path.join(out,'entry.mjs')),dependencies};
 const config={...selected,bundle,token:randomUUID()},binding={schema:'queen.public-native-pose-capture.v1',...selected,bundle,tool:await fileRecord(snapshot),sourceTool:await fileRecord(import.meta.filename),newPublicCapture:true,mediaTranscoded:false};
 await freshJson(path.join(out,'binding.json'),binding);
 const jobs=new Map(config.jobs.map(j=>[j.id,j])),receipts=new Map();let actualPort;
 const server=http.createServer(async(req,res)=>{try{
  const origin='http://127.0.0.1:'+actualPort;need(req.headers.host==='127.0.0.1:'+actualPort,'Local host required');const route=new URL(req.url,origin).pathname;res.setHeader('Cache-Control','no-store');
  if(req.method==='POST'&&route==='/snapshot'){
   need(req.headers.origin===origin,'Same-origin capture required');let raw='';for await(const chunk of req){raw+=chunk;need(raw.length<=12*1024*1024,'Bounded capture payload required');}
   const v=JSON.parse(raw),job=jobs.get(v.id);need(v.token===config.token&&job&&!receipts.has(v.id),'Fresh declared pose required');need(job.api==='semantic'?v.controls===undefined&&JSON.stringify(v.semanticInput)===JSON.stringify(nativePoseRuntimeInput(job)):v.semanticInput===undefined&&JSON.stringify(v.controls)===JSON.stringify(job.controls),'Declared public pose API inputs differ');validateNativePoseDiagnostics(job,v.diagnostics);
   need(/^[a-f0-9]{64}$/.test(v.rgbaSha256),'RGBA digest required');const timing=v.timing;need(timing&&['controlsStartedMs','controlsAppliedMs','renderReturnedMs'].every(k=>Number.isFinite(timing[k]))&&timing.controlsAppliedMs>=timing.controlsStartedMs&&timing.renderReturnedMs>=timing.controlsAppliedMs,'Monotonic public render timing required');
   const save=async(name,data,w,h)=>{need(data?.startsWith('data:image/png;base64,'),'Native PNG required');const bytes=Buffer.from(data.slice(22),'base64');need(bytes.length>100&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(16)===w&&bytes.readUInt32BE(20)===h,'Native PNG dimensions differ');const file=path.join(out,name);await fs.writeFile(file,bytes,{flag:'wx'});return fileRecord(file);};
   need(Array.isArray(v.crops)&&v.crops.length===config.crops.length,'All declared native crops required');
   const image=await save(job.id+'.png',v.png,768,768),crops=[];
   for(const crop of config.crops){const value=v.crops.find(t=>t.id===crop.id);need(value&&JSON.stringify(value.rect)===JSON.stringify(crop.rect),'Crop differs');crops.push({...crop,image:await save(job.id+'-'+crop.id+'.png',value.png,crop.rect[2],crop.rect[3])});}
   const receipt={schema:'queen.public-native-pose-snapshot.v1',job,sourceReview:config.sourceReview,sourceBuild:config.sourceBuild??null,archive:config.archive,client:config.client,baselineClient:config.baselineClient,candidateBinding:config.candidateBinding,...(config.historicalSource?{historicalSource:true,currentSource:false,historicalCapture:config.historicalCapture}:{}),bundle,image,crops,rgbaSha256:v.rgbaSha256,timing,diagnostics:v.diagnostics,...(job.api==='semantic'?{semanticInput:nativePoseRuntimeInput(job),inputTimingScope:'setHeadMotionState then setSpeechPose; no intervening render'}:{}),visualAccepted:false,productionAccepted:false};
   await freshJson(path.join(out,job.id+'.json'),receipt);receipts.set(job.id,receipt);if(receipts.size===jobs.size)await freshJson(path.join(out,'result.json'),{complete:true,captures:[...receipts.values()],visualAccepted:false,productionAccepted:false});res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({id:job.id,image,complete:receipts.size===jobs.size}));
  }
  need(req.method==='GET','Unsupported capture request');
  if(route==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(nativePoseHtml);}
  if(route==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(javascript);}
  if(route==='/config'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(config));}
  if(route==='/state'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({captured:receipts.size,total:jobs.size,complete:receipts.size===jobs.size}));}
  const record=route==='/archive'?config.archive:route==='/client.js'?config.client:null;need(record,'Unknown capture source');await fileRecord(record.path,{expected:record,packOutput:route==='/archive'});res.setHeader('Content-Type',route==='/archive'?'application/octet-stream':'text/javascript');return res.end(await fs.readFile(record.path));
 }catch(error){res.writeHead(400,{'Content-Type':'text/plain'});res.end(error.message);}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});actualPort=server.address().port;
 await freshJson(path.join(out,'server.json'),{url:'http://127.0.0.1:'+actualPort+'/',poses:jobs.size});return{server,url:'http://127.0.0.1:'+actualPort+'/',poses:jobs.size,out};
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){const {values:o}=parseArgs({options:Object.fromEntries(['reference-root','source-run','source-build','client','client-source-binding','historical-capture-binding','historical-capture-result','pose-plan','candidate-binding','output-dir','port'].map(k=>[k,{type:'string'}]))});need(o['reference-root']&&(o['source-run']||o['source-build']||o['historical-capture-binding']||o['historical-capture-result'])&&o['pose-plan']&&o['output-dir'],'Explicit source review, pose plan and fresh output required');const r=await serveNativePoseCapture({root:o['reference-root'],runPath:o['source-run'],buildPath:o['source-build'],clientPath:o.client,sourceBindingPath:o['client-source-binding'],historicalCaptureBindingPath:o['historical-capture-binding'],historicalCaptureResultPath:o['historical-capture-result'],planPath:o['pose-plan'],candidateBindingPath:o['candidate-binding'],outputDir:o['output-dir'],port:Number(o.port??60930)});console.log(JSON.stringify({url:r.url,poses:r.poses,out:r.out}));}
