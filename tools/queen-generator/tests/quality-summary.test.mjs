import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeObservationQuality,generationEvidenceKind} from '../lib/portrait-build/quality-summary.mjs';
test('fresh, reused and resumed runs cannot be conflated',()=>{
 assert.equal(generationEvidenceKind({}).kind,'fresh-photo-only');
 for(const input of [{nativeJob:'x'},{observationCache:'x'},{oralMaterialCache:'x'},{runtime:{rawViewCache:'x'}}])assert.equal(generationEvidenceKind(input).kind,'cached-observations');
 assert.equal(generationEvidenceKind({resume:true}).kind,'resumed-job');
});
test('summary counts real retry outcomes and keeps cache origin visible',()=>{
 const row=(attempt,status,origin='generated')=>({attempt,status,origin,reasons:status==='rejected'?[{code:'mouth-over-open'}]:[]});
 const q=summarizeObservationQuality({status:'quality-exhausted',frames:[{key:'a',attempts:[row(1,'accepted','cache')]},{key:'b',attempts:[row(1,'rejected'),row(2,'accepted')]},{key:'c',attempts:[row(1,'rejected'),row(2,'rejected')]}]});
 assert.deepEqual(q.counts,{roles:3,observedRoles:3,firstCandidate:1,afterRetry:1,rejected:1,unfinished:0,acceptedFromCache:1,acceptedFromResume:0,acceptedAfterRoleAssignment:0,newPhotographs:4,reusedPhotographs:1,unqualifiedPhotographs:0});assert.equal(q.visualAccepted,false);assert.equal(q.firstCandidateIsNotFreshInference,true);
 assert.deepEqual(q.failures,[{key:'c',reasons:['mouth-over-open']}]);
});

test('an interrupted or unvisited role is not falsely counted as a rejection',()=>{
 const report={expectedRoles:44,status:'interrupted',frames:[{key:'a',status:'running',attempts:[{attempt:1,status:'rejected',origin:'generated'}]}]};
 const q=summarizeObservationQuality(report);assert.equal(q.counts.rejected,0);assert.equal(q.counts.unfinished,44);
 report.frames[0].attempts[0].origin=undefined;assert.throws(()=>summarizeObservationQuality(report),/provenance/);
});

test('a produced photo survives measurement failure without becoming a quality pass',()=>{
 const report={status:'error',expectedRoles:44,frames:[{key:'a',status:'running',attempts:[],acquisitions:[{origin:'generated'}]}]};
 const q=summarizeObservationQuality(report);
 assert.equal(q.counts.newPhotographs,1);assert.equal(q.counts.unqualifiedPhotographs,1);
 assert.equal(q.counts.unfinished,44);assert.equal(q.counts.rejected,0);assert.equal(q.counts.firstCandidate,0);
 assert.equal(q.visualAccepted,false);
 report.frames[0].acquisitions.push({origin:'generated'});
 assert.throws(()=>summarizeObservationQuality(report),/acquisitions/);
});
test('qualification cannot silently replace its acquisition or provenance',()=>{
 const r={path:'/test/image',sha256:'a'.repeat(64),bytes:5};
 const acquisition={origin:'generated',sourceId:'image',seconds:1,evidence:{request:r,receipt:r,image:r}};
 const frame={key:'a',attempts:[{...acquisition,attempt:1,status:'accepted'}],acquisitions:[structuredClone(acquisition)]};
 assert.equal(summarizeObservationQuality({frames:[frame]}).counts.newPhotographs,1);
 frame.acquisitions[0].evidence.image.sha256='b'.repeat(64);
 assert.throws(()=>summarizeObservationQuality({frames:[frame]}),/provenance disagree/);
 frame.acquisitions=[];
 assert.throws(()=>summarizeObservationQuality({frames:[frame]}),/acquisitions/);
});


test('caption cost remains visible before a photograph exists and on failed jobs',()=>{
 const caption={slot:1,origin:'generated',seconds:74.1,evidence:{sha256:'a'.repeat(64)}};
 const report={status:'error',expectedRoles:44,frames:[{key:'floor-left',attempts:[],acquisitions:[],promptExpansions:[caption]}]};
 let q=summarizeObservationQuality(report);
 assert.deepEqual(q.captionPreparation,{generated:1,reused:0,inferenceSeconds:74.1,rejectedBeforePhotography:0});
 assert.equal(q.counts.newPhotographs,0);assert.equal(q.counts.unfinished,44);assert.equal(q.visualAccepted,false);
 caption.origin='resumed';q=summarizeObservationQuality(report);
 assert.deepEqual(q.captionPreparation,{generated:0,reused:1,inferenceSeconds:0,rejectedBeforePhotography:0});
 caption.slot=5;assert.throws(()=>summarizeObservationQuality(report),/caption provenance/);
});
test('caption preparation has a separate four-slot budget and cannot duplicate inference cost',()=>{
 const caption={slot:1,origin:'generated',seconds:1,evidence:{sha256:'a'.repeat(64)}};
 const report={frames:[{key:'floor-left',attempts:[],promptExpansions:[caption,{...caption,slot:2}]}]};
 assert.throws(()=>summarizeObservationQuality(report),/Duplicate caption inference/);
 report.frames[0].promptExpansions=Array.from({length:5},(_,i)=>({...caption,slot:i+1}));
 assert.throws(()=>summarizeObservationQuality(report),/Unbounded caption/);
});


test('first new photographs after cache refusals are counted separately from original-only success',()=>{
 const row=(attempt,status,origin)=>({attempt,status,origin});
 const q=summarizeObservationQuality({status:'quality-exhausted',frames:[
  {key:'cached',status:'accepted',attempts:[row(1,'accepted','cache')]},
  {key:'first-new',status:'accepted',attempts:[row(1,'rejected','cache'),row(2,'accepted','generated')]},
  {key:'retry',status:'accepted',attempts:[row(1,'rejected','generated'),row(2,'accepted','generated')]},
  {key:'failed',status:'rejected',attempts:[row(1,'rejected','resumed'),row(2,'rejected','generated')]}
 ]});
 assert.deepEqual(q.newInferenceOutcomes,{rolesAttempted:3,firstNewPhotoAccepted:1,afterNewRetryAccepted:1,
  failedRoles:1,unfinishedRoles:0,precededByReusedCandidates:2,photographsQualified:4,photographsRejected:2,photographsUnqualified:0,recoveredByRoleAssignment:0});
 assert.equal(q.counts.firstCandidate,1);assert.equal(q.counts.afterRetry,2);
});
test('a new photo without a measurement has no fabricated acceptance or refusal',()=>{
 const q=summarizeObservationQuality({status:'error',expectedRoles:44,frames:[{key:'pending',status:'running',attempts:[],acquisitions:[{origin:'generated'}]}]});
 assert.deepEqual(q.newInferenceOutcomes,{rolesAttempted:1,firstNewPhotoAccepted:0,afterNewRetryAccepted:0,
  failedRoles:0,unfinishedRoles:1,precededByReusedCandidates:0,photographsQualified:0,photographsRejected:0,photographsUnqualified:1,recoveredByRoleAssignment:0});
});


test('a caption retained by cache requalification costs no preparation slot or inference',()=>{
 const proof={path:'/cache/caption/evidence.json',sha256:'a'.repeat(64),bytes:123};
 const frame={key:'cached',status:'accepted',attempts:[{attempt:1,status:'accepted',origin:'cache'}],
  promptExpansions:[{origin:'cache',seconds:0,evidence:proof}]};
 const q=summarizeObservationQuality({frames:[frame]});
 assert.deepEqual(q.captionPreparation,{generated:0,reused:1,inferenceSeconds:0,rejectedBeforePhotography:0});
 assert.equal(q.counts.acceptedFromCache,1);assert.equal(q.counts.newPhotographs,0);
 assert.equal(q.newInferenceOutcomes.firstNewPhotoAccepted,0);
});
test('four cached captions do not consume the four bounded new preparation slots',()=>{
 const cached=Array.from({length:4},(_,i)=>({origin:'cache',seconds:0,evidence:{sha256:String(i).repeat(64)}}));
 const prepared=Array.from({length:4},(_,i)=>({slot:i+1,origin:'generated',seconds:10,evidence:{sha256:String(i+4).repeat(64)}}));
 const report={frames:[{key:'pending',attempts:[],promptExpansions:[...cached,...prepared]}]};
 assert.deepEqual(summarizeObservationQuality(report).captionPreparation,{generated:4,reused:4,inferenceSeconds:40,rejectedBeforePhotography:0});
 report.frames[0].promptExpansions=[...cached,prepared[0],{...prepared[0],slot:2}];
 assert.throws(()=>summarizeObservationQuality(report),/Duplicate caption inference/);
});
test('cache caption records cannot extend a budget or claim new inference cost',()=>{
 const caption={origin:'cache',seconds:0,evidence:{sha256:'a'.repeat(64)}};
 const frame={key:'pending',attempts:[],promptExpansions:[caption]};
 for(const change of [{seconds:1},{slot:1},{evidence:{sha256:'bad'}}]) {
  frame.promptExpansions=[{...caption,...change}];
  assert.throws(()=>summarizeObservationQuality({frames:[frame]}),/caption provenance/);
 }
 frame.promptExpansions=Array.from({length:5},()=>({...caption}));
 assert.throws(()=>summarizeObservationQuality({frames:[frame]}),/Unbounded caption/);
 frame.promptExpansions=[caption,...Array.from({length:5},(_,i)=>({slot:i+1,origin:'generated',seconds:1,evidence:{sha256:String(i).repeat(64)}}))];
 assert.throws(()=>summarizeObservationQuality({frames:[frame]}),/Unbounded caption/);
});

 test('paired reassignment preserves the failed inference and does not claim a new first-pass success',()=>{
 const frame={key:'small',status:'accepted',acceptedAttempt:1,roleAssignment:{sha256:'a'.repeat(64)},
  attempts:[{attempt:1,status:'rejected',origin:'generated',reasons:[{code:'speech-phase-order'}]}]};
 const q=summarizeObservationQuality({status:'complete',frames:[frame]});
 assert.equal(q.counts.acceptedAfterRoleAssignment,1);assert.equal(q.counts.afterRetry,1);
 assert.equal(q.counts.firstCandidate,0);assert.equal(q.counts.rejected,0);assert.equal(q.counts.newPhotographs,1);
 assert.equal(q.newInferenceOutcomes.photographsRejected,1);assert.equal(q.newInferenceOutcomes.recoveredByRoleAssignment,1);
 assert.equal(q.newInferenceOutcomes.firstNewPhotoAccepted,0);assert.equal(q.newInferenceOutcomes.unfinishedRoles,0);
 frame.status='rejected';assert.throws(()=>summarizeObservationQuality({frames:[frame]}),/paired role/);
 });

test('caption-only refusals retain their cost and never become image attempts',()=>{
 const report={status:'quality-exhausted',expectedRoles:1,frames:[{key:'mandible',status:'rejected',attempts:[],acquisitions:[],
  promptExpansions:[{slot:1,origin:'generated',seconds:4,evidence:{sha256:'a'.repeat(64)}}],
  captionRefusals:[{slot:1,evidence:{sha256:'b'.repeat(64)}}]}]};
 const q=summarizeObservationQuality(report);
 assert.equal(q.counts.rejected,1);assert.equal(q.counts.newPhotographs,0);
 assert.equal(q.captionPreparation.rejectedBeforePhotography,1);assert.equal(q.captionPreparation.inferenceSeconds,4);
 assert.deepEqual(q.failures[0].reasons,['contradictory-oral-caption']);
 report.frames[0].captionRefusals[0].slot=2;
 assert.throws(()=>summarizeObservationQuality(report),/rejected-caption provenance/);
});

test('first photographed success after a caption refusal is a role retry',()=>{
 const q=summarizeObservationQuality({frames:[{key:'mandible',status:'accepted',
  attempts:[{attempt:1,status:'accepted',origin:'generated'}],
  promptExpansions:[{slot:1,origin:'generated',seconds:4,evidence:{sha256:'a'.repeat(64)}},{slot:2,origin:'generated',seconds:5,evidence:{sha256:'c'.repeat(64)}}],
  captionRefusals:[{slot:1,evidence:{sha256:'b'.repeat(64)}}]}]});
 assert.equal(q.counts.firstCandidate,0);assert.equal(q.counts.afterRetry,1);
 assert.equal(q.newInferenceOutcomes.firstNewPhotoAccepted,1);
 assert.equal(q.captionPreparation.rejectedBeforePhotography,1);
});

test('independent pose summaries keep material refusals visible without labelling good poses unfinished',()=>{
 const reasons=[{code:'upper-material-support'}],hash='a'.repeat(64),attempt={attempt:1,status:'rejected',origin:'generated',reasons,
  components:{pose:{status:'accepted',reasons:[]},material:{status:'rejected',reasons}},evidence:{image:{sha256:hash}}};
 const frame={key:'grid-front-neutral-open',status:'accepted',acceptedAttempt:1,attempts:[attempt],poseAdmission:{kind:'separate-pose-v1',status:'accepted',materialStatus:'pending',sourceSha256:hash}};
 const q=summarizeObservationQuality({oralStrategy:'separate-oral-materials-v1',materialStatus:'pending-independent-acquisition',frames:[frame]});
 assert.equal(q.counts.firstCandidate,1);assert.equal(q.counts.unfinished,0);assert.equal(q.newInferenceOutcomes.firstNewPhotoAccepted,1);
 assert.equal(q.qualificationScope,'pose-only');assert.equal(q.combinedRefusalsPreserved,1);assert.equal(attempt.status,'rejected');assert.equal(q.visualAccepted,false);
 frame.poseAdmission.sourceSha256='b'.repeat(64);assert.throws(()=>summarizeObservationQuality({oralStrategy:'separate-oral-materials-v1',frames:[frame]}),/admission differs/);
});
