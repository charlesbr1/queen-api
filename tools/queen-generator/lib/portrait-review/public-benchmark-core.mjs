const need=(value,message)=>{if(!value)throw Error(message);};
export const PUBLIC_BENCHMARK_POLICY=Object.freeze({requestedFramesPerSecond:60,warmupPerCase:30,samplesPerCase:120,maximumPendingQueries:8,gpuCompletionTimeoutMs:5000});
const controls={yaw:0,pitch:0,roll:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0};
const speech={width:0,cornerY:0,opening:.45,stretchY:0,rest:false,activity:'speaking',source:'static',closure:0,labiodental:0,tongueTip:0,jawOpening:.45,labialRounding:0};
export const PUBLIC_BENCHMARK_CASES=Object.freeze([
 ['rest',{}],['yaw-left',{yaw:-1}],['yaw-right',{yaw:1}],['pitch-up',{pitch:-1}],['pitch-down',{pitch:1}],
 ['combined-left-up',{yaw:-1,pitch:-1}],['combined-right-down',{yaw:1,pitch:1}],
 ['small-positive',{speechOpening:.00001}],['large-wide',{speechOpening:1,speechWidth:1}],
 ['rounded',{speechOpening:.5,speechWidth:-.45}],['narrow-rounded',{speechOpening:.5,speechWidth:-1}],
 ['coronal-semantic',{speechOpening:.45},{...speech,tongueTip:.65}],
 ['labiodental-semantic',{speechOpening:.4},{...speech,opening:.4,jawOpening:.4,labiodental:1}],
 ['bilabial-semantic',{speechOpening:0},{...speech,opening:.2,jawOpening:.2,closure:1}],
 ['continuous-head-speech',{speechOpening:.5},null,'sinusoidal-public-controls-v1'],
].map(([id,extra,speechPose,trajectory])=>({id,controls:{...controls,...extra},...(speechPose?{speechPose}:{}),...(trajectory?{trajectory}:{})})));

function trajectoryInput(job,index,count){
 const t=index/Math.max(1,count-1)*Math.PI*2;
 return {controls:{...job.controls,yaw:Math.sin(t),pitch:Math.sin(t*2+.2),blink:(1-Math.cos(t*3))*.5,speechOpening:.5+.49*Math.sin(t*4),speechWidth:Math.sin(t*3+.5)}};
}
/** Evaluate transcendental functions once in Node and bind their exact JSON
 * numbers into the plan; browser and validator consume these same values. */
export function freezePublicBenchmarkCases(){
 return PUBLIC_BENCHMARK_CASES.map(job=>job.trajectory?{...job,trajectorySamples:{
  warmup:Array.from({length:PUBLIC_BENCHMARK_POLICY.warmupPerCase},(_,i)=>trajectoryInput(job,i,PUBLIC_BENCHMARK_POLICY.warmupPerCase)),
  steady:Array.from({length:PUBLIC_BENCHMARK_POLICY.samplesPerCase},(_,i)=>trajectoryInput(job,i,PUBLIC_BENCHMARK_POLICY.samplesPerCase))
 }}:structuredClone(job));
}
export function benchmarkInput(job,index,count=120){
 need(Number.isInteger(index)&&index>=0&&index<count,'Bounded benchmark sample required');
 if(job.trajectory){
  need(job.trajectory==='sinusoidal-public-controls-v1','Unknown public benchmark trajectory');
  const phase=count===PUBLIC_BENCHMARK_POLICY.warmupPerCase?'warmup':count===PUBLIC_BENCHMARK_POLICY.samplesPerCase?'steady':null;
  need(phase&&Array.isArray(job.trajectorySamples?.[phase])&&job.trajectorySamples[phase].length===count,'Bound exact trajectory required');
  return structuredClone(job.trajectorySamples[phase][index]);
 }
 return job.speechPose?{headMotion:'rest',speechPose:{...job.speechPose}}:{controls:{...job.controls}};
}

/** Public WebGL observation only. Results are resolved asynchronously by poll;
 * polling never blocks the rendering thread or substitutes CPU time for GPU. */
export function createPublicGpuObserver(gl,{now=()=>performance.now(),timeoutMs=5000}={}){
 const extension=gl.getExtension('EXT_disjoint_timer_query_webgl2'),mode=extension?'timer-query':'fence-completion',pending=[];
 const dispose=entry=>{if(entry.query)gl.deleteQuery(entry.query);if(entry.fence)gl.deleteSync(entry.fence);};
 const reject=(entry,reason,at)=>{entry.record.gpu={mode,pending:false,valid:false,gpuDurationMs:null,completionAfterRenderMs:at-entry.renderEnd,rejectionReason:reason};dispose(entry);};
 return {mode,get pending(){return pending.length;},begin(){
  need(!gl.isContextLost(),'WebGL context lost before render');
  if(!extension)return{mode};
  need(gl.getQuery(extension.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)===null,'Another GPU time query is active');
  const query=gl.createQuery();need(query,'GPU time query unavailable');const disjoint=Boolean(gl.getParameter(extension.GPU_DISJOINT_EXT));gl.beginQuery(extension.TIME_ELAPSED_EXT,query);return{mode,query,disjoint};
 },end(ticket,record,renderEnd){
  need(record&&Number.isFinite(renderEnd),'Bound public render timing required');
  if(extension){gl.endQuery(extension.TIME_ELAPSED_EXT);ticket.disjoint||=Boolean(gl.getParameter(extension.GPU_DISJOINT_EXT));}
  else{ticket.fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);need(ticket.fence,'GPU completion fence unavailable');gl.flush();}
  record.gpu={mode,pending:true,valid:false,gpuDurationMs:null};pending.push({...ticket,record,renderEnd,started:now()});
 },poll(){
  const at=now(),lost=gl.isContextLost(),disjoint=extension&&!lost?Boolean(gl.getParameter(extension.GPU_DISJOINT_EXT)):false;
  for(let i=pending.length-1;i>=0;i--){const entry=pending[i];entry.disjoint||=disjoint;
   if(lost){reject(entry,'context-lost',at);pending.splice(i,1);continue;}
   if(at-entry.started>timeoutMs){reject(entry,'completion-timeout',at);pending.splice(i,1);continue;}
   if(extension){
    if(!gl.getQueryParameter(entry.query,gl.QUERY_RESULT_AVAILABLE))continue;
    const ns=gl.getQueryParameter(entry.query,gl.QUERY_RESULT);
    if(entry.disjoint)reject(entry,'gpu-disjoint',at);
    else if(!Number.isFinite(ns)||ns<0)reject(entry,'invalid-query-result',at);
    else{entry.record.gpu={mode,pending:false,valid:true,gpuDurationMs:ns/1e6,completionAfterRenderMs:at-entry.renderEnd};dispose(entry);}
   }else{
    const state=gl.clientWaitSync(entry.fence,0,0);
    if(state===gl.TIMEOUT_EXPIRED)continue;
    if(state===gl.WAIT_FAILED)reject(entry,'fence-wait-failed',at);
    else if(state===gl.ALREADY_SIGNALED||state===gl.CONDITION_SATISFIED){entry.record.gpu={mode,pending:false,valid:true,gpuDurationMs:null,completionAfterRenderMs:at-entry.renderEnd,completionFromSubmitMs:at-entry.record.controlsStartedMs,limitation:'Asynchronous wall completion latency includes queued work and polling interval; it is not GPU compute duration.'};dispose(entry);}
    else reject(entry,'unknown-fence-status',at);
   }
   pending.splice(i,1);
  }
 },dispose(){const at=now();for(const entry of pending)reject(entry,'observer-disposed',at);pending.length=0;}};
}

export function benchmarkStats(values){
 need(Array.isArray(values)&&values.every(Number.isFinite),'Finite benchmark statistics required');if(!values.length)return{n:0};const sorted=values.toSorted((a,b)=>a-b),q=p=>{const i=(sorted.length-1)*p,a=Math.floor(i),b=Math.ceil(i);return sorted[a]+(sorted[b]-sorted[a])*(i-a);};return{n:sorted.length,min:sorted[0],p50:q(.5),p95:q(.95),p99:q(.99),max:sorted.at(-1),mean:sorted.reduce((a,b)=>a+b,0)/sorted.length};
}
export function summarizePublicBenchmark(rows){
 const rejected={},validGpu=[],completion=[];for(const row of rows){const g=row.gpu;if(!g.valid)rejected[g.rejectionReason??'pending']=(rejected[g.rejectionReason??'pending']??0)+1;else if(g.mode==='timer-query')validGpu.push(g.gpuDurationMs);else completion.push(g.completionFromSubmitMs);}
 const cpu=key=>benchmarkStats(rows.map(r=>r[key]));
 return{samples:rows.length,setterCpuMs:cpu('setterCpuMs'),renderCpuMs:cpu('renderCpuMs'),settersAndRenderCpuMs:benchmarkStats(rows.map(r=>r.setterCpuMs+r.renderCpuMs)),submitWallMs:cpu('submitWallMs'),gpuTimerDurationMs:benchmarkStats(validGpu),fallbackCompletionWallMs:benchmarkStats(completion),gpuRejected:rejected,gpuRejectedCount:Object.values(rejected).reduce((a,b)=>a+b,0),gpuValidCount:validGpu.length,fallbackValidCount:completion.length,interpretation:'CPU calls, valid GPU timer durations and fallback wall completion latency are separate populations.'};
}
export function validatePublicBenchmark(report,config){
 need(report?.schema==='queen.public-render-benchmark.v1'&&report.complete===true,'Completed public benchmark required');
 need(report.archiveSha256===config.archive.sha256&&report.clientSha256===config.client.sha256,'Benchmark archive/reader differs');
 need(report.policy?.warmupPerCase===30&&report.policy?.samplesPerCase===120&&report.policy?.requestedFramesPerSecond===60,'Benchmark sampling policy differs');
 need(Array.isArray(report.cases)&&report.cases.length===config.jobs.length&&new Set(report.cases.map(c=>c.id)).size===config.jobs.length,'Complete unique benchmark case set required');
 for(const job of config.jobs){if(job.trajectory){const expected=freezePublicBenchmarkCases().find(c=>c.id===job.id);need(expected&&JSON.stringify(job)===JSON.stringify(expected),'Bound trajectory differs from declared policy');}const c=report.cases.find(c=>c.id===job.id);need(c&&c.warmup?.samples===30&&c.samples?.length===120,'Warmup or steady benchmark case incomplete');let previous=-Infinity;
  for(const [i,r]of c.samples.entries()){need(r.sampleIndex===i&&['controlsStartedMs','controlsAppliedMs','renderStartedMs','renderReturnedMs','setterCpuMs','renderCpuMs','submitWallMs','rafTimestamp'].every(k=>Number.isFinite(r[k])),'Finite sequential public timing required');need(r.controlsStartedMs>=previous&&r.controlsAppliedMs>=r.controlsStartedMs&&r.renderStartedMs>=r.controlsAppliedMs&&r.renderReturnedMs>=r.renderStartedMs&&Math.abs(r.setterCpuMs-(r.controlsAppliedMs-r.controlsStartedMs))<1e-6&&Math.abs(r.renderCpuMs-(r.renderReturnedMs-r.renderStartedMs))<1e-6&&Math.abs(r.submitWallMs-(r.renderReturnedMs-r.controlsStartedMs))<1e-6,'Public benchmark clock differs');previous=r.renderReturnedMs;need(JSON.stringify(r.input)===JSON.stringify(benchmarkInput(job,i,120)),'Public benchmark input differs');const g=r.gpu;need(g&&['timer-query','fence-completion'].includes(g.mode)&&g.pending===false,'GPU observation unresolved');if(g.valid){need(Number.isFinite(g.completionAfterRenderMs)&&g.completionAfterRenderMs>=0,'Finite completion timing required');need(g.mode==='timer-query'?Number.isFinite(g.gpuDurationMs)&&g.gpuDurationMs>=0:g.gpuDurationMs===null&&Number.isFinite(g.completionFromSubmitMs)&&g.completionFromSubmitMs>=0,'GPU/fallback timing population differs');}else need(g.gpuDurationMs===null&&typeof g.rejectionReason==='string','Rejected GPU sample must remain rejected');}
 }
 return{technicalBenchmarkComplete:true,visualAccepted:false,performanceAccepted:false};
}
