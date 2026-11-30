import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {inspectEncodedColourMetadata} from '../lib/portrait-review/encoded-colour-metadata.mjs';
import {inspectRecordedReview} from '../lib/portrait-review/inspect-recorded-review.mjs';
const tags={pix_fmt:'yuv420p',color_range:'pc',color_space:'bt709',color_transfer:'iec61966-2-1',color_primaries:'bt709'};
const probeData=(frames=41)=>({streams:[{...tags,codec_name:'vp9'}],frames:Array.from({length:frames},(_,i)=>({...tags,best_effort_timestamp_time:String(i/30)}))});
test('coherent declarations do not turn into appearance acceptance or select a colour transform',()=>{
 const r=inspectEncodedColourMetadata(probeData());assert.equal(r.technicalColourMetadataPassed,true);assert.equal(r.decoderMatrixSelected,false);assert.equal(r.colourAppearanceAccepted,false);assert.equal(r.visualAccepted,false);
});
test('contradictory VP8 container/frame declarations remain a refusal at every actual frame',()=>{
 const data=probeData(114);data.streams[0].codec_name='vp8';for(const f of data.frames){f.color_range='tv';f.color_space='bt470bg';}
 const before=JSON.stringify(data),r=inspectEncodedColourMetadata(data);assert.equal(JSON.stringify(data),before);assert.equal(r.technicalColourMetadataPassed,false);assert.equal(r.contradictoryFrames.length,114);assert.equal(r.diagnosis.reason,'stream-frame-colour-contradiction');assert.equal(r.diagnosis.regenerateArchive,false);assert.equal(r.diagnosis.repairMediaByTranscoding,false);assert.equal(r.decoderMatrixSelected,false);
});
test('missing declarations are not silently inherited from the other metadata layer',()=>{
 for(const mutate of[d=>delete d.streams[0].color_range,d=>delete d.frames[5].color_space,d=>d.frames[0].color_transfer='unknown',d=>d.frames=[]]){const d=probeData();mutate(d);const r=inspectEncodedColourMetadata(d);assert.equal(r.technicalColourMetadataPassed,false);assert.equal(r.diagnosis.reason,'colour-metadata-unresolved');}
});
test('HTTP recording QA keeps an exact PTS pass separate from a contradictory colour refusal',async t=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-colour-contract-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'phrase.webm'),bytes=Buffer.from('bound synthetic recording'),sha256=createHash('sha256').update(bytes).digest('hex');await fs.writeFile(file,bytes);
 const media={file,sha256,bytes:bytes.length};await fs.writeFile(file+'.json',JSON.stringify({phrase:'diction-example',runId:'run',archiveSha256:'archive',clientSha256:'client',media,audioDuration:1,audioStartOffsetMs:80}));
 await fs.writeFile(path.join(dir,'run.json'),JSON.stringify({schema:'queen.autonomy-review-run.v1',runId:'run',finished:true,captureScope:'diction-only',requestedPhraseIds:['diction-example'],tasks:[{key:'candidate',subject:'synthetic',kind:'diagnostic',sha256:'archive',clientSha256:'client'}],client:{sha256:'client'},results:[{technicalReviewPassed:true}],videos:[{key:'candidate',phrase:'diction-example',file,sha256}]}));
 const good=probeData(),read=data=>inspectRecordedReview(dir,{ffprobe:process.execPath,probe:async()=>({stdout:JSON.stringify(data),stderr:''})});
 const passed=await read(good);assert.equal(passed.technicalEncodedTimingPassed,true);assert.equal(passed.technicalColourMetadataPassed,true);assert.equal(passed.technicalReviewPassed,true);assert.equal(passed.visualAccepted,false);
 const bad=structuredClone(good);for(const f of bad.frames)f.color_range='tv';const refused=await read(bad);assert.deepEqual(refused.rows[0].timestamps,passed.rows[0].timestamps);assert.equal(refused.technicalEncodedTimingPassed,true);assert.equal(refused.technicalColourMetadataPassed,false);assert.equal(refused.technicalReviewPassed,false);assert.equal(refused.rows[0].colourCheck.diagnosis.reason,'stream-frame-colour-contradiction');
});
