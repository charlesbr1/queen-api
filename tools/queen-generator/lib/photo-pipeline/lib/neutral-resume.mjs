import path from 'node:path';
import {fileRecord,readJson,freshJson,canonical,within,verifyTree,fingerprint} from './files.mjs';
import {requireThat} from './errors.mjs';

/** Explicit continuation of an unfinished neutral stage. The caller seals a
 * quiescent job before changing its execution code. Completed photographs and
 * captions retain their original paths and provenance; no cache is imported. */
export async function applyNeutralCheckpoint(ctx,state,checkpoint,journalRecord){
 requireThat(ctx.runtime.resume&&within(ctx.out,checkpoint?.path??''),'RESUME_MISMATCH','Same-job continuation checkpoint required');
 const {value:c,record}=await readJson(checkpoint.path,{expected:checkpoint});
 requireThat(c.schema==='queen.neutral-continuation.v1'&&c.destination===ctx.out&&c.nextFingerprint===ctx.identity&&c.previousFingerprint===state.fingerprint&&
  c.sourceSha256===ctx.photoRecord.sha256&&c.previousJournal?.sha256===journalRecord.sha256&&c.previousJournal?.bytes===journalRecord.bytes&&
  c.stage?.stage==='visionRaw'&&state.running?.stage==='visionRaw'&&c.stage.attempt===state.running.attempt&&
  /^stages\/visionRaw\/[a-f0-9-]{36}$/.test(c.stage.attempt)&&ctx.stages[state.completed.length]==='visionRaw'&&
  !state.finishedAt&&!state.neutralIncomplete&&state.status==='running',
  'RESUME_MISMATCH','Checkpoint must bind this unfinished neutral stage, source, journal and next code fingerprint');
 requireThat(within(ctx.out,c.previousJournal.path),'RESUME_MISMATCH','Preserved journal escaped its job');
 const old=await readJson(c.previousJournal.path,{expected:c.previousJournal});
 requireThat(old.value.sha256===fingerprint(state)&&canonical(old.value.state)===canonical(state),'RESUME_MISMATCH','Preserved journal differs');
 const stage=path.join(ctx.out,c.stage.attempt);await verifyTree(stage,c.stage.files,{packOutput:true});
 requireThat(!c.stage.files.some(r=>['output/receipt.json','output/neutral-selection.json','output/neutral-selection.failed.json'].includes(r.file)),
  'RESUME_MISMATCH','A closed neutral selection cannot be replayed');
 requireThat(!c.stage.files.some(r=>/^output\/(acquisition-|neutral-correction-)/.test(r.file)),'RESUME_MISMATCH','Resume of an already invoked local correction requires its own checkpoint contract');
 state.continuations=[...(state.continuations??[]),record];state.fingerprint=ctx.identity;
 state.neutralIncomplete={attempt:c.stage.attempt,files:c.stage.files};
 return record;
}
export async function resumedNeutralFile(ctx,file){
 const expected=ctx.resumeNeutralFiles?.get(path.resolve(file));
 return expected?fileRecord(file,{expected}):null;
}
export async function neutralJson(ctx,file,value){
 const record=await resumedNeutralFile(ctx,file);
 if(!record)return freshJson(file,value);
 requireThat(canonical((await readJson(file,{expected:record})).value)===canonical(value),'RESUME_MISMATCH','Resumed neutral input or assessment differs');
}
