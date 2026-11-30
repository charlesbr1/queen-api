import test from 'node:test';
import assert from 'node:assert/strict';
import {progressJournal} from '../lib/portrait-build/progress-journal.mjs';

test('delayed progress preserves snapshots and cannot replace a final state',async()=>{
  const written=[];let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const writer=progressJournal(async state=>{if(state.stage==='native')await gate;written.push(state);});
  const live={status:'running',stage:'native',tasks:[]};writer.record(live);
  live.stage='qualifyOral';live.tasks.push('reference');writer.record(live);
  live.status='failed';live.stage='qualifyOral';live.error='OBSERVATION_QUALITY';writer.record(live);
  await Promise.resolve();assert.deepEqual(written,[]);release();await writer.flush();
  assert.deepEqual(written,[{status:'running',stage:'native',tasks:[]},{status:'running',stage:'qualifyOral',tasks:['reference']},{status:'failed',stage:'qualifyOral',tasks:['reference'],error:'OBSERVATION_QUALITY'}]);
});

test('a failed durable write is surfaced by its owner before success can be published',async()=>{
  const error=Error('write failed');let calls=0;
  const writer=progressJournal(async()=>{calls++;throw error;});
  writer.record({status:'running'});writer.record({status:'complete'});
  await assert.rejects(writer.flush(),e=>e===error);assert.equal(calls,1);
  await assert.rejects(writer.flush(),e=>e===error);
});
