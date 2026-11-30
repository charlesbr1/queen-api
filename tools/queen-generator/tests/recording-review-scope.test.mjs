import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {recordingReviewExpectation,inspectRecordedReview} from '../lib/portrait-review/inspect-recorded-review.mjs';
import {portraitReviewPlan} from '../lib/portrait-review/plan.mjs';
import {motionSamples} from '../lib/portrait-review/motion-video.mjs';

const phrases=n=>Array.from({length:n},(_,i)=>({id:'unit-phrase-'+i}));
const runFor=(n,request,scope='complete-review')=>({captureScope:scope,recordingRequest:request,requestedPhraseIds:phrases(n).map(x=>x.id)});
const hash=b=>createHash('sha256').update(b).digest('hex');
const tags={pix_fmt:'yuv420p',color_range:'pc',color_space:'bt709',color_transfer:'iec61966-2-1',color_primaries:'bt709'};

test('an explicit complete motion-only review retains all166 states and52 motion commands',()=>{
 const p=portraitReviewPlan(phrases(22)),e=recordingReviewExpectation(runFor(22,{diction:false,motion:true}),p);
 assert.equal(p.samples.length,166);assert.equal(e.diction,false);assert.deepEqual(e.phraseIds,[]);assert.equal(e.motionIds.length,52);
 assert.deepEqual(e.motionIds,motionSamples(p).map(x=>x.id));
});
test('an undeclared historical capture still requires its diction corpus',()=>{
 assert.deepEqual(recordingReviewExpectation({}),{explicit:false,diction:true,motion:false,phraseIds:null,motionIds:null});
 const r={captureScope:'diction-only',requestedPhraseIds:['old'],motionVideos:[{}]};
 assert.equal(recordingReviewExpectation(r).diction,true);assert.deepEqual(recordingReviewExpectation(r).phraseIds,['old']);
});
test('contradictory request declarations and unknown scopes refuse',()=>{
 for(const request of [null,{},true,{diction:false,motion:false},{diction:1,motion:true},{diction:true,motion:false,extra:true}])
  assert.throws(()=>recordingReviewExpectation(runFor(22,request),portraitReviewPlan(phrases(22))),/request/);
 for(const request of [{diction:false,motion:true},{diction:true,motion:true}])
  assert.throws(()=>recordingReviewExpectation(runFor(26,request,'diction-only'),portraitReviewPlan(phrases(26))),/contradicts/);
 assert.throws(()=>recordingReviewExpectation(runFor(22,{diction:false,motion:true},'unknown'),portraitReviewPlan(phrases(22))),/scope/);
});
test('a declared plan cannot silently lose or reorder static states or differ from the requested phrases',()=>{
 const run=runFor(22,{diction:false,motion:true});
 for(const mutate of [p=>p.samples.pop(),p=>p.samples.reverse(),p=>p.samples[0].controls.yaw=0,p=>p.frameSpacingMs=80,p=>p.phrases.push(p.phrases[0])]){
  const p=portraitReviewPlan(phrases(22));mutate(p);assert.throws(()=>recordingReviewExpectation(run,p),/plan/);
 }
 const p=portraitReviewPlan(phrases(22));assert.throws(()=>recordingReviewExpectation({...run,requestedPhraseIds:[...run.requestedPhraseIds].reverse()},p),/Requested phrases/);
 assert.throws(()=>recordingReviewExpectation(runFor(26,{diction:true,motion:true}),portraitReviewPlan(phrases(26))),/historical22/);
});

async function fixture(t,{n=22,request={diction:false,motion:true},scope='complete-review',dictionCount=0,motion=true,declared=true,mutateMotion}={}){
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-recording-scope-unit-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const plan=portraitReviewPlan(phrases(n)),planPath=path.join(dir,'plan.json');await fs.writeFile(planPath,JSON.stringify(plan));const planBytes=await fs.readFile(planPath);
 const run={schema:'queen.autonomy-review-run.v1',runId:'unit-only',finished:true,captureScope:scope,requestedPhraseIds:plan.phrases,
  tasks:[{key:'candidate',subject:'synthetic-unit-only',kind:'diagnostic',sha256:'archive',clientSha256:'client'}],client:{sha256:'client'},
  results:[{technicalReviewPassed:true}],videos:[],motionVideos:[],...(declared?{recordingRequest:request,reviewPlan:{path:planPath,sha256:hash(planBytes),bytes:planBytes.length}}:{})};
 async function clip(kind,id){
  const file=path.join(dir,id+'.webm'),bytes=Buffer.from('synthetic unit fixture; never an actual encoded recording '+id);await fs.writeFile(file,bytes);
  const media={file,sha256:hash(bytes),bytes:bytes.length},r={runId:run.runId,archiveSha256:'archive',clientSha256:'client',media};
  if(kind==='motion'){r.frames=motionSamples(plan).map((s,i)=>({...s,elapsedMs:600+i*40}));mutateMotion?.(r);}
  else Object.assign(r,{phrase:id,audioDuration:1,audioStartOffsetMs:80});
  await fs.writeFile(file+'.json',JSON.stringify(r));run[kind==='motion'?'motionVideos':'videos'].push({key:'candidate',file,sha256:media.sha256,...(kind==='diction'?{phrase:id}:{})});
 }
 if(motion)await clip('motion','motion');for(const id of plan.phrases.slice(0,dictionCount))await clip('diction',id);
 await fs.writeFile(path.join(dir,'run.json'),JSON.stringify(run));
 return {dir,run,planPath,inspect:()=>inspectRecordedReview(dir,{ffprobe:process.execPath,probe:async()=>({stdout:JSON.stringify({streams:[{...tags,codec_name:'vp9'}],frames:Array.from({length:121},(_,i)=>({...tags,best_effort_timestamp_time:String(i/30)}))}),stderr:''})})};
}
test('motion-only encoded audit passes without capturing26 audio clips again',async t=>{
 const f=await fixture(t),r=await f.inspect();assert.equal(r.technicalRecordingScopePassed,true);assert.equal(r.technicalEncodedDictionTimingPassed,null);
 assert.equal(r.technicalEncodedMotionCoveragePassed,true);assert.equal(r.technicalReviewPassed,true);assert.equal(r.rows.length,1);
 assert.equal(r.rows[0].check.commandDeclarationVerified,true);assert.equal(r.rows[0].check.commandIdentityVerified,false);assert.equal(r.visualAccepted,false);
});
test('absence of a new declaration cannot turn missing historical22 diction into a pass',async t=>{
 const f=await fixture(t,{declared:false}),r=await f.inspect();assert.equal(r.technicalRecordingScopePassed,false);assert.equal(r.technicalEncodedDictionTimingPassed,false);assert.equal(r.technicalReviewPassed,false);
});
test('an explicit diction-only26 run requires all26 originals and forbids an extra motion clip',async t=>{
 for(const [count,motion,passed]of[[26,false,true],[25,false,false],[26,true,false]]){
  const f=await fixture(t,{n:26,request:{diction:true,motion:false},scope:'diction-only',dictionCount:count,motion}),r=await f.inspect();
  assert.equal(r.technicalRecordingScopePassed,passed);assert.equal(r.technicalReviewPassed,passed);assert.equal(r.visualAccepted,false);
 }
});
test('the motion report must retain every declared command and its exact control values',async t=>{
 for(const mutateMotion of [r=>r.frames.pop(),r=>r.frames.reverse(),r=>r.frames[0].controls.yaw=.123]){
  const f=await fixture(t,{mutateMotion}),r=await f.inspect();assert.equal(r.technicalEncodedMotionCoveragePassed,false);assert.equal(r.technicalReviewPassed,false);
 }
});
test('a changed bound plan refuses before any encoded pass is granted',async t=>{
 const f=await fixture(t);await fs.appendFile(f.planPath,' ');await assert.rejects(f.inspect(),/hash or length/);
});
