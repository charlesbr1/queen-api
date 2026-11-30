import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';import {loadReviewPhrases} from '../lib/portrait-review/review-phrases.mjs';
async function fixture(t){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-review-phrases-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const folder=path.join(root,'content/queen/diction');await fs.mkdir(folder,{recursive:true});
 const make=async(name,text)=>{const file=path.join(root,name);await fs.writeFile(file,text);return{...await fileRecord(file),file:name};};
 const audio=await make('audio.opus','synthetic binding fixture; not audio'),alignment=await make('alignment.json','{}');
 const phrases=Array.from({length:22},(_,i)=>({id:'diction-'+i,transcript:'Phrase '+i,pcm16kFrames:16000,audio:{...audio,url:'/audio-'+i},alignment:{...alignment,url:'/alignment-'+i}}));
 const historical=path.join(folder,'catalogue.json'),derived=path.join(root,'derived.json');await fs.writeFile(historical,JSON.stringify({phrases}));const original=await fs.readFile(historical);return{root,phrases,historical,derived,original,make,save:rows=>fs.writeFile(derived,JSON.stringify({phrases:rows}))};
}
test('a scoped retry preserves22 historical recordings and admits a separately bound alignment and supplement',async t=>{
 const f=await fixture(t),rows=structuredClone(f.phrases),corrected=await f.make('corrected.json','{"derived":true}');rows[0].alignment={...corrected,url:'/corrected'};rows.push({...structuredClone(rows[1]),id:'supplement-k',audio:{...rows[1].audio,url:'/supplement-audio'},alignment:{...rows[1].alignment,url:'/supplement-alignment'}});await f.save(rows);
 const result=await loadReviewPhrases(f.root,{catalogue:f.derived,ids:'diction-0,supplement-k'});assert.deepEqual(result.binding.derivedAlignmentIds,['diction-0']);assert.deepEqual(result.binding.supplementIds,['supplement-k']);assert.deepEqual(result.binding.requestedPhraseIds,['diction-0','supplement-k']);assert.equal(result.files.length,4);assert.deepEqual(await fs.readFile(f.historical),f.original);
 const full=await loadReviewPhrases(f.root,{catalogue:f.derived});assert.equal(full.phrases.length,22);assert.equal(full.binding.supplementIds.length,0);
});
test('historical audio, duration and transcript cannot be silently replaced by a diagnostic catalogue',async t=>{
 const f=await fixture(t);for(const change of [r=>r.transcript='Changed',r=>r.audio.sha256='0'.repeat(64),r=>r.audio.bytes++,r=>r.pcm16kFrames++]){const rows=structuredClone(f.phrases);change(rows[0]);await f.save(rows);await assert.rejects(loadReviewPhrases(f.root,{catalogue:f.derived}),/Historical audio or transcript/);}assert.deepEqual(await fs.readFile(f.historical),f.original);
});
test('missing corpus rows, duplicate requests and missing resource bytes remain explicit refusals',async t=>{
 const f=await fixture(t);await f.save(f.phrases.slice(1));await assert.rejects(loadReviewPhrases(f.root,{catalogue:f.derived}),/Complete/);await f.save(f.phrases);
 for(const ids of ['diction-0,diction-0','absent',''])await assert.rejects(loadReviewPhrases(f.root,{catalogue:f.derived,ids}));
 await fs.writeFile(path.join(f.root,'alignment.json'),'changed');await assert.rejects(loadReviewPhrases(f.root),e=>e.code==='HASH_MISMATCH');
});
