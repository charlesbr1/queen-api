import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {png} from '../lib/photo-pipeline/test/fixture-stage.mjs';
import {fileRecord,fingerprint} from '../lib/photo-pipeline/lib/files.mjs';
import {measureNeutralView} from '../lib/photo-pipeline/lib/neutral-views.mjs';
import {measureNativePose} from '../lib/photo-pipeline/lib/native-pose.mjs';
import {failureDiagnostic} from '../lib/portrait-build/failure-diagnostic.mjs';
import {readNativeStageQuality} from '../lib/portrait-build/native-quality-summary.mjs';
const contour=h=>[[0,0],[25,-h],[75,-h],[100,0],[75,h],[25,h]];
const vision={regions:{leftEye:contour(14),rightEye:contour(14),innerLips:contour(1)}};
async function fixture(t,{complete=false}={}){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-initial-summary-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const state={status:complete?'diagnostic':'failed',completed:[]};
 const folder=stage=>path.join(root,'stages',stage,'01234567-0123-0123-0123-0123456789ab','output');
 async function write(file,value){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(value));return fileRecord(file);}
 async function seal(stage,name,value){const record=await write(path.join(folder(stage),name),value);state.completed.push({stage,attempt:path.relative(root,path.dirname(folder(stage))),files:[{file:'output/'+name,sha256:record.sha256,bytes:record.bytes}]});return record;}
 const original=path.join(root,'original.png');await fs.writeFile(original,png(1024));const source=await fileRecord(original);
 const requests=[{pointId:5,yaw:-22,pitch:0,prompt:'turn left'},{pointId:13,yaw:22,pitch:0,prompt:'turn right'}];
 const manifest=await seal('rawManifest','manifest.json',{schema:'queen.head.raw-photo-input.v1',source,frames:requests});
 const frames=[];
 for(let i=0;i<requests.length;i++){const rgb=path.join(root,'raw-'+i+'.png');await fs.writeFile(rgb,png(768,120+i));frames.push({...requests[i],rgb,sha256:(await fileRecord(rgb)).sha256});}
 await seal('fluxRaw','receipt.json',{schema:'queen.head.raw-photo-generation.v1',status:'complete',manifestSha256:manifest.sha256,sourceSha256:source.sha256,frames});
 const dir=folder('visionRaw'),reference=await write(path.join(dir,'reference.json'),vision);
 async function pose(name,sha256,yaw){const value={faces:1,imageSha256:sha256,angles:{pitch:0,yaw,roll:0}};return {value,record:await write(path.join(dir,name+'.pose.json'),{schema:'queen.native-pose.measurements.v1',modelSha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',mediapipeVersion:'0.10.21',sourceRgbEdited:false,rows:[value]})};}
 const referencePose=await pose('reference',source.sha256,0),rows=[];
 for(let i=0;i<frames.length;i++){const frame=frames[i],m=await pose('view-'+i,frame.sha256,i===0?(complete?-22:-6):22);rows.push({pointId:frame.pointId,attempt:0,request:requests[i],rgb:await fileRecord(frame.rgb),landmarks:await write(path.join(dir,'vision-'+i+'.json'),vision),quality:measureNeutralView(vision,vision,m.value),pose:{measurement:m.record,quality:measureNativePose(m.value,referencePose.value,requests[i])}});}
 const assessment={schema:'queen.head.initial-neutral-measurements.v1',sourceSha256:source.sha256,reference,poseReference:referencePose.record,rows,visualAccepted:false},assessmentPath=path.join(dir,'initial-neutral-measurements.json');
 const selection={schema:'queen.head.neutral-view-selection.v1',status:complete?'complete':'failed',sourceSha256:source.sha256,reference,poseReference:referencePose.record,initialAssessment:await write(assessmentPath,assessment),attempts:complete?rows:[rows[0]],selected:complete?rows:[],coverage:{accepted:complete}};
 const selectionPath=path.join(dir,complete?'neutral-selection.json':'neutral-selection.failed.json');
 if(complete)await seal('visionRaw','neutral-selection.json',selection);else await write(selectionPath,selection);
 await write(path.join(root,'head-job.json'),{state,sha256:fingerprint(state)});
 const diagnose=()=>failureDiagnostic({out:root,nativeRoot:root,stage:'visionRaw',error:{code:'NATIVE_POSE_QUALITY'},evidence:{kind:'fresh-photo-only'}});
 return {root,state,rows,assessment,assessmentPath,selection,selectionPath,original,write,diagnose};
}
test('first-route failure retains the measured unvisited view without promoting the stage',async t=>{
 const f=await fixture(t),report=await f.diagnose(),summary=report.native.refusals[0].summary;
 assert.equal(summary.counts.observedRoles,1);assert.equal(summary.counts.unfinished,1);
 assert.deepEqual(summary.initialCandidates.counts,{roles:2,eligible:1,rejected:1});
 assert.equal(summary.initialCandidates.rows[1].eligible,true);assert.equal(summary.stagePassed,false);
 assert.equal(summary.initialCandidates.selectedByThisSummary,false);assert.equal(summary.initialCandidates.visualAccepted,false);
 assert.equal(report.proofs.find(p=>p.kind==='visionRaw-refusal').acceptedStage,false);
});
test('rehashing invented initial acceptance cannot turn a measured refusal into a success',async t=>{
 const f=await fixture(t);f.assessment.rows[0].pose.quality.accepted=true;
 f.selection.initialAssessment=await f.write(f.assessmentPath,f.assessment);await f.write(f.selectionPath,f.selection);
 const report=await f.diagnose();assert.equal(report.native.refusals[0].summary.initialCandidates,undefined);
 assert.ok(report.evidenceUnavailable.some(e=>e.kind==='visionRaw-initial-summary'));
 assert.equal(report.compiled,false);assert.equal(report.visualAccepted,false);
});
test('completed reports include initial results, while changed unvisited pixels make failure counts unavailable',async t=>{
 const complete=await fixture(t,{complete:true}),summary=await readNativeStageQuality(complete.root,complete.state,'visionRaw');
 assert.equal(summary.counts.firstCandidate,2);assert.deepEqual(summary.initialCandidates.counts,{roles:2,eligible:2,rejected:0});
 const failed=await fixture(t);await fs.appendFile(failed.rows[1].rgb.path,'changed');
 const report=await failed.diagnose();assert.equal(report.native.refusals[0].summary.initialCandidates,undefined);
 assert.ok(report.evidenceUnavailable.some(e=>e.kind==='visionRaw-initial-summary'));
});

test('changed original bytes cannot retain authenticated initial counts',async t=>{
 const f=await fixture(t);await fs.appendFile(f.original,'changed');
 const report=await f.diagnose();assert.equal(report.native.refusals[0].summary.initialCandidates,undefined);
 assert.ok(report.evidenceUnavailable.some(e=>e.kind==='visionRaw-initial-summary'));
});

test('initial report binds descriptive eye cues without changing eligibility or historical receipts',async t=>{
 const f=await fixture(t),before=await fs.readFile(f.selectionPath),report=await f.diagnose(),rows=report.native.refusals[0].summary.initialCandidates.rows;
 assert.deepEqual(rows.map(r=>r.eligible),[false,true]);
 for(const r of rows){assert.equal(r.eyeDiagnostics.usedForSelection,false);assert.equal(r.eyeDiagnostics.relativeEyeSeparation,null);assert.equal(r.eyeDiagnostics.candidate.eyes[0].reason,'single-pupil-unavailable');assert.equal(r.eyeDiagnostics.view.sha256,f.rows.find(a=>a.pointId===r.id).landmarks.sha256);}
 assert.deepEqual(await fs.readFile(f.selectionPath),before);
 await fs.appendFile(f.rows[1].landmarks.path,' ');const changed=await f.diagnose();assert.equal(changed.native.refusals[0].summary.initialCandidates,undefined);assert.ok(changed.evidenceUnavailable.some(e=>e.kind==='visionRaw-initial-summary'));
});
