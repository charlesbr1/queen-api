import test from 'node:test';
import assert from 'node:assert/strict';
import {capturePhase,requireCaptureReady,runCaptureQueue} from '../lib/portrait-review/capture-queue.mjs';
const reference={key:'reference-synthetic'},candidate={key:'candidate-new-run'};
const state=(overrides={})=>({started:true,finished:false,generationDone:false,generationKind:'fresh-photo-only',tasks:[reference],results:[],...overrides});

test('pending references and speech preparation wait for generation, then candidate renders exactly once',async()=>{
 let time=0,index=0,current;const events=[];
 const snapshots=[state({started:false}),state(),state({progress:{stage:'qualifyOral'}}),
  state({generationDone:true,tasks:[reference,candidate]}),
  state({generationDone:true,tasks:[reference,candidate]}),
  state({generationDone:true,finished:true,tasks:[reference,candidate],results:[{technicalReviewPassed:false}]})];
 const terminal=await runCaptureQueue({getState:async()=>current=snapshots[index++],
  prepare:async()=>{assert.equal(current.generationDone,true);events.push('prepare');},
  render:async task=>{requireCaptureReady(current);events.push(task.key);},
  onState:(_s,phase)=>events.push(phase),wait:async ms=>{time+=ms;},now:()=>time,timeoutMs:10000});
 assert.deepEqual(events,['waiting-start','waiting-generation','waiting-generation','ready','prepare',reference.key,candidate.key,'ready','complete']);
 assert.equal(terminal,snapshots.at(-1));assert.equal(terminal.results[0].technicalReviewPassed,false);
});

test('generation failure prevents both preparation and available reference captures',async()=>{
 let time=0,index=0;const failure=state({finished:true,generationDone:true,error:{code:'OBSERVATION_QUALITY',message:'Refused oral role'}});
 const snapshots=[state(),failure],unexpected=()=>assert.fail('Nothing may render after generation failure');
 const terminal=await runCaptureQueue({getState:async()=>snapshots[index++],prepare:unexpected,render:unexpected,
  onState:()=>{},wait:async ms=>{time+=ms;},now:()=>time,timeoutMs:5000});
 assert.equal(terminal,failure);assert.equal(capturePhase(failure),'failed');
});

test('reference and completed-candidate evaluations are ready without new inference',async()=>{
 for(const kind of ['reference-evaluation','candidate-evaluation','component-build-evaluation']){
  let time=0,rendered=0,prepared=0;
  await runCaptureQueue({getState:async()=>state({generationKind:kind,generationDone:true,finished:rendered===1}),
   prepare:async()=>{prepared++;},render:async()=>{rendered++;},onState:()=>{},
   wait:async ms=>{time+=ms;},now:()=>time,timeoutMs:5000});
  assert.equal(prepared,1,kind);assert.equal(rendered,1,kind);
 }
});

test('server-side capture gate rejects pre-start, pending, missing, failed and completed state',()=>{
 for(const s of [state({started:false,generationDone:true}),state(),state({generationDone:undefined}),
  state({generationDone:true,error:{code:'TIMEOUT'}}),state({generationDone:true,finished:true})])assert.throws(()=>requireCaptureReady(s));
 assert.doesNotThrow(()=>requireCaptureReady(state({generationDone:true})));
});

test('waiting for generation remains bounded and never starts a capture on deadline',async()=>{
 let time=0,reads=0;const unexpected=()=>assert.fail('Deadline cannot authorize capture');
 await assert.rejects(runCaptureQueue({getState:async()=>{reads++;return state();},prepare:unexpected,render:unexpected,
  onState:()=>{},wait:async ms=>{time+=ms;},now:()=>time,timeoutMs:2000}),/Bounded review wait exhausted/);
 assert.equal(time,2000);assert.equal(reads,2);
});
