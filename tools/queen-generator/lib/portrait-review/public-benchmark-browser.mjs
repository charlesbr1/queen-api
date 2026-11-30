import {QueensStablePortrait} from 'queen-benchmark-client';
import {QUEENS_HEAD_MOTION_CHANNEL_COUNT} from '@cercle/queen-commons/internal/buddy/motion/queens-motion-layout';
import {PUBLIC_BENCHMARK_POLICY,benchmarkInput,createPublicGpuObserver,summarizePublicBenchmark,benchmarkStats} from './public-benchmark-core.mjs';

const button=document.querySelector('#benchmark'),status=document.querySelector('#status'),canvas=document.querySelector('canvas');
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const nextFrame=()=>new Promise((resolve,reject)=>{let timer;const id=requestAnimationFrame(t=>{clearTimeout(timer);resolve(t);});timer=setTimeout(()=>{cancelAnimationFrame(id);reject(Error('Visible animation frame deadline exceeded'));},2000);});
const apply=(player,input)=>{if(input.controls)player.setControls(input.controls);else{player.setHeadMotionState(new Float64Array(QUEENS_HEAD_MOTION_CHANNEL_COUNT));player.setSpeechPose(input.speechPose);}};
button.onclick=async()=>{
 button.disabled=true;let player,observer,config;
 const report={schema:'queen.public-render-benchmark.v1',complete:false,policy:{...PUBLIC_BENCHMARK_POLICY},cases:[],pixelReadback:false,mediaRecorderUsed:false,visualAccepted:false,performanceAccepted:false,productionAccepted:false};
 const upload=async partial=>{const response=await fetch(partial?'/partial':'/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:config.token,report})});if(!response.ok)throw Error(await response.text());return response.json();};
 try{
  config=await(await fetch('/config')).json();report.archiveSha256=config.archive.sha256;report.clientSha256=config.client.sha256;
  report.visibilityAtStart=document.visibilityState;report.visibilityChanges=[];
  const visibility=()=>report.visibilityChanges.push({atMs:performance.now(),state:document.visibilityState});document.addEventListener('visibilitychange',visibility);
  try{
   status.textContent='Chargement de la paire liée';const fetchStarted=performance.now(),bytes=await(await fetch('/archive')).arrayBuffer(),fetchReturned=performance.now();
   if(await sha(bytes)!==config.archive.sha256)throw Error('Benchmark archive binding differs');const hashReturned=performance.now();
   const loadStarted=performance.now();player=await (QueensStablePortrait.loadStandalone?.(canvas,bytes)??QueensStablePortrait.load(canvas,bytes));player.resize(768,768);const loadReturned=performance.now();
   const gl=canvas.getContext('webgl2');if(!gl)throw Error('Public canvas WebGL2 context unavailable');
   observer=createPublicGpuObserver(gl,{timeoutMs:PUBLIC_BENCHMARK_POLICY.gpuCompletionTimeoutMs});
   report.load={fetchStartedMs:fetchStarted,fetchReturnedMs:fetchReturned,fetchWallMs:fetchReturned-fetchStarted,archiveHashWallMs:hashReturned-fetchReturned,portraitLoadStartedMs:loadStarted,portraitLoadReturnedMs:loadReturned,portraitLoadCallWallMs:loadReturned-loadStarted,scope:'This context load; module evaluation occurred before the button and ambient browser/GPU caches are not cleared.'};
   report.environment={userAgent:navigator.userAgent,devicePixelRatio,canvas:[canvas.width,canvas.height],contextAttributes:gl.getContextAttributes(),gpuObservationMode:observer.mode,timerQueryExtension:observer.mode==='timer-query',scheduler:'every available requestAnimationFrame; no capture rate limiter; actual callbacks and gaps retained'};
   let maximumPending=0;
   const draw=(job,index,rafTimestamp)=>{
    const input=benchmarkInput(job,index,PUBLIC_BENCHMARK_POLICY.samplesPerCase),controlsStartedMs=performance.now();apply(player,input);const controlsAppliedMs=performance.now(),ticket=observer.begin(),renderStartedMs=performance.now();
    let error;try{player.render();}catch(e){error=e;}const renderReturnedMs=performance.now();
    const row={sampleIndex:index,input,rafTimestamp,controlsStartedMs,controlsAppliedMs,renderStartedMs,renderReturnedMs,setterCpuMs:controlsAppliedMs-controlsStartedMs,renderCpuMs:renderReturnedMs-renderStartedMs,submitWallMs:renderReturnedMs-controlsStartedMs,visibility:document.visibilityState};
    observer.end(ticket,row,renderReturnedMs);maximumPending=Math.max(maximumPending,observer.pending);if(error)throw error;return row;
   };
   const drain=async()=>{observer.poll();while(observer.pending){await nextFrame();observer.poll();}};
   status.textContent='Premier rendu après chargement';report.firstFrameAfterLoad=draw(config.jobs[0],0,await nextFrame());await drain();
   for(const job of config.jobs){
    const current={id:job.id,warmup:{samples:0},samples:[],animationCallbacks:0,cadenceSkippedCallbacks:0,queryBackpressureCallbacks:0};report.cases.push(current);
    status.textContent='Échauffement30 · '+job.id;let firstWarmup,lastWarmup;
    current.warmup.timings=[];
    while(current.warmup.samples<PUBLIC_BENCHMARK_POLICY.warmupPerCase){
     const at=await nextFrame();current.animationCallbacks++;observer.poll();
     const started=performance.now();firstWarmup??=started;
     apply(player,benchmarkInput(job,current.warmup.samples,PUBLIC_BENCHMARK_POLICY.warmupPerCase));
     const applied=performance.now();player.render();lastWarmup=performance.now();
     // Warmup has no query or fence to submit its queued commands. Flush
     // before requesting the next visible frame without waiting on the GPU.
     gl.flush();
     // Retain the last completed calls even when the next browser frame stops.
     // Warmup remains separate from every accepted steady-state GPU sample.
     current.warmup.timings.push({rafTimestamp:at,setterCpuMs:applied-started,renderCpuMs:lastWarmup-applied,returnedMs:lastWarmup});
     current.warmup.samples++;
    }
    current.warmup.elapsedWallMs=lastWarmup-firstWarmup;current.warmup.gpuTimed=false;
    while(current.samples.length<PUBLIC_BENCHMARK_POLICY.samplesPerCase){
     const at=await nextFrame();current.animationCallbacks++;observer.poll();
     if(observer.pending>=PUBLIC_BENCHMARK_POLICY.maximumPendingQueries){current.queryBackpressureCallbacks++;continue;}
     const index=current.samples.length;current.samples.push(draw(job,index,at));status.textContent='Mesure '+job.id+' · '+(index+1)+'/120 · '+observer.mode;
    }
    await drain();current.summary=summarizePublicBenchmark(current.samples);
    current.actualRafSubmissionGapMs=benchmarkStats(current.samples.slice(1).map((r,i)=>r.rafTimestamp-current.samples[i].rafTimestamp));
    current.actualSubmitGapMs=benchmarkStats(current.samples.slice(1).map((r,i)=>r.controlsStartedMs-current.samples[i].controlsStartedMs));
   }
   report.maximumPendingGpuObservations=maximumPending;report.visibilityAtEnd=document.visibilityState;report.complete=true;
   report.limitations=['CPU call time is not GPU completion time.','Timer samples marked gpu-disjoint/context-lost/timeout remain rejected and are counted.','Fence fallback measures wall completion latency including queued commands and animation polling, never GPU compute duration.','First load/frame, warmup and steady measurements are separate; no module/GPU-cache coldness claim.','No image, alpha, encoded frame or audio was read back or altered during measurement.','This is a bound performance diagnostic, not realism or production acceptance.'];
   const receipt=await upload(false);status.textContent='Terminé · '+report.cases.length+' cas · '+observer.mode+' · acceptation ouverte';document.querySelector('#result').textContent=JSON.stringify(receipt.summary,null,2);
  }finally{document.removeEventListener('visibilitychange',visibility);}
 }catch(error){report.error=error.message;report.complete=false;status.textContent='Refus : '+error.message;if(config)try{await upload(true);}catch(uploadError){status.textContent+=' · conservation partielle : '+uploadError.message;}}
 finally{observer?.dispose();await player?.dispose();}
};
