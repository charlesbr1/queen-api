import {validateRenderReport} from './plan.mjs';
import {nextMotionFrame} from './hold-motion-frame.mjs';
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const png=async canvas=>new Uint8Array(await (await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG capture unavailable')),'image/png'))).arrayBuffer());
/** Same finite static plan as the HTTP review, exported through the existing
 * local page. Pixel readback stays outside motion and audio-clock captures. */
export async function captureStaticReview({player,canvas,task,plan,prepared,status,add,defaults}){
 const poses=new Map();
 for(const [id,{audio,compiled}] of prepared){
  const speaking=[];for(let t=.04;t<audio.duration;t+=.04){const pose=compiled.samplePose(t);if(pose.activity==='speaking')speaking.push({seconds:t,pose});}
  if(!speaking.length)throw Error('No speech poses: '+id);
  const closure=speaking.reduce((a,b)=>(b.pose.closure??0)>(a.pose.closure??0)?b:a),opening=speaking.reduce((a,b)=>b.pose.opening>a.pose.opening?b:a);
  let transition=speaking[0],maximum=-1;for(let i=1;i<speaking.length;i++){const change=Math.abs(speaking[i].pose.opening-speaking[i-1].pose.opening)+Math.abs(speaking[i].pose.width-speaking[i-1].pose.width);if(change>maximum){maximum=change;transition=speaking[i];}}
  poses.set(id,{closure,opening,transition});
 }
 const read=document.createElement('canvas');read.width=read.height=768;const ctx=read.getContext('2d',{willReadFrequently:true});
 const mouth=document.createElement('canvas');mouth.width=205;mouth.height=150;const mouthCtx=mouth.getContext('2d');
 const board=document.createElement('canvas');board.width=1536;board.height=Math.ceil(plan.samples.length/8)*216;const b=board.getContext('2d');b.fillStyle='#24212b';b.fillRect(0,0,board.width,board.height);
 const samples=[];let previous,previousTime,currentSample;const started=performance.now();
 try{
 for(const [i,sample] of plan.samples.entries()){
  currentSample=sample;
  status.textContent=task.subject+' · état statique '+(i+1)+'/'+plan.samples.length;
  if(sample.phrase){player.setHeadMotionState(new Float64Array(19));player.setSpeechPose(poses.get(sample.phrase)[sample.sample].pose);}else player.setControls({...defaults,...sample.controls});
  player.render();ctx.clearRect(0,0,768,768);ctx.drawImage(canvas,0,0);
  const rgba=ctx.getImageData(0,0,768,768).data;let opaquePixels=0,diff=0;
  for(let k=0;k<rgba.length;k++){if(k%4===3&&rgba[k]>0)opaquePixels++;if(previous)diff+=Math.abs(rgba[k]-previous[k]);}
  const now=performance.now(),row={id:sample.id,elapsedMs:now-started,frameIntervalMs:previousTime===undefined?0:now-previousTime,rgbaSha256:await digest(rgba),opaquePixels,meanStepDifference:previous?diff/rgba.length:0};
  if(sample.phrase)row.audioSeconds=poses.get(sample.phrase)[sample.sample].seconds;
  samples.push(row);previous=rgba;previousTime=now;
  if(sample.group!=='temporal'&&sample.group!=='diction')add('frames/'+sample.id+'.png',await png(read));
  // Keep a native-pixel oral window for every state, including diction and
  // temporal samples, without multiplying the export by 166 full portraits.
  // This is a view-only crop of the actual framebuffer, never a re-render.
  mouthCtx.clearRect(0,0,205,150);mouthCtx.drawImage(read,275,480,205,150,0,0,205,150);
  const mouthBytes=await png(mouth),mouthFile='mouth-frames/'+sample.id+'.png';add(mouthFile,mouthBytes);
  row.oralWindow={file:mouthFile,sha256:await digest(mouthBytes),sourceRect:[275,480,205,150],scale:1};
  const x=i%8*192,y=Math.floor(i/8)*216;b.drawImage(read,x,y,192,192);b.fillStyle='#fff';b.font='11px sans-serif';b.fillText(sample.id.slice(0,29),x+3,y+207);
  await nextMotionFrame();
 }
 }catch(error){
  // Keep the last completed samples and the exact failing input. A failed
  // capture is evidence for debugging, never a partial qualification pass.
  const message=error instanceof Error?error.message:String(error);
  const partial={schema:'queen.browser-render-partial-evidence.v1',runId:task.runId,archiveSha256:task.sha256,
   clientSha256:task.clientSha256,samples,failedSample:currentSample,error:message,complete:false,visualAccepted:false};
  add('static-partial-evidence.json',new TextEncoder().encode(JSON.stringify(partial,null,2)));
  throw new Error(`Static render ${currentSample?.id??'unknown'}: ${message}`,{cause:error});
 }
 const report={schema:'queen.browser-render-evidence.v2',runId:task.runId,archiveSha256:task.sha256,clientSha256:task.clientSha256,samples,visualAccepted:false};
 add('static-board.png',await png(board));let check;try{check=validateRenderReport(report,task,plan);}catch(e){check={technicalRenderPassed:false,visualAccepted:false,error:e.message};}
 return {report,check};
}
