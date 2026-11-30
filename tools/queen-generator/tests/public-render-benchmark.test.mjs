import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {freezePublicBenchmarkCases,PUBLIC_BENCHMARK_POLICY,benchmarkInput,createPublicGpuObserver,summarizePublicBenchmark,validatePublicBenchmark} from '../lib/portrait-review/public-benchmark-core.mjs';
import {preparePublicBenchmark} from '../lib/portrait-review/public-render-benchmark.mjs';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
function fixtureGl(timer=true){
 const state={disjoint:false,lost:false,active:null,queries:[],fences:[],reply:7,deleted:0,flushed:0};
 const gl={CURRENT_QUERY:1,QUERY_RESULT_AVAILABLE:2,QUERY_RESULT:3,SYNC_GPU_COMMANDS_COMPLETE:4,TIMEOUT_EXPIRED:5,WAIT_FAILED:6,CONDITION_SATISFIED:7,ALREADY_SIGNALED:8,
  getExtension:()=>timer?{TIME_ELAPSED_EXT:9,GPU_DISJOINT_EXT:10}:null,isContextLost:()=>state.lost,getQuery:()=>state.active,getParameter:()=>state.disjoint,
  createQuery(){const q={available:true,result:8e6};state.queries.push(q);return q;},beginQuery(_,q){state.active=q;},endQuery(){state.active=null;},getQueryParameter:(q,k)=>k===2?q.available:q.result,deleteQuery(){state.deleted++;},
  fenceSync(){const q={};state.fences.push(q);return q;},flush(){state.flushed++;},clientWaitSync(_q,flags,timeout){assert.equal(flags,0);assert.equal(timeout,0);return state.reply;},deleteSync(){state.deleted++;},finish(){throw Error('A blocking GPU finish is forbidden');}};
 return{gl,state};
}
test('GPU duration comes from elapsed queries; disjoint and timeout stay rejected',()=>{
 let clock=0;const {gl,state}=fixtureGl(),o=createPublicGpuObserver(gl,{now:()=>clock,timeoutMs:100});const a={controlsStartedMs:0},q=o.begin();clock=2;o.end(q,a,2);assert.equal(a.gpu.pending,true);clock=18;o.poll();assert.equal(a.gpu.gpuDurationMs,8);assert.equal(a.gpu.completionAfterRenderMs,16);
 state.disjoint=true;const b={controlsStartedMs:18},r=o.begin();clock=20;o.end(r,b,20);state.disjoint=false;clock=36;o.poll();assert.equal(b.gpu.valid,false);assert.equal(b.gpu.gpuDurationMs,null);assert.equal(b.gpu.rejectionReason,'gpu-disjoint');
 const c={controlsStartedMs:36},s=o.begin();s.query.available=false;o.end(s,c,38);clock=200;o.poll();assert.equal(c.gpu.rejectionReason,'completion-timeout');assert.equal(o.pending,0);assert.equal(state.deleted,3);
});
test('fence fallback reports polled wall latency and never fabricates a GPU duration',()=>{
 let clock=0;const {gl,state}=fixtureGl(false),o=createPublicGpuObserver(gl,{now:()=>clock});const r={controlsStartedMs:0},q=o.begin();clock=3;o.end(q,r,3);state.reply=gl.TIMEOUT_EXPIRED;clock=16;o.poll();assert.equal(o.pending,1);state.reply=gl.CONDITION_SATISFIED;clock=32;o.poll();assert.equal(r.gpu.mode,'fence-completion');assert.equal(r.gpu.gpuDurationMs,null);assert.equal(r.gpu.completionFromSubmitMs,32);assert.equal(r.gpu.completionAfterRenderMs,29);assert.equal(state.flushed,1);
});
function reportFixture(){
 const job=freezePublicBenchmarkCases().at(-1),config={archive:{sha256:'a'.repeat(64)},client:{sha256:'b'.repeat(64)},jobs:[job]};
 const samples=Array.from({length:120},(_,i)=>({sampleIndex:i,input:benchmarkInput(job,i),rafTimestamp:i*20,controlsStartedMs:i*20,controlsAppliedMs:i*20+1,renderStartedMs:i*20+1,renderReturnedMs:i*20+3,setterCpuMs:1,renderCpuMs:2,submitWallMs:3,gpu:{mode:'timer-query',pending:false,valid:true,gpuDurationMs:4.2,completionAfterRenderMs:16}}));
 return{config,report:{schema:'queen.public-render-benchmark.v1',complete:true,archiveSha256:config.archive.sha256,clientSha256:config.client.sha256,policy:{...PUBLIC_BENCHMARK_POLICY},cases:[{id:job.id,warmup:{samples:30},samples}]}};
}
test('sampling, input trajectory and measured clock bindings cannot be silently changed',()=>{
 const {config,report}=reportFixture();assert.equal(validatePublicBenchmark(report,config).performanceAccepted,false);
 for(const change of[r=>r.clientSha256='wrong',r=>r.policy.samplesPerCase=119,r=>r.cases[0].samples.pop(),r=>r.cases[0].samples[3].input.controls.yaw=0,r=>r.cases[0].samples[0].renderCpuMs=0,r=>r.cases[0].samples[0].gpu.gpuDurationMs=null]){const r=structuredClone(report);change(r);assert.throws(()=>validatePublicBenchmark(r,config));}
 const samples=structuredClone(report.cases[0].samples);samples[0].gpu={mode:'timer-query',pending:false,valid:false,gpuDurationMs:null,rejectionReason:'gpu-disjoint'};const s=summarizePublicBenchmark(samples);assert.equal(s.gpuValidCount,119);assert.equal(s.gpuRejectedCount,1);assert.equal(s.gpuRejected['gpu-disjoint'],1);assert.equal(s.renderCpuMs.n,120);assert.equal(s.fallbackCompletionWallMs.n,0);
});
test('frozen trajectory preserves the policy values and rejects even a one-ULP input change',()=>{
 const job=freezePublicBenchmarkCases().at(-1),t=10/119*Math.PI*2;
 assert.equal(job.trajectorySamples.warmup.length,30);assert.equal(job.trajectorySamples.steady.length,120);
 assert.equal(benchmarkInput(job,10).controls.speechWidth,Math.sin(t*3+.5));
 const serialized=JSON.parse(JSON.stringify(job)),originalSin=Math.sin,originalCos=Math.cos;
 try{Math.sin=()=>{throw Error('runtime sine must not be called');};Math.cos=()=>{throw Error('runtime cosine must not be called');};assert.deepEqual(benchmarkInput(serialized,10),job.trajectorySamples.steady[10]);assert.deepEqual(benchmarkInput(serialized,3,30),job.trajectorySamples.warmup[3]);}finally{Math.sin=originalSin;Math.cos=originalCos;}
 const detached=benchmarkInput(job,10);detached.controls.yaw=9;assert.notEqual(job.trajectorySamples.steady[10].controls.yaw,9);
 const {config,report}=reportFixture();report.cases[0].samples[10].input.controls.speechWidth=0.8711778898285838;
 assert.notEqual(report.cases[0].samples[10].input.controls.speechWidth,benchmarkInput(config.jobs[0],10).controls.speechWidth);
 assert.throws(()=>validatePublicBenchmark(report,config),/input differs/);
 const altered=structuredClone(config);altered.jobs[0].trajectorySamples.steady[10].controls.speechWidth=0.8711778898285838;
 assert.throws(()=>validatePublicBenchmark(reportFixture().report,altered),/trajectory differs/);
 const incomplete=structuredClone(config);incomplete.jobs[0].trajectorySamples.warmup.pop();
 assert.throws(()=>validatePublicBenchmark(reportFixture().report,incomplete),/trajectory differs/);
});
test('a bound native build produces a browser bundle with no media encoder or pixel readback',async t=>{
 const root=path.resolve(import.meta.dirname,'../../..'),testRoot=path.join(import.meta.dirname,'.test-work');
 await fs.mkdir(testRoot,{recursive:true});
 const d=await fs.mkdtemp(path.join(testRoot,'queen-benchmark-'));
 t.after(()=>fs.rm(d,{recursive:true,force:true}));
 const write=async(name,bytes)=>{const p=path.join(d,name),b=Buffer.from(bytes);await fs.writeFile(p,b);return{path:p,sha256:createHash('sha256').update(b).digest('hex'),bytes:b.length};};
 const archive=await write('synthetic.queen','synthetic archive'),client=await write('client.js','export class QueensStablePortrait {static load(){return null;}}');
 const build=await write('receipt.json',JSON.stringify({schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v6',output:archive}));
 const extraModule=await write('helper.mjs','export const helper=1;'),sourceBinding=await write('source-binding.json',JSON.stringify({kind:'queen.frozen-public-reader.v1',reader:client,modules:[...await Promise.all(['packages/queen-client/src/index.ts','packages/queen-client/src/head/stable-appearance/observed-head-build-identity.mjs'].map(p=>fileRecord(path.join(root,p)))),extraModule]}));
 await assert.rejects(preparePublicBenchmark({root,buildPath:build.path,clientPath:client.path,outputDir:path.join(d,'refused')}),/bundle\/module source binding/);
 await assert.rejects(preparePublicBenchmark({root,runPath:'unused',outputDir:path.join(d,'historical-refused')}),/explicit historicalRun/);
 await assert.rejects(preparePublicBenchmark({root,historicalCaptureBindingPath:'unused',outputDir:path.join(d,'partial-capture-refused')}),/both binding and result/);
 await assert.rejects(preparePublicBenchmark({root,buildPath:build.path,historicalCaptureBindingPath:'unused',historicalCaptureResultPath:'unused',outputDir:path.join(d,'mixed-capture-refused')}),/Exactly one/);
 const out=path.join(d,'out'),r=await preparePublicBenchmark({root,buildPath:build.path,clientPath:client.path,sourceBindingPath:sourceBinding.path,outputDir:out});assert.equal(r.config.jobs.length,15);assert.equal(r.config.archive.sha256,archive.sha256);assert.equal(r.config.client.sha256,client.sha256);
 const js=new TextDecoder().decode(r.javascript);assert.doesNotThrow(()=>new Function(js));assert.doesNotMatch(js,/\.readPixels\s*\(|\.getImageData\s*\(|new MediaRecorder\s*\(|\.captureStream\s*\(/);const binding=JSON.parse(await fs.readFile(path.join(out,'binding.json'),'utf8'));assert.equal(binding.pixelReadback,false);assert.equal(binding.mediaRecorderUsed,false);assert.equal(binding.performanceAccepted,false);assert.equal(binding.currentSource,true);assert.equal(binding.sourceMode,'current-build-bound-module-graph');assert.equal(binding.sourceClientBinding.sha256,sourceBinding.sha256);
 const candidate=await write('candidate.js','export class QueensStablePortrait {static load(){return 1;}}');
 const candidateBinding=await write('candidate-binding.json',JSON.stringify({schema:'queen.public-reader-ablation.v1',diagnosticOnly:true,source:client,reader:candidate,edits:[{from:'return null;',to:'return 1;',reason:'Bound performance-only fixture'}]}));
 const diagnostic=await preparePublicBenchmark({root,buildPath:build.path,clientPath:client.path,sourceBindingPath:sourceBinding.path,candidateBindingPath:candidateBinding.path,outputDir:path.join(d,'diagnostic')});
 assert.deepEqual(diagnostic.config.client,candidate);assert.deepEqual(diagnostic.config.baselineClient,client);assert.equal(diagnostic.config.candidateBinding.diagnosticOnly,true);
 const diagnosticProof=JSON.parse(await fs.readFile(path.join(d,'diagnostic/binding.json')));assert.equal(diagnosticProof.diagnosticOnly,true);assert.deepEqual(diagnosticProof.candidateBinding,diagnostic.config.candidateBinding);assert.equal(diagnosticProof.performanceAccepted,false);
 await fs.appendFile(candidate.path,' // undeclared');await assert.rejects(preparePublicBenchmark({root,buildPath:build.path,clientPath:client.path,sourceBindingPath:sourceBinding.path,candidateBindingPath:candidateBinding.path,outputDir:path.join(d,'candidate-stale')}),/hash or length differs/);
 await fs.appendFile(client.path,'stale');await assert.rejects(preparePublicBenchmark({root,buildPath:build.path,clientPath:client.path,sourceBindingPath:sourceBinding.path,outputDir:path.join(d,'stale-refused')}),/hash or length differs/);
 await fs.writeFile(client.path,'export class QueensStablePortrait {static load(){return null;}}');await fs.appendFile(extraModule.path,'changed');await assert.rejects(preparePublicBenchmark({root,buildPath:build.path,clientPath:client.path,sourceBindingPath:sourceBinding.path,outputDir:path.join(d,'graph-refused')}),/hash or length differs/);
});
