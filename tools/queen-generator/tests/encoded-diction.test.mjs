import test from 'node:test';import assert from 'node:assert/strict';import {validateEncodedDiction} from '../lib/portrait-review/encoded-diction.mjs';
const good=()=>({timestamps:Array.from({length:41},(_,i)=>i/30),audioDuration:1,audioStartOffsetMs:80});
test('a fast submission loop cannot hide a missing half-second of actual encoded speech frames',()=>{const x=good();assert.equal(validateEncodedDiction(x).technicalEncodedTimingPassed,true);x.timestamps=x.timestamps.filter(t=>t<.3||t>.85);const r=validateEncodedDiction(x);assert.equal(r.technicalEncodedTimingPassed,false);assert.equal(r.diagnosis.reason,'encoded-frame-gap');assert.equal(r.diagnosis.regenerateArchive,false);});
test('encoded coverage, ordering and the exact 200ms boundary retain strict limits',()=>{const x=good();x.timestamps=x.timestamps.filter(t=>t<.3||t>=.4666666666666667);assert.equal(validateEncodedDiction(x).technicalEncodedTimingPassed,true);x.timestamps[8]=.266666;assert.equal(validateEncodedDiction(x).technicalEncodedTimingPassed,false);const end=good();end.timestamps=end.timestamps.filter(t=>t<1);assert.equal(validateEncodedDiction(end).coverage,false);assert.throws(()=>validateEncodedDiction({...good(),timestamps:[0,NaN]}),/presentation/);assert.throws(()=>validateEncodedDiction({...good(),timestamps:[0,0]}),/presentation/);});

test('unreadable retained clips fail closed without hiding the other recordings',async()=>{
 const fs=await import('node:fs/promises'),path=await import('node:path'),os=await import('node:os'),{createHash}=await import('node:crypto');
 const {inspectEncodedCapture}=await import('../lib/portrait-review/inspect-encoded-capture.mjs');
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-encoded-refusal-'));
 const sha=b=>createHash('sha256').update(b).digest('hex');
 const manifest={runId:'run',archive:{sha256:'archive'},client:{sha256:'client'},records:[],technicalTimingPassed:true,staticStateCoverageVerified:true,complete:true};
 try{
  for(let i=0;i<22;i++){
   const phrase='diction-'+i,file=phrase+'.webm',reportFile=phrase+'.json',clip=Buffer.from('retained-'+i);
   const report=JSON.stringify({report:{runId:'run',archiveSha256:'archive',clientSha256:'client',phrase,audioDuration:1,audioStartOffsetMs:80}});
   await fs.writeFile(path.join(root,file),clip);await fs.writeFile(path.join(root,reportFile),report);
   manifest.records.push({file,reportFile,sha256:sha(clip),bytes:clip.length,reportSha256:sha(report)});
  }
  await fs.writeFile(path.join(root,'manifest.json'),JSON.stringify(manifest));
  const visited=[];
  const probe=async(_,file)=>{visited.push(path.basename(file));if(file.endsWith('diction-8.webm'))throw Object.assign(Error('decoder refused'),{stderr:'invalid EBML header'});return {stdout:JSON.stringify({frames:good().timestamps.map(t=>({best_effort_timestamp_time:t}))}),stderr:''};};
  const result=await inspectEncodedCapture(root,{probe});
  assert.equal(visited.length,22);assert.equal(result.rows.length,22);
  assert.equal(result.technicalSubmissionReviewPassed,true);assert.equal(result.technicalReviewPassed,false);
  assert.equal(result.rows.filter(r=>r.check.technicalEncodedTimingPassed).length,21);
  assert.equal(result.rows[8].decoderError,'invalid EBML header');assert.equal(result.rows[8].check.diagnosis.reason,'encoded-decode-failed');
  assert.equal(result.rows[8].check.diagnosis.regenerateArchive,false);
  await fs.appendFile(path.join(root,'diction-0.webm'),'changed');
  await assert.rejects(inspectEncodedCapture(root,{probe}),/mismatch|differs/i);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
