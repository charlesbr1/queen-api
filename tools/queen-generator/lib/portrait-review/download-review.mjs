import {captureStaticReview} from './capture-static.mjs';
import {zipSync,strToU8} from 'fflate';
import {portraitReviewPlan} from './plan.mjs';
import {recordDiction,dictionCapturePolicy} from './record-diction.mjs';
import {recordMotion,motionCapturePolicy} from './record-motion.mjs';
import {validateDictionVideo} from './diction-video.mjs';
import {validateMotionVideo} from './motion-video.mjs';
const MAX_BYTES=128*1024*1024;
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
/** Local browser capture for an existing read-only preview server. The export
 * contains real encoded clips and unchanged qualification decisions, not a
 * synthetic playback or an assertion that unseen windows were reviewed. */
export async function downloadPortraitReview({player,canvas,archive,client,phrases,prepareSpeech,checked,context,status,container,subject,dictionFramesPerSecond=30,dictionCodec='auto',motionCodec='auto',motionFramesPerSecond=30}){
 dictionCapturePolicy(dictionFramesPerSecond);
 motionCapturePolicy(motionFramesPerSecond);
 const runId=crypto.randomUUID(),plan=portraitReviewPlan(phrases),task={key:'candidate-'+runId,subject,runId,sha256:archive.sha256,clientSha256:client.sha256};
 const config={runId,plan,phrases,clientSha256:client.sha256},files={},records=[];
 let total=0,failure,staticEvidence;
 const defaults={yaw:0,pitch:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0};
 const add=(name,bytes)=>{if(Object.hasOwn(files,name))throw Error('Duplicate capture export');if(total+bytes.length>(['manifest.json','plan.json'].includes(name)?MAX_BYTES:MAX_BYTES-1024*1024))throw Error('Bounded capture export exceeded');files[name]=bytes;total+=bytes.length;};
 const evidence={schema:'queen.local-browser-capture-export.v2',runId,task,archive,client,startedAt:new Date().toISOString(),records,visualAccepted:false,staticStateCoverageVerified:false};
 const upload=async(data)=>{
  const {mediaBytes,...record}=await captureVideoRecord({...data,task,plan,phrases});
  const name=record.file.replace(/\.(webm|mp4)$/,''),reportFile=name+'.json',reportBytes=strToU8(JSON.stringify(record,null,2));
  add(record.file,mediaBytes);add(reportFile,reportBytes);records.push({file:record.file,sha256:record.sha256,bytes:mediaBytes.length,reportFile,reportSha256:await digest(reportBytes),check:record.check});
 };
 try{
  if(phrases.length!==22||new Set(phrases.map(p=>p.id)).size!==22)throw Error('The 22 unique diction phrases are required');
  await context.resume();const prepared=new Map();
  for(const row of phrases){
   status.textContent='Préparation du corpus · '+row.id;
   const audio=await context.decodeAudioData(await checked(row.audio)),alignment=JSON.parse(new TextDecoder().decode(await checked(row.alignment)));
   const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i)),mono=Float32Array.from(channels[0],(_,i)=>channels.reduce((s,c)=>s+c[i],0)/channels.length);
   prepared.set(row.id,{audio,compiled:prepareSpeech(mono,row.transcript,alignment,runId+'-'+row.id,channels)});
  }
  staticEvidence=await captureStaticReview({player,canvas,task,plan,prepared,status,add,defaults});
  const staticBytes=strToU8(JSON.stringify(staticEvidence,null,2));add('static-evidence.json',staticBytes);evidence.staticEvidence={file:'static-evidence.json',sha256:await digest(staticBytes),check:staticEvidence.check};evidence.staticStateCoverageVerified=staticEvidence.check.technicalRenderPassed===true;
  await recordMotion({player,canvas,task,config,defaults,status,upload,codec:motionCodec,framesPerSecond:motionFramesPerSecond});
  await recordDiction({player,canvas,task,config,phrases:prepared,context,status,upload,framesPerSecond:dictionFramesPerSecond,codec:dictionCodec});
 }catch(e){failure=e.message;}
 evidence.finishedAt=new Date().toISOString();evidence.failure=failure??null;evidence.complete=!failure&&records.length===23&&Boolean(staticEvidence);
 evidence.technicalTimingPassed=evidence.complete&&records.every(r=>r.check.technicalMotionTimingPassed===true||r.check.technicalTimingPassed===true);
 evidence.technicalSubmissionReviewPassed=evidence.technicalTimingPassed&&evidence.staticStateCoverageVerified;
 evidence.encodedTimingStatus='pending-external-frame-check';evidence.technicalReviewPassed=false;
 add('plan.json',strToU8(JSON.stringify(plan,null,2)));
 evidence.files=await Promise.all(Object.entries(files).map(async([file,bytes])=>({file,bytes:bytes.length,sha256:await digest(bytes)})));
 add('manifest.json',strToU8(JSON.stringify(evidence,null,2)));
 const blob=new Blob([zipSync(files,{level:0})],{type:'application/zip'}),url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download='queen-review-'+runId+'.zip';link.textContent='Télécharger les preuves vidéo et leurs mesures';container.append(link);
 window.addEventListener('pagehide',()=>URL.revokeObjectURL(url),{once:true});
 status.textContent=!evidence.complete?'Capture incomplète · preuves conservées : '+failure:!evidence.technicalSubmissionReviewPassed?'Capture refusée : contrôle de rendu ou de cadence échoué · preuves conservées':'Captures exportables · contrôle vidéo et revue visuelle encore nécessaires';
 return evidence;
}

/** Preserve a refused clip without promoting its timing or source binding. */
export async function captureVideoRecord({report,media,task,plan,phrases}){
 if(typeof media!=='string'||!media.startsWith('data:video/')||!media.includes(';base64,'))throw Error('Encoded video required');
 const raw=atob(media.split(';base64,')[1]),mediaBytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
 if(mediaBytes.length<32||mediaBytes.length>8*1024*1024)throw Error('Capture media size refused');
 const signature=Array.from(mediaBytes.subarray(0,4),x=>x.toString(16).padStart(2,'0')).join('');
 if(report.mimeType==='video/mp4'?new TextDecoder().decode(mediaBytes.subarray(4,8))!=='ftyp':signature!=='1a45dfa3')throw Error('Capture video container refused');
 const motion=report.schema==='queen.motion-video-evidence.v4',name=motion?'motion':report.phrase;
 if(!motion&&!phrases.some(p=>p.id===name))throw Error('Unknown capture phrase');
 let check;try{check=motion?validateMotionVideo(report,task,plan):validateDictionVideo(report,task,phrases.find(p=>p.id===name));}catch(e){check={technicalReviewPassed:false,visualAccepted:false,error:e.message};}
 const file=name+(report.mimeType==='video/mp4'?'.mp4':'.webm');
 return {file,sha256:await digest(mediaBytes),bytes:mediaBytes.length,report,check,mediaBytes};
}
