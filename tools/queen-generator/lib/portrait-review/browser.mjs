import {reviewReaderKey} from './reader-selection.mjs';
import {resolvedHeadState} from './resolved-head-state.mjs';
import {QueensStablePortrait as CandidatePortrait} from 'queen-review-candidate-client';
import {runCaptureQueue} from './capture-queue.mjs';
import {videoReview} from './video-review-controls.mjs';
import {recordMotion} from './record-motion.mjs';
import {recordDiction} from './record-diction.mjs';
import {QueensStablePortrait} from 'queen-review-client';
import {prepareSpeech} from 'queen-review-speech';
import {selectStaticSpeechSamples} from './static-speech-selection.mjs';
const status=document.querySelector('#status'),canvas=document.querySelector('#portrait'),gallery=document.querySelector('#gallery');
const defaults={yaw:0,pitch:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0};
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
const json=async(url,body)=>{const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});if(!r.ok)throw Error(await r.text());return r.json();};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let config,phrases,audioContext;
async function checked(record){const r=await fetch(record.url);if(!r.ok)throw Error('Missing '+record.url);const b=await r.arrayBuffer();if(await sha(b)!==record.sha256)throw Error('Changed '+record.url);return b;}
async function speech(){
 const context=new OfflineAudioContext(1,1,16000),result=new Map();
 for(const row of config.phrases){
  const audio=await context.decodeAudioData(await checked(row.audio));
  const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i));
  const mono=Float32Array.from(channels[0],(_,i)=>channels.reduce((s,c)=>s+c[i],0)/channels.length);
  const alignment=JSON.parse(new TextDecoder().decode(await checked(row.alignment)));
  const compiled=prepareSpeech(mono,row.transcript,alignment,config.runId+'-'+row.id,channels);
  const poses=[];for(let t=.04;t<audio.duration;t+=.04)poses.push({seconds:t,pose:compiled.samplePose(t)});
  const {closure,opening,transition}=selectStaticSpeechSamples(poses);
  result.set(row.id,{closure,opening,transition,audio,compiled});
 }
 return result;
}
async function render(task){
 const bytes=await checked({url:task.url,sha256:task.sha256});
 const readerKey=reviewReaderKey(task,config.readerHashes),Reader=readerKey==='candidate'?CandidatePortrait:QueensStablePortrait;
 const captureConfig={...config,clientSha256:task.clientSha256};
 const player=await (Reader.loadStandalone?.(canvas,bytes)??Reader.load(canvas,bytes));player.resize(768,768);
 const read=document.createElement('canvas');read.width=read.height=768;const ctx=read.getContext('2d',{willReadFrequently:true});
 const oral=document.createElement('canvas');oral.width=205;oral.height=150;const oralContext=oral.getContext('2d');
 const board=document.createElement('canvas');board.width=8*192;board.height=Math.ceil(config.plan.samples.length/8)*216;const b=board.getContext('2d');b.fillStyle='#24212b';b.fillRect(0,0,board.width,board.height);
 const samples=[];let previous, previousTime,currentSample;const started=performance.now();
 try {
  if(config.dictionOnly){
   await recordDiction({player,canvas,task,config:captureConfig,phrases,context:audioContext,status,framesPerSecond:config.dictionFramesPerSecond,codec:config.dictionCodec,videoBitsPerSecond:config.dictionVideoBitsPerSecond,upload:data=>json('/video',{token:config.token,...data})});
   for(const row of config.phrases)gallery.append(videoReview({source:'/video/'+task.key+'/'+row.id,label:task.subject+' · '+row.id}));
   return;
  }
  for(const [i,sample] of config.plan.samples.entries()){
   currentSample=sample;
   status.textContent=task.subject+' · '+sample.id+' · '+(i+1)+'/'+config.plan.samples.length;
   let runtimeInput;
   if(sample.phrase){const speech=phrases.get(sample.phrase)[sample.sample],headMotion=Array(19).fill(0);player.setHeadMotionState(new Float64Array(headMotion));player.setSpeechPose(speech.pose);runtimeInput={api:['setHeadMotionState','setSpeechPose'],headMotion,speechPose:JSON.parse(JSON.stringify(speech.pose))};}
   else {const controls={...defaults,...sample.controls};player.setControls(controls);runtimeInput={api:['setControls'],controls};}
   // The still-pose equality check compares settled portraits. The reader
   // clears the corneal motion response after an idle interval over one second.
   // The separate continuous recording submits the same returns without a pause.
   if(sample.id==='angle-0-0'||sample.group==='rest')await delay(1100);
   player.render();ctx.clearRect(0,0,768,768);ctx.drawImage(canvas,0,0);
   const rgba=ctx.getImageData(0,0,768,768).data;let opaquePixels=0,diff=0;
   for(let k=0;k<rgba.length;k++){if(k%4===3&&rgba[k]>0)opaquePixels++;if(previous)diff+=Math.abs(rgba[k]-previous[k]);}
   const now=performance.now();
   const row={id:sample.id,runtimeInput,elapsedMs:now-started,frameIntervalMs:previousTime===undefined?0:now-previousTime,rgbaSha256:await sha(rgba),opaquePixels,meanStepDifference:previous?diff/rgba.length:0};
   if(!sample.phrase)row.resolvedHeadState=resolvedHeadState(player.diagnostics);
   if(sample.phrase)row.audioSeconds=phrases.get(sample.phrase)[sample.sample].seconds;
   samples.push(row);previous=rgba;previousTime=now;
   oralContext.clearRect(0,0,205,150);oralContext.drawImage(read,275,480,205,150,0,0,205,150);
   await json('/oral-frame',{token:config.token,key:task.key,id:sample.id,png:oral.toDataURL('image/png'),rgbaSha256:row.rgbaSha256});
   row.oralWindow={sourceRect:[275,480,205,150],scale:1};
   await json('/frame',{token:config.token,key:task.key,id:sample.id,png:read.toDataURL('image/png'),rgbaSha256:row.rgbaSha256});
   const x=i%8*192,y=Math.floor(i/8)*216;b.drawImage(read,x,y,192,192);b.fillStyle='#fff';b.font='11px sans-serif';b.fillText(sample.id.slice(0,29),x+3,y+207);
   if(sample.group==='temporal')await delay(config.plan.frameSpacingMs);else await new Promise(requestAnimationFrame);
  }
  const report={schema:'queen.browser-render-evidence.v2',runtimeInputPolicy:'complete-public-api-v1',staticFramePolicy:'all-native-plan-v1',resolvedHeadStatePolicy:'public-diagnostics-v1',runId:config.runId,archiveSha256:task.sha256,clientSha256:task.clientSha256,samples,visualAccepted:false};
  if(config.motionVideo)await recordMotion({player,canvas,task,config:captureConfig,defaults,status,framesPerSecond:config.motionFramesPerSecond,codec:config.motionCodec,videoBitsPerSecond:config.motionVideoBitsPerSecond,upload:data=>json('/motion',{token:config.token,...data})});
  if(config.dictionVideo)await recordDiction({player,canvas,task,config:captureConfig,phrases,context:audioContext,status,framesPerSecond:config.dictionFramesPerSecond,codec:config.dictionCodec,videoBitsPerSecond:config.dictionVideoBitsPerSecond,upload:data=>json('/video',{token:config.token,...data})});
  await json('/evidence',{token:config.token,key:task.key,report,board:board.toDataURL('image/png')});
  const image=new Image();image.src='/board/'+task.key;image.alt=task.subject+' — rendu réel';const link=document.createElement('a');link.href=image.src;link.append(image);gallery.append(link);
  if(config.motionVideo)gallery.append(videoReview({source:'/motion/'+task.key,label:task.subject+' — séquence rapide'}));
 } catch(error){error.reviewSample=currentSample??null;throw error;} finally {await player.dispose();}
}
document.querySelector('#start').onclick=async()=>{
 document.querySelector('#start').disabled=true;
 try {
  const initial=await json('/config');
  if(initial.dictionVideo){audioContext=new AudioContext({sampleRate:16000});await audioContext.resume();}
  config=await json('/start',{token:initial.token});
  const terminal=await runCaptureQueue({getState:()=>json('/state'),prepare:async()=>{phrases=await speech();},
   render,wait:delay,now:()=>Date.now(),timeoutMs:config.timeoutMs,onState:(state,phase)=>{
    if(phase==='waiting-generation')status.textContent='Génération en cours · '+(state.progress?.stage??'préparation');
    else if(phase==='waiting-start')status.textContent='En attente du lancement';
   }});
  status.textContent=terminal.error?'Échec documenté : '+terminal.error.message:terminal.results.some(r=>r.technicalReviewPassed===false)?'Captures terminées — cadence refusée, revue perceptuelle requise':'Rendus terminés — revue perceptuelle requise';
 } catch(error){status.textContent='Échec : '+error.message;await json('/failure',{token:config?.token,error:error.message,failedSample:error.reviewSample??null}).catch(()=>{});}
 finally {await audioContext?.close();}
};
