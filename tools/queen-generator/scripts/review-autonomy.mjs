#!/usr/bin/env node
/** Local CUA-driven evaluation. One start runs the fresh generator then renders
 * its output automatically. References are served for comparison only. */
import {reviewReaderKey} from '../lib/portrait-review/reader-selection.mjs';
import {requireCaptureReady} from '../lib/portrait-review/capture-queue.mjs';
import {sendRecording} from '../lib/portrait-review/media-response.mjs';
import {reviewTimeoutMilliseconds} from '../lib/photo-pipeline/lib/execution-budgets.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';
import {randomUUID} from 'node:crypto';import {parseArgs} from 'node:util';import {createRequire} from 'node:module';
import {fileRecord,freshJson,replaceState,sha,noLinks} from '../lib/photo-pipeline/lib/files.mjs';
import {loadLocalManifest} from '../lib/photo-pipeline/index.mjs';
import {generationEvidenceKind} from '../lib/portrait-build/quality-summary.mjs';
import {generatePortrait} from '../lib/portrait-build/generate.mjs';
import {progressJournal} from '../lib/portrait-build/progress-journal.mjs';
import {completedPortraitResult,completedPortraitBuild,reviewMode} from '../lib/portrait-review/completed-result.mjs';
import {bindReferenceClient} from '../lib/portrait-review/reference-client.mjs';
import {validateMotionVideo} from '../lib/portrait-review/motion-video.mjs';
import {validateDictionVideo} from '../lib/portrait-review/diction-video.mjs';
import {portraitReviewPlan,validateRenderReport} from '../lib/portrait-review/plan.mjs';
import {archiveArticulationResponse} from '../lib/portrait-review/archive-articulation.mjs';
import {loadReviewPhrases} from '../lib/portrait-review/review-phrases.mjs';
import {dictionCapturePolicy} from '../lib/portrait-review/record-diction.mjs';
import {motionCapturePolicy,validateMotionCaptureDeclaration} from '../lib/portrait-review/record-motion.mjs';
const {values:o}=parseArgs({options:{...Object.fromEntries(['reference-root','reference-client','candidate-client','current-source-client','output-dir','manifest','photo','subject','subjects','port','evaluate-result','evaluate-build','timeout-ms','diction-catalogue','phrases','diction-fps','diction-codec','diction-bitrate','motion-fps','motion-codec','motion-bitrate'].map(k=>[k,{type:'string'}])),'historical-build':{type:'boolean'},'review-only':{type:'boolean'},'candidate-only':{type:'boolean'},'diction-only':{type:'boolean'},'diction-video':{type:'boolean'},'motion-video':{type:'boolean'},help:{type:'boolean'}}});
if(o.help){console.log('review-autonomy --reference-root REPO --output-dir NEW [--review-only | --evaluate-result RESULT.json | --evaluate-build COMPILED/receipt.json | --manifest LOCAL --photo ORIGINAL --subject ID] [--reference-client DESCRIPTOR.json] [--current-source-client BUNDLE-GRAPH.json | --historical-build --candidate-client DESCRIPTOR.json] [--subjects comma,list | --candidate-only] [--diction-video] [--motion-video] [--diction-catalogue CORPUS.json] [--diction-only --phrases comma,list] [--diction-fps 30|60 --diction-codec auto|vp8|vp9 --diction-bitrate BITS] [--motion-fps 30|60 --motion-codec auto|vp8|vp9 --motion-bitrate BITS] [--timeout-ms MILLISECONDS] [--port 0]');process.exit(0);}
if(!o['reference-root']||!o['output-dir'])throw Error('Explicit reference root and new review output required');
const timeoutMs=reviewTimeoutMilliseconds(o['timeout-ms']);
const dictionPolicy=dictionCapturePolicy(Number(o['diction-fps']??30),o['diction-bitrate']===undefined?undefined:Number(o['diction-bitrate'])),dictionCodec=o['diction-codec']??'auto';
if(!['auto','vp8','vp9'].includes(dictionCodec))throw Error('Unknown diction capture codec');
const motionPolicy=motionCapturePolicy(Number(o['motion-fps']??30),o['motion-bitrate']===undefined?undefined:Number(o['motion-bitrate'])),motionCodec=o['motion-codec']??'auto';
if(!['auto','vp8','vp9'].includes(motionCodec))throw Error('Unknown motion capture codec');
const mode=reviewMode(o),evaluated=o['evaluate-result']?await completedPortraitResult(path.resolve(o['evaluate-result'])):o['evaluate-build']?await completedPortraitBuild(path.resolve(o['evaluate-build'])):null;
if(o['historical-build']&&(!evaluated||(!o['candidate-client']&&!o['reference-client'])||o['current-source-client']))throw Error('Historical build review requires an explicit frozen reader descriptor');
if(mode!=='reference-evaluation'&&!o['historical-build']&&!o['current-source-client'])throw Error('Current build review requires --current-source-client bundle/module binding; historical builds require --historical-build and an explicit frozen descriptor');
if(o['current-source-client']&&o['candidate-client'])throw Error('Choose current source binding or historical candidate descriptor');
if(o['candidate-only']&&(!evaluated||o.subjects))throw Error('Candidate-only review requires one completed candidate and no reference subset');
if(o['diction-only']&&(!o['candidate-only']||!o['diction-video']||o['motion-video']))throw Error('Diction-only retry requires one evaluated candidate, diction video and no motion');
if(o.phrases&&!o['diction-only'])throw Error('Phrase selection is reserved for an explicitly scoped diction-only retry');
const root=path.resolve(o['reference-root']),out=path.resolve(o['output-dir']);await noLinks(out,{missing:true});await fs.mkdir(out,{recursive:false,mode:0o700});
const runId=randomUUID(),token=randomUUID(),files=new Map(),frameProofs=new Map(),tasks=[],controller=new AbortController();
const clientBinding=await bindReferenceClient({referenceRoot:root,descriptor:o['reference-client']?path.resolve(o['reference-client']):undefined,outputDir:out}),client=clientBinding.client;
let candidateBinding=clientBinding;
if(o['candidate-client']||o['current-source-client']){
 const candidateRoot=path.join(out,'candidate-reader');await fs.mkdir(candidateRoot);
 candidateBinding=await bindReferenceClient({referenceRoot:root,...(o['current-source-client']?{currentSource:true,sourceBinding:path.resolve(o['current-source-client'])}:{descriptor:path.resolve(o['candidate-client'])}),outputDir:candidateRoot});
 if(candidateBinding.speech&&candidateBinding.speech.sha256!==clientBinding.speech?.sha256)
  throw Error('Candidate and reference must share the same bound speech implementation');
}
const readerHashes={reference:client.sha256,candidate:candidateBinding.client.sha256};
const readerBindings={reference:clientBinding,candidate:candidateBinding};
const portraits=JSON.parse(await fs.readFile(path.join(root,'content/queen/portraits/catalogue.json'))).portraits;
const corpus=await loadReviewPhrases(root,{catalogue:o['diction-catalogue'],ids:o.phrases}),phrases=corpus.phrases;
const subset=o['candidate-only']?[]:o.subjects?o.subjects.split(','):portraits.map(p=>p.subject);
if(new Set(subset).size!==subset.length||subset.some(id=>!portraits.some(p=>p.subject===id)))throw Error('Unknown or duplicate reference subject');
for(const resource of corpus.files)files.set(resource.url,resource.path);
for(const p of portraits.filter(p=>subset.includes(p.subject))){await fileRecord(path.join(root,p.file),{expected:p,packOutput:true});const key='reference-'+p.subject;files.set('/archive/'+key,path.join(root,p.file));tasks.push({key,subject:p.subject,sha256:p.sha256,url:'/archive/'+key,runId,clientSha256:client.sha256,reader:'reference',kind:'reference-only'});}
if(evaluated){const key='candidate-'+runId;files.set('/archive/'+key,evaluated.archive.path);tasks.push({key,subject:evaluated.subject,sha256:evaluated.archive.sha256,url:'/archive/'+key,runId,clientSha256:candidateBinding.client.sha256,reader:'candidate',kind:mode,originKind:evaluated.originKind});}
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
await build({entryPoints:[path.resolve(import.meta.dirname,'../lib/portrait-review/browser.mjs')],bundle:true,format:'esm',platform:'browser',nodePaths:[path.join(root,'node_modules')],outfile:path.join(out,'review.js'),alias:{'queen-review-candidate-client':candidateBinding.client.path,'queen-review-client':client.path,'queen-review-speech':clientBinding.speech?.path??path.join(root,'packages/queen-demo/studio/speech-entry.ts')}});
const bundle=await fileRecord(path.join(out,'review.js'));files.set('/review.js',bundle.path);
const plan=portraitReviewPlan(phrases),state={schema:'queen.autonomy-review-run.v1',runId,timeoutMs,started:false,finished:false,tasks,results:[],videos:[],motionVideos:[],client,clientBinding,candidateBinding,readerHashes,bundle,generationKind:mode,generationDone:mode!=='fresh-photo-only',captureSchedulingPolicy:'generation-before-capture-v1',captureScope:o['diction-only']?'diction-only':'complete-review',recordingRequest:{diction:Boolean(o['diction-video']),motion:Boolean(o['motion-video'])},dictionCorpus:corpus.binding,requestedPhraseIds:phrases.map(r=>r.id),...(evaluated?{evaluatedResult:evaluated}:{}),visualAccepted:false};
state.dictionCapturePolicy={...dictionPolicy,codec:dictionCodec};
state.motionCapturePolicy={...motionPolicy,codec:motionCodec,controlPeriodMs:plan.frameSpacingMs};
await freshJson(path.join(out,'plan.json'),plan);state.reviewPlan=await fileRecord(path.join(out,'plan.json'));const journal=progressJournal(value=>replaceState(path.join(out,'run.json'),value));const persist=()=>{journal.record(state);return journal.flush();};await persist();
let port,deadline;
const config={runId,token,plan,phrases,readerHashes,clientSha256:client.sha256,timeoutMs,dictionOnly:Boolean(o['diction-only']),dictionVideo:Boolean(o['diction-video']),motionVideo:Boolean(o['motion-video']),dictionFramesPerSecond:dictionPolicy.framesPerSecond,dictionVideoBitsPerSecond:dictionPolicy.videoBitsPerSecond,dictionCodec,motionFramesPerSecond:motionPolicy.framesPerSecond,motionVideoBitsPerSecond:motionPolicy.videoBitsPerSecond,motionCodec};
const html='<!doctype html><meta charset="utf-8"><title>Queen — revue autonomie</title><style>body{font:16px system-ui;background:#24212b;color:#fff;margin:24px}button{padding:14px}canvas{width:600px;max-width:90vw;background:#8a8790}#gallery img{width:380px}#status{position:sticky;top:0;background:#24212b;padding:12px}</style><h1>Queen · Revue du générateur</h1><button id="start">Lancer le parcours et les rendus</button><p id="status">Prêt. Lecteurs liés par empreinte, sources et corpus vérifiés.</p><canvas id="portrait" width="768" height="768"></canvas><div id="gallery"></div><script type="module" src="/review.js"></script>';
async function body(req){let n=0,parts=[];for await(const c of req){n+=c.length;if(n>12*1024*1024)throw Error('Bounded evidence payload exceeded');parts.push(c);}return JSON.parse(Buffer.concat(parts));}
async function run(){
 try {
  const {runtime,template}=await loadLocalManifest(path.resolve(o.manifest));
  if(generationEvidenceKind({runtime}).kind!=='fresh-photo-only')throw Error('A fresh evaluation forbids native and expression observation caches');
  const outputDir=path.join(runtime.writeRoot,'autonomy-'+runId);
  const result=await generatePortrait({photo:path.resolve(o.photo),subject:o.subject,outputDir,runtime,template,signal:controller.signal,onProgress:event=>{state.progress=event;journal.record(state);}});
  const r=await fileRecord(result.output,{packOutput:true,expected:{sha256:result.outputSha256}});const key='candidate-'+runId;
  files.set('/archive/'+key,r.path);state.result=result;state.tasks.push({key,subject:o.subject,sha256:r.sha256,url:'/archive/'+key,runId,clientSha256:candidateBinding.client.sha256,reader:'candidate',kind:'fresh-photo-only'});
 } catch(e){state.error={code:e.code??'GENERATION_FAILED',message:e.message};state.finished=true;}
 finally {state.generationDone=true;state.generationFinishedAt=new Date().toISOString();await persist();}
}
const server=http.createServer(async(req,res)=>{
 try {
  if(req.headers.host!==`127.0.0.1:${port}`)throw Error('Local host only');
  const url=new URL(req.url,`http://127.0.0.1:${port}`),route=url.pathname;
  res.setHeader('Cache-Control','no-store');
  const send=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
  if(req.method==='POST'){
   if(req.headers.origin!==`http://127.0.0.1:${port}`)throw Error('Same-origin browser required');
   const data=await body(req);if(data.token!==token)throw Error('Run token differs');
   if(route==='/start'){if(!state.started){state.started=true;await persist();if(mode==='fresh-photo-only')void run();}return send(config);}
   if(route==='/failure'){state.error={code:'BROWSER_RENDER',message:String(data.error).slice(0,1000),failedSample:data.failedSample??null};state.finished=true;controller.abort();await persist();return send({ok:true});}
   if(['/frame','/oral-frame','/motion','/video','/evidence'].includes(route))requireCaptureReady(state);
   if(route==='/frame'||route==='/oral-frame'){
    const oral=route==='/oral-frame';
    const task=state.tasks.find(t=>t.key===data.key),sample=plan.samples.find(s=>s.id===data.id);
    if(!state.started||!task||!sample||!/^[a-f0-9]{64}$/.test(data.rgbaSha256))throw Error('Unknown detail frame');
    const key=task.key+'/'+(oral?'oral/':'')+sample.id;if(frameProofs.has(key))throw Error('Detail frame already recorded');
    if(typeof data.png!=='string'||!data.png.startsWith('data:image/png;base64,'))throw Error('PNG detail required');
    const bytes=Buffer.from(data.png.split(',')[1],'base64');
    if(bytes.length>8*1024*1024||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)!==(oral?205:768)||bytes.readUInt32BE(20)!==(oral?150:768))throw Error('Invalid detail PNG');
    const dir=path.join(out,task.key,...(oral?['oral']:[]));await fs.mkdir(dir,{recursive:true});
    const file=path.join(dir,sample.id+'.png');await fs.writeFile(file,bytes,{flag:'wx'});
    const proof={id:sample.id,pngSha256:sha(bytes),rgbaSha256:data.rgbaSha256,file};
    frameProofs.set(key,proof);await freshJson(file+'.json',proof);return send({ok:true});
   }
   if(route==='/motion'){
    const task=state.tasks.find(t=>t.key===data.key);
    if(!config.motionVideo||!state.started||!task||state.motionVideos.some(v=>v.key===task.key))throw Error('Unknown or repeated motion recording');
    let check,validationError;try{validateMotionCaptureDeclaration(data.report,state.motionCapturePolicy);check=validateMotionVideo(data.report,task,plan);}catch(error){validationError=error;check={renderedSequenceComplete:false,technicalMotionTimingPassed:false,visualAccepted:false,error:error.message};}
    if(typeof data.media!=='string'||!data.media.startsWith('data:video/')||!data.media.includes(';base64,'))throw Error('Motion video media required');
    const bytes=Buffer.from(data.media.split(';base64,')[1],'base64'),mp4=data.report.mimeType==='video/mp4';
    if(bytes.length<32||bytes.length>8*1024*1024||(mp4?bytes.subarray(4,8).toString()!=='ftyp':bytes.subarray(0,4).toString('hex')!=='1a45dfa3'))throw Error('Invalid motion container');
    const dir=path.join(out,task.key);await fs.mkdir(dir,{recursive:true});const file=path.join(dir,'motion'+(mp4?'.mp4':'.webm'));
    await fs.writeFile(file,bytes,{flag:'wx'});await freshJson(file+'.json',{...data.report,media:{file,sha256:sha(bytes),bytes:bytes.length},check});
    state.motionVideos.push({key:task.key,file,sha256:sha(bytes),report:data.report,...check});files.set('/motion/'+task.key,file);await persist();if(validationError)throw validationError;return send(check);
   }
   if(route==='/video'){
    const task=state.tasks.find(t=>t.key===data.key),phrase=phrases.find(p=>p.id===data.report?.phrase);
    if(!config.dictionVideo||!state.started||!task||!phrase||state.videos.some(v=>v.key===task.key&&v.phrase===phrase.id))throw Error('Unknown or repeated continuous recording');
    let check,validationError;
    try {check=validateDictionVideo(data.report,task,phrase);}catch(e){validationError=e;check={continuousCoverage:false,technicalTimingPassed:false,visualAccepted:false,error:e.message};}
    if(typeof data.media!=='string'||!data.media.startsWith('data:video/')||!data.media.includes(';base64,'))throw Error('Video media required');
    const bytes=Buffer.from(data.media.split(';base64,')[1],'base64'),mp4=data.report.mimeType==='video/mp4';
    if(bytes.length<32||bytes.length>8*1024*1024||(mp4?bytes.subarray(4,8).toString()!=='ftyp':bytes.subarray(0,4).toString('hex')!=='1a45dfa3'))throw Error('Invalid video container');
    const dir=path.join(out,task.key,'diction');await fs.mkdir(dir,{recursive:true});
    const file=path.join(dir,phrase.id+(mp4?'.mp4':'.webm'));await fs.writeFile(file,bytes,{flag:'wx'});
    const evidence={...data.report,media:{file,sha256:sha(bytes),bytes:bytes.length},check};
    await freshJson(file+'.json',evidence);state.videos.push({key:task.key,phrase:phrase.id,file,sha256:sha(bytes),...check});
    files.set('/video/'+task.key+'/'+phrase.id,file);
    if(config.dictionOnly&&state.videos.filter(v=>v.key===task.key).length===phrases.length){const recorded=state.videos.filter(v=>v.key===task.key);state.results.push({key:task.key,captureScope:'diction-only',requestedPhraseIds:phrases.map(p=>p.id),continuousCoverage:recorded.every(v=>v.continuousCoverage===true),technicalTimingPassed:recorded.every(v=>v.technicalTimingPassed===true),technicalReviewPassed:recorded.every(v=>v.technicalTimingPassed===true),visualAccepted:false});state.finished=state.results.length===state.tasks.length;if(state.finished)clearTimeout(deadline);}
    await persist();if(validationError)throw validationError;return send(check);
   }
   if(route==='/evidence'){
    const task=state.tasks.find(t=>t.key===data.key);if(!task||state.results.some(r=>r.key===task.key))throw Error('Unknown or already completed render');
    if(data.report?.runtimeInputPolicy!=='complete-public-api-v1'||data.report.staticFramePolicy!=='all-native-plan-v1')throw Error('Complete public inputs and all native plan frames required');
    if(data.report.resolvedHeadStatePolicy!=='public-diagnostics-v1')throw Error('Public resolved raw-head diagnostics required');
    const articulationResponse=await archiveArticulationResponse(files.get(task.url),task.sha256);
    const check=validateRenderReport(data.report,task,plan,{articulationResponse});
    const motion=config.motionVideo?state.motionVideos.find(v=>v.key===task.key):null;
    if(config.motionVideo&&!motion)throw Error('Required motion recording missing');
    if(motion){validateMotionCaptureDeclaration(motion.report,state.motionCapturePolicy);Object.assign(motion,validateMotionVideo(motion.report,task,plan,data.report));}
    if(config.dictionVideo&&state.videos.filter(v=>v.key===task.key).length!==phrases.length)throw Error('Continuous diction coverage incomplete');
    for(const sample of plan.samples) {
      const frame=frameProofs.get(task.key+'/'+sample.id),reported=data.report.samples.find(s=>s.id===sample.id);
      if(!frame||frame.rgbaSha256!==reported.rgbaSha256)throw Error('Required detail frame missing or changed');
    }
    for(const sample of plan.samples){const frame=frameProofs.get(task.key+'/oral/'+sample.id),reported=data.report.samples.find(s=>s.id===sample.id);if(!frame||frame.rgbaSha256!==reported.rgbaSha256)throw Error('Required oral frame missing or changed');}
    const reader=readerBindings[reviewReaderKey(task,readerHashes)].client;await fileRecord(reader.path,{expected:reader});if(clientBinding.speech)await fileRecord(clientBinding.speech.path,{expected:clientBinding.speech});await fileRecord(files.get(task.url),{packOutput:true,expected:{sha256:task.sha256}});
    if(typeof data.board!=='string'||!data.board.startsWith('data:image/png;base64,'))throw Error('PNG evidence required');const bytes=Buffer.from(data.board.split(',')[1],'base64');if(bytes.length>8*1024*1024||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Invalid board');
    await fs.writeFile(path.join(out,task.key+'.png'),bytes,{flag:'wx'});await freshJson(path.join(out,task.key+'.json'),data.report);files.set('/board/'+task.key,path.join(out,task.key+'.png'));
    const technicalTimingPassed=config.dictionVideo?state.videos.filter(v=>v.key===task.key).every(v=>v.technicalTimingPassed):null;
    state.results.push({key:task.key,kind:task.kind,sha256:task.sha256,...check,technicalTimingPassed,technicalMotionTimingPassed:motion?.technicalMotionTimingPassed??null,technicalReviewPassed:check.technicalRenderPassed&&technicalTimingPassed!==false&&motion?.technicalMotionTimingPassed!==false,boardSha256:sha(bytes)});state.finished=state.generationDone&&state.results.length===state.tasks.length;
    if(state.finished)clearTimeout(deadline);await persist();return send(check);
   }
   throw Error('Unknown write route');
  }
  if(req.method!=='GET')throw Error('GET or POST only');
  if(route==='/'){res.setHeader('Content-Type','text/html');return res.end(html);}
  if(route==='/config')return send({token,dictionVideo:config.dictionVideo});if(route==='/state')return send(state);
  if(files.has(route)){res.setHeader('Content-Type',route.endsWith('.js')?'text/javascript':route.startsWith('/board/')?'image/png':(route.startsWith('/video/')||route.startsWith('/motion/'))?(files.get(route).endsWith('.mp4')?'video/mp4':'video/webm'):'application/octet-stream');const bytes=await fs.readFile(files.get(route));return route.startsWith('/video/')||route.startsWith('/motion/')?sendRecording(req,res,bytes):res.end(bytes);}
  res.writeHead(404);res.end('Not found');
 }catch(e){res.writeHead(400,{'Content-Type':'text/plain'});res.end(String(e.message));}
});
await new Promise(r=>server.listen(Number(o.port??0),'127.0.0.1',r));port=server.address().port;
await freshJson(path.join(out,'server.json'),{runId,url:`http://127.0.0.1:${port}/`,outputDir:out});console.log(JSON.stringify({runId,url:`http://127.0.0.1:${port}/`,outputDir:out}));
state.deadlineAt=new Date(Date.now()+timeoutMs).toISOString();await persist();
deadline=setTimeout(()=>{if(state.finished)return;controller.abort();state.error??={code:'TIMEOUT',message:'Review deadline exceeded'};state.finished=true;void persist().finally(()=>server.close());},timeoutMs);
for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,()=>{clearTimeout(deadline);controller.abort();server.close();});
