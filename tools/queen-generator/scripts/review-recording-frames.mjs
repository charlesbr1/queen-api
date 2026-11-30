#!/usr/bin/env node
/** Decode a closed recording once, without changing its encoded timing/media.
 * Explicit local tools only; no download, inference or portrait rerender. */
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import {randomUUID} from 'node:crypto';import {parseArgs,promisify} from 'node:util';import {execFile} from 'node:child_process';
import {recordingSources} from '../lib/portrait-review/recording-sources.mjs';
import {encodedFrameIndex} from '../lib/portrait-review/encoded-frame-index.mjs';
import {fileRecord,freshJson,noLinks,within} from '../lib/photo-pipeline/lib/files.mjs';
const {values:o}=parseArgs({options:{...Object.fromEntries(['input-dir','output-dir','clip','ffmpeg','ffprobe'].map(k=>[k,{type:'string'}])),help:{type:'boolean'}}});
if(o.help){console.log('review-recording-frames --input-dir CLOSED_REVIEW --clip ZERO_BASED_INDEX --output-dir NEW_VIEWER --ffmpeg ABSOLUTE_TOOL --ffprobe ABSOLUTE_TOOL');process.exit(0);}
if(['input-dir','output-dir','clip','ffmpeg','ffprobe'].some(k=>o[k]===undefined)||!/^\d+$/.test(o.clip)||!path.isAbsolute(o.ffmpeg)||!path.isAbsolute(o.ffprobe))throw Error('Explicit review, clip, output and absolute local decoders required');
const {run,clips}=await recordingSources(o['input-dir']),clip=clips[Number(o.clip)];if(!clip)throw Error('Unknown recording index');
const out=path.resolve(o['output-dir']);if(within(path.resolve(o['input-dir']),out))throw Error('Viewer output must be outside its source review');await noLinks(out,{missing:true});await fs.mkdir(out,{mode:0o700});
const runId=randomUUID(),decoders={ffmpeg:await fileRecord(o.ffmpeg,{executable:true}),ffprobe:await fileRecord(o.ffprobe,{executable:true})},execute=promisify(execFile),commands=[];
const command=async(tool,args)=>{commands.push({tool,args});const r=await execute(tool,args,{timeout:60000,maxBuffer:16*1024*1024});return r;};
try {
 const probe=await command(o.ffprobe,['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time:stream=width,height,codec_name:format=duration','-of','json',clip.media.path]);
 await fs.writeFile(path.join(out,'ffprobe.json'),probe.stdout,{flag:'wx'});await fs.writeFile(path.join(out,'ffprobe.stderr.log'),probe.stderr,{flag:'wx'});
 const index=encodedFrameIndex(JSON.parse(probe.stdout));
 const decoded=await command(o.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-n','-i',clip.media.path,'-map','0:v:0','-fps_mode','passthrough','-start_number','0','-frames:v','901',path.join(out,'frame-%06d.png')]);
 await fs.writeFile(path.join(out,'ffmpeg.stderr.log'),decoded.stderr,{flag:'wx'});
 const names=(await fs.readdir(out)).filter(n=>/^frame-\d+\.png$/.test(n)).sort();if(names.length!==index.frames.length||names.some((name,i)=>name!==index.frames[i].file))throw Error('Decoded frame count/order differs from encoded PTS');
 for(const frame of index.frames)frame.image=await fileRecord(path.join(out,frame.file),{limit:32*1024*1024});
 await fileRecord(clip.media.path,{expected:clip.media});await fileRecord(clip.report.path,{expected:clip.report});await fileRecord(run.record.path,{expected:run.record});
 const controlsSource=path.resolve(import.meta.dirname,'../lib/portrait-review/encoded-frame-controls.mjs');await fs.copyFile(controlsSource,path.join(out,'controls.mjs'));
 const controls=await fileRecord(path.join(out,'controls.mjs')),script=await fileRecord(import.meta.filename),indexCode=await fileRecord(path.resolve(import.meta.dirname,'../lib/portrait-review/encoded-frame-index.mjs')),bindingCode=await fileRecord(path.resolve(import.meta.dirname,'../lib/portrait-review/recording-sources.mjs'));
 const evidence={schema:'queen.encoded-recording-frames.v1',runId,sourceReview:run.record,clip,decoders,commands,script,indexCode,bindingCode,controls,probe:await fileRecord(path.join(out,'ffprobe.json')),...index,sourceModified:false,newPhotographicInference:false,newPortraitRender:false,visualAccepted:false,limits:['Encoded PTS are not renderer callback timestamps.','Decoded PNG consultation only; no audio or continuity acceptance.','Decoder RGB appearance can omit the encoded alpha/background.']};
 await freshJson(path.join(out,'frames.json'),evidence);
 const config=JSON.stringify({label:clip.label,...index}).replaceAll('<','\\u003c');
 const html='<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Queen — trames encodées</title><style>body{font:15px system-ui;background:#24212b;color:white;margin:16px}button,input{padding:8px}input{width:90px}</style><h1>Trames réellement encodées</h1><p>Consultation image par image, sans interpolation ni nouveau rendu. Les temps PTS appartiennent au fichier ; ils ne prouvent ni la fluidité ni le calage son/image. Le fond transparent peut apparaître noir après décodage RGB.</p><main></main><script type="module">import {encodedFrameReview} from "/controls.js";document.querySelector("main").append(encodedFrameReview('+config+'));</script></html>';
 const files=new Map(index.frames.map(frame=>['/frames/'+frame.file,frame.image]));files.set('/controls.js',controls);let port;
 const server=http.createServer(async(req,res)=>{try{if(req.method!=='GET'||req.headers.host!==`127.0.0.1:${port}`)throw Error('Local read-only request required');res.setHeader('Cache-Control','no-store');const route=new URL(req.url,`http://127.0.0.1:${port}`).pathname;if(route==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);}const file=files.get(route);if(!file){res.writeHead(404);return res.end();}await fileRecord(file.path,{expected:file});res.setHeader('Content-Type',route==='/controls.js'?'text/javascript':'image/png');res.end(await fs.readFile(file.path));}catch(error){res.writeHead(400);res.end(error.message);}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;
 const result={runId,out,url:`http://127.0.0.1:${port}/`,evidence:await fileRecord(path.join(out,'frames.json')),frames:index.frames.length};await freshJson(path.join(out,'viewer.json'),result);console.log(JSON.stringify(result));
}catch(error){await freshJson(path.join(out,'failure.json'),{runId,sourceReview:run.record,clip,decoders,commands,error:error.message,visualAccepted:false});throw error;}
