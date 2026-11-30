#!/usr/bin/env node
/** Recapture only a refused motion clip. Static evidence may be reused only
 * for the identical archive, reader and finite plan. No generation occurs. */
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';
import {build} from 'esbuild';
import {fileRecord,readJson,freshJson,replaceState,noLinks} from '../lib/photo-pipeline/lib/files.mjs';
import {recordingSources} from '../lib/portrait-review/recording-sources.mjs';
import {validateRenderReport} from '../lib/portrait-review/plan.mjs';
import {archiveArticulationResponse} from '../lib/portrait-review/archive-articulation.mjs';
import {validateMotionVideo} from '../lib/portrait-review/motion-video.mjs';
import {sendRecording} from '../lib/portrait-review/media-response.mjs';
const {values:o}=parseArgs({options:Object.fromEntries(['input-dir','output-dir','port'].map(k=>[k,{type:'string'}]))});
if(!o['input-dir']||!o['output-dir'])throw Error('Closed review and new output directory required');
const input=path.resolve(o['input-dir']),out=path.resolve(o['output-dir']),{run}=await recordingSources(input);
if(run.value.tasks.length!==1||!run.value.evaluatedResult)throw Error('One evaluated candidate is required');
const prior=run.value.tasks[0],archive=await fileRecord(run.value.evaluatedResult.archive.path,{expected:run.value.evaluatedResult.archive,packOutput:true});
const binding=prior.reader==='candidate'?run.value.candidateBinding:run.value.clientBinding;
if(prior.sha256!==archive.sha256||prior.clientSha256!==binding.client.sha256)throw Error('Candidate archive or reader differs');
const client=await fileRecord(binding.client.path,{expected:binding.client}),plan=await readJson(path.join(input,'plan.json'));
const rendered=await readJson(path.join(input,prior.key+'.json'),{limit:16*1024*1024});
validateRenderReport(rendered.value,prior,plan.value,{articulationResponse:await archiveArticulationResponse(archive.path,archive.sha256)});
await noLinks(out,{missing:true});await fs.mkdir(out,{mode:0o700});
const runId=randomUUID(),token=randomUUID(),task={...prior,key:'candidate-'+runId,runId,kind:'reused-static-motion-recapture',reader:'reference'};
const config={runId,token,task,archive,plan:plan.value,clientSha256:client.sha256,defaults:{yaw:0,pitch:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0}};
const state={schema:'queen.autonomy-review-run.v1',runId,started:false,finished:false,tasks:[task],client,clientBinding:{client},readerHashes:{reference:client.sha256},results:[],videos:[],motionVideos:[],sourceReview:run.record,staticEvidenceReused:rendered.record,sourcePlan:plan.record,archive,generationStarted:false,visualAccepted:false};
await freshJson(path.join(out,'binding.json'),state);await freshJson(path.join(out,'plan.json'),plan.value);await replaceState(path.join(out,'run.json'),state);
const bundle=await build({entryPoints:[path.resolve(import.meta.dirname,'../lib/portrait-review/recapture-motion-browser.mjs')],bundle:true,write:false,metafile:true,format:'esm',platform:'browser',alias:{'queen-review-client':client.path},logLevel:'silent'});
await fs.writeFile(path.join(out,'review.js'),bundle.outputFiles[0].contents,{flag:'wx'});
await freshJson(path.join(out,'bundle-binding.json'),{bundle:await fileRecord(path.join(out,'review.js')),inputs:await Promise.all(Object.keys(bundle.metafile.inputs).map(p=>fileRecord(path.resolve(p))))});
const html='<!doctype html><html lang="fr"><meta charset="utf-8"><title>Queen · reprise mouvement</title><style>body{background:#24212b;color:white;font:16px system-ui;margin:20px}canvas{width:600px;max-width:90vw}button{padding:12px}pre{font-size:12px}</style><h1>Reprise du mouvement</h1><p>Lecteur et archive identiques. Les 166 états sont conservés dans leur capture d’origine.</p><button>Capturer uniquement les mouvements</button><p id="status">Prêt</p><canvas width="768" height="768"></canvas><main></main><pre id="report"></pre><script type="module" src="/review.js"></script></html>';
let port,media;const server=http.createServer(async(req,res)=>{try{
 if(req.headers.host!==`127.0.0.1:${port}`)throw Error('Local host required');res.setHeader('Cache-Control','no-store');const route=new URL(req.url,`http://127.0.0.1:${port}`).pathname;
 if(req.method==='POST'){
  if(route!=='/capture'||req.headers.origin!==`http://127.0.0.1:${port}`||state.finished)throw Error('Unknown, foreign or repeated capture');
  let length=0,parts=[];for await(const part of req){length+=part.length;if(length>12*1024*1024)throw Error('Capture size exceeded');parts.push(part);}const data=JSON.parse(Buffer.concat(parts));
  if(data.token!==token||data.key!==task.key)throw Error('Capture token differs');
  let check;try{check=validateMotionVideo(data.report,task,plan.value,rendered.value);}catch(error){check={technicalMotionTimingPassed:false,renderedSequenceComplete:false,error:error.message,visualAccepted:false};}
  if(typeof data.media!=='string'||!data.media.startsWith('data:video/')||!data.media.includes(';base64,'))throw Error('Encoded motion required');
  const bytes=Buffer.from(data.media.split(';base64,')[1],'base64'),mp4=data.report.mimeType==='video/mp4';
  if(bytes.length<32||bytes.length>8*1024*1024||(mp4?bytes.subarray(4,8).toString()!=='ftyp':bytes.subarray(0,4).toString('hex')!=='1a45dfa3'))throw Error('Invalid motion container');
  const file=path.join(out,'motion'+(mp4?'.mp4':'.webm'));await fs.writeFile(file,bytes,{flag:'wx'});media=await fileRecord(file);
  await fileRecord(archive.path,{expected:archive,packOutput:true});await fileRecord(client.path,{expected:client});await fileRecord(rendered.record.path,{expected:rendered.record});
  await freshJson(file+'.json',{...data.report,media:{file,sha256:media.sha256,bytes:media.bytes},check,staticEvidenceReused:rendered.record,warmup:data.warmup??null,startupTimingQualified:false});
  state.motionVideos.push({key:task.key,file,sha256:media.sha256,...check});state.finished=true;state.started=true;state.results.push({key:task.key,staticEvidenceReused:rendered.record,technicalMotionTimingPassed:check.technicalMotionTimingPassed,visualAccepted:false});await replaceState(path.join(out,'run.json'),state);
  res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(check));
 }
 if(req.method!=='GET')throw Error('GET or POST required');
 if(route==='/'){res.setHeader('Content-Type','text/html');return res.end(html);}
 if(route==='/config'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(config));}
 if(route==='/review.js'){res.setHeader('Content-Type','text/javascript');return res.end(await fs.readFile(path.join(out,'review.js')));}
 if(route==='/archive'){res.setHeader('Content-Type','application/octet-stream');return res.end(await fs.readFile(archive.path));}
 if(route==='/motion'&&media){res.setHeader('Content-Type',media.path.endsWith('.mp4')?'video/mp4':'video/webm');return sendRecording(req,res,await fs.readFile(media.path));}
 res.writeHead(404);res.end();
 }catch(error){res.writeHead(400,{'Content-Type':'text/plain'});res.end(error.message);}});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(o.port??0),'127.0.0.1',resolve);});port=server.address().port;
await freshJson(path.join(out,'server.json'),{url:`http://127.0.0.1:${port}/`,runId});console.log(JSON.stringify({url:`http://127.0.0.1:${port}/`,runId,out}));
