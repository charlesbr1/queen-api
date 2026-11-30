import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {loadRecordingPlaylist,recordingReviewJavascript} from '../lib/portrait-review/recordings-viewer.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t,change={}){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-recordings-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const bytes=async(name,data)=>{const p=path.join(root,name),b=Buffer.from(data);await fs.writeFile(p,b);return{path:p,sha256:hash(b),bytes:b.length};};
 const json=(name,value)=>bytes(name,JSON.stringify(value));
 const archive=await bytes('candidate.queen','synthetic archive'),client=await bytes('client.js','synthetic reader'),clip=await bytes('phrase.webm','synthetic media');
 const id='diction-example',runId='synthetic-run',transcript='Exemple.',report=await json('phrase.webm.json',{phrase:id,runId,archiveSha256:archive.sha256,clientSha256:client.sha256,media:clip,recordingDuration:1});
 const corpus=await json('catalogue.json',{phrases:[{id,transcript}]});
 const state={schema:'queen.autonomy-review-run.v1',finished:true,captureScope:'diction-only',runId,tasks:[{reader:'candidate',sha256:archive.sha256,clientSha256:client.sha256}],candidateBinding:{client},evaluatedResult:{archive},dictionCorpus:{catalogue:corpus},requestedPhraseIds:[id],videos:[{phrase:id,file:clip.path,sha256:clip.sha256}]};change.run?.(state);const run=await json('run.json',state);
 const bound={phraseId:id,transcript,clip,report,sourcePts:[0,.04,.08],audioStartOffsetMs:80,occurrences:[]};change.bound?.(bound);const binding=await json('bindings.json',bound);
 const value={schema:'queen.bound-encoded-occurrence-set.v1',sourceReview:run,archive,client,catalogue:corpus,phrases:[{phraseId:id,bindings:binding}]};change.index?.(value);const index=await json('index.json',value);
 return{root,run,index,clip,read:()=>loadRecordingPlaylist(root,run.path,index.path)};
}

test('read-only playlist reuses exact media and bound source PTS without producing acceptance',async t=>{
 const f=await fixture(t),result=await f.read();assert.equal(result.playlist.length,1);assert.deepEqual(result.playlist[0].pts,[0,.04,.08]);assert.deepEqual(result.playlist[0].clip,f.clip);assert.equal(result.visualAccepted,undefined);
});
test('changed media, another source run or another renderer cannot inherit the bound PTS',async t=>{
 const changed=await fixture(t);await fs.appendFile(changed.clip.path,'changed');await assert.rejects(changed.read,/hash or length differs/);
 const run=await fixture(t,{index:v=>v.sourceReview={...v.sourceReview,sha256:'f'.repeat(64)}});await assert.rejects(run.read,/another review/);
 const reader=await fixture(t,{run:v=>v.tasks[0].clientSha256='f'.repeat(64)});await assert.rejects(reader.read,/identity differs/);
});
test('incomplete recordings and detached transcript or nonmonotonic PTS remain refusals',async t=>{
 for(const [change,error]of[[{run:v=>v.finished=false},/completed/],[{run:v=>v.videos=[]},/recording set/],[{bound:v=>v.transcript='Changed'},/association/],[{bound:v=>v.sourcePts=[0,.04,.04]},/ordered/],[{bound:v=>v.sourcePts=[0,NaN]},/ordered/]]){const f=await fixture(t,change);await assert.rejects(f.read,error);}
});
test('the shipped browser module parses with its status line escapes intact',()=>{
 assert.doesNotThrow(()=>new Function('return (async()=>{'+recordingReviewJavascript+'})'));
});

test('complete-review recordings reuse their original PTS without a synthetic diction-only run',async t=>{
 const f=await fixture(t,{run:v=>v.captureScope='complete-review'});assert.equal((await f.read()).playlist.length,1);
 const unknown=await fixture(t,{run:v=>v.captureScope='unrecorded'});await assert.rejects(unknown.read,/completed captured/);
});
