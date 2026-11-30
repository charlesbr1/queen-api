import {QueensStablePortrait} from 'queen-review-client';
import {recordMotion} from './record-motion.mjs';
import {videoReview} from './video-review-controls.mjs';
import {motionSamples} from './motion-video.mjs';
import {nextMotionFrame} from './hold-motion-frame.mjs';
const status=document.querySelector('#status'),canvas=document.querySelector('canvas');
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
document.querySelector('button').onclick=async()=>{
 document.querySelector('button').disabled=true;let player;
 try{
  const config=await(await fetch('/config')).json(),bytes=await(await fetch('/archive')).arrayBuffer();
  if(bytes.byteLength!==config.archive.bytes||await digest(bytes)!==config.archive.sha256)throw Error('Archive binding differs');
  player=await QueensStablePortrait.load(canvas,bytes);player.resize(768,768);
  // The complete review has already drawn166 states before recording. This
  // isolated retry uses the same public controls to warm the new context;
  // retain that distinction from startup performance in its evidence.
  const warmupStarted=performance.now();let warmupFrames=0;
  for(let pass=0;pass<3;pass++)for(const sample of motionSamples(config.plan)){
   status.textContent='Préparation du lecteur · '+(++warmupFrames)+'/156';
   player.setControls({...config.defaults,...sample.controls});player.render();await nextMotionFrame();
  }
  const warmup={frames:warmupFrames,milliseconds:performance.now()-warmupStarted,startupTimingQualified:false};
  await recordMotion({player,canvas,task:config.task,config,defaults:config.defaults,status,upload:async data=>{
   const response=await fetch('/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:config.token,...data,warmup})});
   if(!response.ok)throw Error(await response.text());const check=await response.json();
   document.querySelector('#report').textContent=JSON.stringify(check,null,2);
   status.textContent=check.technicalMotionTimingPassed?'Séquence capturée · cadence admise · PTS et revue visuelle à vérifier':'Séquence conservée · cadence refusée';
   document.querySelector('main').append(videoReview({source:'/motion',label:'Mouvements recapturés'}));
  }});
 }catch(error){status.textContent='Refus : '+error.message;}finally{await player?.dispose();}
};
