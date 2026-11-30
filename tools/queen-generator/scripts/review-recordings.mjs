#!/usr/bin/env node
import {recordingSources} from '../lib/portrait-review/recording-sources.mjs';
import {sendRecording} from '../lib/portrait-review/media-response.mjs';
/** A new, read-only viewer for a closed review. Never rerenders or resumes it. */
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import {randomUUID} from 'node:crypto';import {parseArgs} from 'node:util';
import {fileRecord,freshJson,noLinks} from '../lib/photo-pipeline/lib/files.mjs';
const {values:o}=parseArgs({options:{...Object.fromEntries(['input-dir','output-dir','port'].map(k=>[k,{type:'string'}])),help:{type:'boolean'}}});
if(o.help){console.log('review-recordings --input-dir CLOSED_REVIEW --output-dir NEW_VIEWER [--port 0]');process.exit(0);}
if(!o['input-dir']||!o['output-dir'])throw Error('Closed review input and new viewer output required');
const input=path.resolve(o['input-dir']),out=path.resolve(o['output-dir']);await noLinks(input);await noLinks(out,{missing:true});
const {run,clips}=await recordingSources(input),files=new Map(clips.map(clip=>[clip.source,clip.media]));
const modulePath=path.resolve(import.meta.dirname,'../lib/portrait-review/video-review-controls.mjs'),moduleRecord=await fileRecord(modulePath),runId=randomUUID();
await fs.mkdir(out,{mode:0o700});await fs.copyFile(modulePath,path.join(out,'video-review-controls.mjs'));await fs.copyFile(import.meta.filename,path.join(out,'server.mjs'));
await fs.copyFile(path.resolve(import.meta.dirname,'../lib/portrait-review/media-response.mjs'),path.join(out,'media-response.mjs'));
const moduleCopy=await fileRecord(path.join(out,'video-review-controls.mjs'),{expected:moduleRecord});
const config=JSON.stringify(clips.map(({source,label})=>({source,label}))).replaceAll('<','\\u003c');
const html='<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Queen — consultation des enregistrements</title><style>body{font:15px system-ui;background:#24212b;color:#fff;margin:16px}section{margin:28px 0}button,input,select{padding:8px}p{line-height:1.4}</style><h1>Enregistrements V1 conservés</h1><p>Lecture seule : aucune génération, aucun nouveau rendu.</p><main id="clips"></main><script type="module">import {videoReview} from "/controls.js";for(const clip of '+config+')document.querySelector("#clips").append(videoReview(clip));</script></html>';
let port;const server=http.createServer(async(req,res)=>{try{
 if(req.method!=='GET'||req.headers.host!==`127.0.0.1:${port}`)throw Error('Local read-only request required');res.setHeader('Cache-Control','no-store');const route=new URL(req.url,`http://127.0.0.1:${port}`).pathname;
 if(route==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html);}
 const media=route==='/controls.js'?moduleCopy:files.get(route);if(!media){res.writeHead(404);return res.end();}await fileRecord(media.path,{expected:media});res.setHeader('Content-Type',route==='/controls.js'?'text/javascript':media.path.endsWith('.mp4')?'video/mp4':'video/webm');const bytes=await fs.readFile(media.path);if(route==='/controls.js')res.end(bytes);else sendRecording(req,res,bytes);
 }catch(error){res.writeHead(400);res.end(error.message);}});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(o.port??0),'127.0.0.1',resolve);});port=server.address().port;
const result={schema:'queen.recording-viewer.v1',runId,sourceReview:run.record,clips,controls:moduleCopy,server:await fileRecord(path.join(out,'server.mjs')),sourceBinding:await fileRecord(path.resolve(import.meta.dirname,'../lib/portrait-review/recording-sources.mjs')),mediaServer:await fileRecord(path.join(out,'media-response.mjs')),url:`http://127.0.0.1:${port}/`,generationStarted:false,renderingStarted:false,sourceModified:false,visualAccepted:false};await freshJson(path.join(out,'viewer.json'),result);console.log(JSON.stringify({out,url:result.url,runId,clips:clips.length}));
