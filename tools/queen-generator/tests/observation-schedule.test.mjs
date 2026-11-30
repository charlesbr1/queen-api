import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {scheduleObservationJobs} from '../lib/portrait-authoring/schedule.mjs';

const requests=JSON.parse(await fs.readFile(new URL('../lib/portrait-authoring/requests.json',import.meta.url)));
const floors=JSON.parse(await fs.readFile(new URL('../lib/portrait-authoring/oral-floor-requests.json',import.meta.url)));
const jobs=Object.entries(requests.grids).flatMap(([angle,rows])=>rows.map(frame=>({key:'grid-'+frame.id,kind:'grid',angle,frame})));
jobs.push({key:'mandible',kind:'mandible',angle:'front',frame:requests.mandible});
jobs.push(...floors.map(({angle,prompt})=>({key:'floor-'+angle,angle,kind:'floor',frame:{prompt,expression:{jawOpen:1,mouthWidth:0}}})));

test('every intermediate state is scheduled after its own generated endpoints',()=>{
  const scheduled=scheduleObservationJobs(jobs);
  for(const [index,job] of scheduled.entries()) {
    if(job.kind!=='grid'||job.frame.expression.jawOpen!==.5)continue;
    const endpoints=scheduled.filter(other=>other.kind==='grid'&&other.angle===job.angle&&
      other.frame.expression.mouthWidth===job.frame.expression.mouthWidth&&other.frame.expression.jawOpen!==.5);
    assert.ok(endpoints.some(other=>other.frame.expression.jawOpen===1),job.key+' needs an open endpoint');
    for(const endpoint of endpoints)assert.ok(scheduled.indexOf(endpoint)<index,job.key+' precedes '+endpoint.key);
  }
});

test('scheduling preserves all forty-four requests and early material acquisition',()=>{
  const before=structuredClone(jobs),scheduled=scheduleObservationJobs(jobs);
  assert.deepEqual(jobs,before);assert.equal(scheduled.length,44);
  assert.deepEqual(new Set(scheduled),new Set(jobs));
  assert.equal(scheduled[0].key,'grid-down-neutral-open');
  const firstGeneralSmall=scheduled.findIndex(j=>j.kind==='grid'&&j.frame.expression.jawOpen===.5&&j.key!=='grid-front-neutral-small');
  for(const j of scheduled.filter(j=>j.kind!=='grid'))assert.ok(scheduled.indexOf(j)<firstGeneralSmall);
  assert.deepEqual(scheduleObservationJobs(scheduled),scheduled);
});
