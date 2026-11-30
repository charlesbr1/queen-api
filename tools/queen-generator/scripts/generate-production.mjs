#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {parseArgs} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {fileRecord, readJson} from '../lib/photo-pipeline/lib/files.mjs';
import {checkSubject} from '../lib/portrait-build/generate.mjs';

const {values: options} = parseArgs({strict: true, options:
  {...Object.fromEntries(['manifest', 'batch', 'output-root', 'wait-for-native', 'wait-timeout-ms'].map(key => [key, {type: 'string'}])), 'pilot-review':{type:'boolean'}}});
for (const key of ['manifest', 'batch', 'output-root']) if (!options[key]) throw Error('Missing --' + key);
const root = path.resolve(options['output-root']);
const {value: batch} = await readJson(path.resolve(options.batch));
const subjects = new Set();
if(!Array.isArray(batch.portraits)||batch.portraits.length===0)throw Error('A nonempty portrait batch is required');
for (const portrait of batch.portraits) {
  checkSubject(portrait.subject);
  if (subjects.has(portrait.subject)) throw Error('Duplicate production subject');
  subjects.add(portrait.subject);
  await fileRecord(portrait.photo, {expected: {sha256: portrait.photoSha256, bytes: portrait.photoBytes}});
}
await fs.mkdir(root, {recursive: true});
const progress = {schema: 'queen.production-progress.v1', status: 'running', startedAt: new Date().toISOString(),
  portraits: batch.portraits.map(row => ({subject: row.subject, status: 'pending'}))};
async function save() {
  progress.updatedAt = new Date().toISOString();
  await fs.writeFile(path.join(root, 'progress.tmp'), JSON.stringify(progress, null, 2) + '\n');
  await fs.rename(path.join(root, 'progress.tmp'), path.join(root, 'progress.json'));
}
await save();
const waitTimeout=Number(options['wait-timeout-ms']??1800000);
if(!Number.isSafeInteger(waitTimeout)||waitTimeout<1||waitTimeout>3600000)throw Error('Wait timeout must be 1..3600000 ms');

let child;
let stopped = false;
const stop = () => { stopped = true; child?.kill('SIGTERM'); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
try {
  if (options['wait-for-native']) {
    const deadline=Date.now()+waitTimeout;
    while ((await readJson(path.join(path.resolve(options['wait-for-native']), 'head-job.json'))).value.state.status === 'running') {
      if(stopped)break;
    if(Date.now()>=deadline)throw Error('Native wait budget exhausted');
      await delay(Math.min(5000,Math.max(1,deadline-Date.now())));
    }
  }
  for (const [index, portrait] of batch.portraits.entries()) {
    if (stopped) break;
    const status = progress.portraits[index];
    status.status = 'running'; status.startedAt = new Date().toISOString();
    await save();
    const output = path.join(root, portrait.subject);
    const log = await fs.open(path.join(root, portrait.subject + '.log'), 'a', 0o600);
    const args = [path.join(import.meta.dirname, 'generate.mjs'), '--manifest', path.resolve(options.manifest),
      '--photo', portrait.photo, '--subject', portrait.subject, '--output-dir', output];
    try { await fs.access(output); args.push('--resume'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (portrait.nativeJob) args.push('--native-job', portrait.nativeJob);
    if (portrait.observationCache) args.push('--observation-cache', portrait.observationCache);
    child = spawn(process.execPath, args, {stdio: ['ignore', log.fd, log.fd]});
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({code, signal}));
    });
    await log.close(); child = undefined;
    status.finishedAt = new Date().toISOString();
    status.status = exit.code === 0 ? 'generated-awaiting-review' : stopped ? 'interrupted' : 'failed';
    status.exit = exit;
    if (exit.code === 0) {
      const result = (await readJson(path.join(output, 'result.json'))).value;
      status.output = result.output; status.sha256 = result.outputSha256; status.metrics = result.metrics; status.autonomyEvidence=result.autonomyEvidence;
    }
    await save();
    console.log(JSON.stringify(status));
    // A failed portrait can reveal a systematic model or environment problem.
    // Preserve pending subjects and stop instead of consuming the whole batch.
    if (exit.code !== 0) break;
    if (index === 0 && options['pilot-review']) {
      // Optional explicit evaluation gate, identical for every subject. Missing
      // evidence returns control immediately; no unattended infinite polling.
      const reviewFile=path.join(root,portrait.subject+'.visual-review.json');
      let review;
      try { review=(await readJson(reviewFile)).value; }
      catch(error) {if(error.code!=='ENOENT')throw error;}
      if(review && review.outputSha256!==status.sha256)throw Error('Pilot review belongs to another generated archive');
      if(review?.gpuPassed!==true||review?.visualPassed!==true){
        progress.status='awaiting-pilot-review';await save();break;
      }
    }
  }
} catch (error) {
  progress.error = error.message;
  throw error;
} finally {
  process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  progress.status = stopped ? 'interrupted' : progress.status==='awaiting-pilot-review'?'awaiting-pilot-review':progress.portraits.every(row => row.status === 'generated-awaiting-review')
    ? 'generated-awaiting-review' : 'needs-attention';
  await save();
  if(progress.status==='needs-attention')process.exitCode=1;
  if(progress.status==='awaiting-pilot-review')process.exitCode=2;
}
