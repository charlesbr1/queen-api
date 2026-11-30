import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {parseArgs} from 'node:util';
import {fileRecord, readJson, freshJson, noLinks, within} from '../photo-pipeline/lib/files.mjs';

const need = (ok, message) => { if (!ok) throw Error(message); };
const same = (a,b) => a?.path === b?.path && a?.sha256 === b?.sha256 && a?.bytes === b?.bytes;

/** Consult the original encoded media. This is not another capture or a new
 * renderer qualification. The actual decoded mediaTime remains visible beside
 * the requested source PTS, including when browser seeking selects a neighbour. */
export async function loadRecordingPlaylist(root, runFile, occurrenceIndex) {
  root = path.resolve(root);
  const checked = async (record, packOutput=false) => {
    need(within(root,record.path), 'Recording evidence escaped the declared project');
    return fileRecord(record.path,{expected:record,packOutput});
  };
  const run = await readJson(path.resolve(runFile)), index = await readJson(path.resolve(occurrenceIndex));
  await checked(run.record); await checked(index.record);
  const state = run.value, evidence = index.value;
  need(state.schema === 'queen.autonomy-review-run.v1' && state.finished === true && state.tasks.length === 1 && ['diction-only','complete-review'].includes(state.captureScope), 'One completed captured diction review required');
  need(evidence.schema === 'queen.bound-encoded-occurrence-set.v1' && same(evidence.sourceReview,run.record), 'Occurrence PTS belong to another review');
  const task = state.tasks[0], reader = task.reader === 'candidate' ? state.candidateBinding.client : state.client;
  await checked(evidence.archive,true); await checked(evidence.client);
  need(evidence.archive.sha256 === state.evaluatedResult.archive.sha256 && evidence.client.sha256 === reader.sha256 && task.sha256 === evidence.archive.sha256 && task.clientSha256 === evidence.client.sha256, 'Reader/archive identity differs');
  const catalogue = await readJson((await checked(evidence.catalogue)).path);
  need(same(state.dictionCorpus.catalogue,catalogue.record), 'Recorded corpus differs');
  const ids = state.requestedPhraseIds, videos = new Map(state.videos.map(v=>[v.phrase,v]));
  need(Array.isArray(ids) && ids.length > 0 && ids.length <= 64 && new Set(ids).size === ids.length && videos.size === ids.length && state.videos.length === ids.length, 'Complete unique requested recording set required');
  const phrases = new Map(catalogue.value.phrases.map(v=>[v.id,v])), bindings = new Map(evidence.phrases.map(v=>[v.phraseId,v]));
  const playlist = [], inputs = [run.record,index.record,catalogue.record,evidence.archive,evidence.client];
  for (const id of ids) {
    need(/^(diction|supplement)-[a-z0-9-]+$/.test(id), 'Portable recording ID required');
    const video = videos.get(id), entry = bindings.get(id), phrase = phrases.get(id);
    need(video && entry && phrase, 'Missing recording, occurrence binding or transcript');
    const bindingRecord = await checked(entry.bindings), bound = (await readJson(bindingRecord.path,{expected:bindingRecord})).value;
    const clip = await checked(bound.clip), report = await checked(bound.report);
    need(clip.sha256 === video.sha256 && clip.path === video.file && bound.phraseId === id && bound.transcript === phrase.transcript, 'Recorded clip/transcript association differs');
    const recorded = (await readJson(report.path,{expected:report})).value;
    need(recorded.phrase === id && recorded.runId === state.runId && recorded.archiveSha256 === evidence.archive.sha256 && recorded.clientSha256 === evidence.client.sha256 && recorded.media.sha256 === clip.sha256 && recorded.media.bytes === clip.bytes, 'Recording metadata differs');
    const pts = bound.sourcePts;
    need(Array.isArray(pts) && pts.length >= 2 && pts.length <= 20000 && pts.every((t,i)=>Number.isFinite(t)&&t>=0&&(i===0||t>pts[i-1])), 'Strictly ordered bounded source PTS required');
    playlist.push({id,transcript:phrase.transcript,url:'/clip/'+id,mime:clip.path.endsWith('.mp4')?'video/mp4':'video/webm',clip,pts,audioStartOffsetMs:bound.audioStartOffsetMs,duration:recorded.recordingDuration,occurrenceCount:bound.occurrences.length,missingInteriorFrames:bound.occurrences.filter(o=>o.actualFramesInsidePhone===0).map(o=>({id:o.id,phone:o.phone,word:o.word,interval:o.encodedPhoneInterval}))});
    inputs.push(bindingRecord,clip,report);
  }
  for (const record of inputs) await checked(record,record.path===evidence.archive.path);
  return {playlist,inputs,archive:evidence.archive,client:evidence.client,runId:state.runId};
}

export const recordingReviewHtml = `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Queen · revue des enregistrements</title><style>body{margin:24px;background:#24212b;color:#fff;font:16px system-ui}h1{font-size:24px}video{display:block;width:768px;max-width:100%;max-height:64vh;background:#7a7a7a;object-fit:contain}button,select,input{font:inherit;padding:7px}nav{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}#status{font-variant-numeric:tabular-nums;white-space:pre-wrap}#transcript{max-width:900px}small{color:#c6c1cc}details{max-width:900px}li{margin-bottom:6px}</style><h1>Queen · revue des enregistrements conservés</h1><p id="identity"></p><label>Phrase <select id="phrase" aria-label="Phrase"></select></label><p id="transcript"></p><video controls preload="metadata" aria-label="Enregistrement de diction"></video><nav><button id="previous">Phrase précédente</button><button id="start">Début</button><button id="back">Image encodée précédente</button><button id="forward">Image encodée suivante</button><button id="play">Lire</button><button id="pause">Pause</button><button id="next">Phrase suivante</button><label>Vitesse <select id="speed" aria-label="Vitesse"><option value="1">Normale</option><option value="0.5">×0,5</option><option value="0.25">×0,25</option><option value="0.1">×0,1</option></select></label></nav><nav><input id="instant" aria-label="Instant vidéo en secondes" type="number" min="0" step="0.001" value="0"><button id="seek">Aller à l’instant</button></nav><p id="status" role="status">Chargement</p><details><summary>Intervalles sans image intérieure</summary><ul id="missing"></ul></details><small>Un seul fichier et sa piste audio native. Le ralenti et la recherche modifient la consultation ; ils ne recalent ni ne réencodent les preuves. Le PTS affiché est celui retourné par le décodeur du navigateur. Aucun verdict perceptuel automatique.</small><script type="module" src="/viewer.js"></script></html>`;

export const recordingReviewJavascript = String.raw`const data=await(await fetch('/config')).json(),list=data.playlist,video=document.querySelector('video'),select=document.querySelector('#phrase'),status=document.querySelector('#status'),speed=document.querySelector('#speed'),instant=document.querySelector('#instant');let current=0,actual=null,requested=null,frameCallback=0;document.querySelector('#identity').textContent='Archive '+data.archive.sha256.slice(0,12)+' · lecteur '+data.client.sha256.slice(0,12)+' · '+list.length+' fichiers liés';for(const[row,p]of list.entries()){const o=document.createElement('option');o.value=String(row);o.textContent=(row+1)+'/'+list.length+' · '+p.id;select.append(o);}const refresh=()=>{const p=list[current],pts=actual??video.currentTime,i=p.pts.reduce((best,t,k)=>Math.abs(t-pts)<Math.abs(p.pts[best]-pts)?k:best,0);status.textContent=(video.paused?'Arrêt':'Lecture')+' · '+p.id+'\nHorloge vidéo '+video.currentTime.toFixed(6)+' / '+(Number.isFinite(video.duration)?video.duration.toFixed(6):'?')+' s · vitesse ×'+video.playbackRate+'\nPTS décodeur '+(actual===null?'en attente':actual.toFixed(6))+' s · image source la plus proche #'+i+' à '+p.pts[i].toFixed(6)+' s'+(requested===null?'':' · PTS demandé '+requested.toFixed(6)+' s');};const onFrame=(_,metadata)=>{actual=metadata.mediaTime;refresh();frameCallback=video.requestVideoFrameCallback(onFrame);};const load=index=>{video.pause();current=Math.max(0,Math.min(list.length-1,index));select.value=String(current);const p=list[current];actual=requested=null;document.querySelector('#transcript').textContent=p.transcript;const missing=document.querySelector('#missing');missing.replaceChildren();for(const o of p.missingInteriorFrames){const li=document.createElement('li');li.textContent=o.id+' · '+o.word+' /'+o.phone+'/ · PTS '+o.interval.map(v=>v.toFixed(6)).join(' — ');missing.append(li);}video.src=p.url;video.load();video.playbackRate=Number(speed.value);instant.value='0';refresh();};const seek=t=>{video.pause();requested=Math.max(0,Math.min(video.duration,t));video.currentTime=requested+0.000001;refresh();};const step=direction=>{const pts=list[current].pts,t=actual??video.currentTime;let i;if(direction>0){i=pts.findIndex(v=>v>t+0.000001);if(i<0)i=pts.length-1;}else{for(i=pts.length-1;i>0&&pts[i]>=t-0.000001;i--);}seek(pts[i]);};document.querySelector('#previous').onclick=()=>load(current-1);document.querySelector('#next').onclick=()=>load(current+1);document.querySelector('#start').onclick=()=>seek(0);document.querySelector('#back').onclick=()=>step(-1);document.querySelector('#forward').onclick=()=>step(1);document.querySelector('#play').onclick=()=>video.play().catch(e=>{status.textContent='Lecture impossible : '+e.message;});document.querySelector('#pause').onclick=()=>video.pause();document.querySelector('#seek').onclick=()=>seek(Number(instant.value));select.onchange=()=>load(Number(select.value));speed.onchange=()=>{video.playbackRate=Number(speed.value);refresh();};for(const event of['loadedmetadata','timeupdate','pause','play','ended','seeked','ratechange'])video.addEventListener(event,refresh);video.addEventListener('error',()=>{status.textContent='Refus de décodage vidéo';});if(video.requestVideoFrameCallback)frameCallback=video.requestVideoFrameCallback(onFrame);load(0);`;

export async function serveRecordingPlaylist({root,runFile,occurrenceIndex,outputDir,port=56363}) {
  const selected = await loadRecordingPlaylist(root,runFile,occurrenceIndex);
  const out = path.resolve(outputDir); await noLinks(out,{missing:true}); await fs.mkdir(out,{recursive:false});
  const script = await fileRecord(import.meta.filename), frozen = path.join(out,'recordings-viewer.mjs');
  await fs.copyFile(import.meta.filename,frozen,fs.constants.COPYFILE_EXCL);
  await freshJson(path.join(out,'binding.json'),{kind:'queen.read-only-recording-consultation.v1',script,toolSnapshot:await fileRecord(frozen),inputs:selected.inputs,archive:selected.archive,client:selected.client,sourceRunId:selected.runId,clipsCopied:false,mediaTranscoded:false,newRendererCapture:false,visualAccepted:false,subjectiveListening:false,productionAccepted:false});
  const assets = new Map(selected.playlist.map(p=>[p.url,p])); let actualPort;
  const server = http.createServer(async(req,res)=>{try {
    need(req.headers.host===`127.0.0.1:${actualPort}` && req.method==='GET','Local read-only request required');
    const route = new URL(req.url,`http://127.0.0.1:${actualPort}`).pathname;res.setHeader('Cache-Control','no-store');
    if(route==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(recordingReviewHtml);}
    if(route==='/viewer.js'){res.setHeader('Content-Type','text/javascript');return res.end(recordingReviewJavascript);}
    if(route==='/config'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(selected));}
    const item=assets.get(route);need(item,'Unknown recording');await fileRecord(item.clip.path,{expected:item.clip});const bytes=await fs.readFile(item.clip.path);res.setHeader('Content-Type',item.mime);res.setHeader('Accept-Ranges','bytes');
    if(req.headers.range){const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);need(m,'Single bounded media range required');const begin=Number(m[1]),end=m[2]?Math.min(Number(m[2]),bytes.length-1):bytes.length-1;need(Number.isSafeInteger(begin)&&Number.isSafeInteger(end)&&begin>=0&&end>=begin&&begin<bytes.length,'Invalid media range');res.writeHead(206,{'Content-Range':`bytes ${begin}-${end}/${bytes.length}`,'Content-Length':end-begin+1});return res.end(bytes.subarray(begin,end+1));}
    res.setHeader('Content-Length',bytes.length);return res.end(bytes);
  }catch(error){res.writeHead(400,{'Content-Type':'text/plain'});res.end(error.message);}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);}); actualPort=server.address().port;
  await freshJson(path.join(out,'server.json'),{url:`http://127.0.0.1:${actualPort}/`,clips:selected.playlist.length,readOnlyMedia:true});
  return {server,url:`http://127.0.0.1:${actualPort}/`,clips:selected.playlist.length,out};
}

if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
  const {values:o}=parseArgs({options:{...Object.fromEntries(['reference-root','input-run','occurrences','output-dir','port'].map(k=>[k,{type:'string'}])),help:{type:'boolean'}}});
  if(o.help){console.log('recordings-viewer --reference-root PROJECT --input-run CLOSED/run.json --occurrences BOUND/index.json --output-dir NEW --port 56363');}
  else {need(o['reference-root']&&o['input-run']&&o.occurrences&&o['output-dir'],'Explicit bound recording inputs required');const r=await serveRecordingPlaylist({root:o['reference-root'],runFile:o['input-run'],occurrenceIndex:o.occurrences,outputDir:o['output-dir'],port:Number(o.port??56363)});console.log(JSON.stringify({url:r.url,clips:r.clips,out:r.out}));}
}
