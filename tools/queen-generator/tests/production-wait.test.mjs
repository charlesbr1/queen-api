import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('native wait exhausts its budget and records attention without launching a portrait', async t => {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-wait-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const photo = path.join(root,'photo.jpg'), batch = path.join(root,'batch.json');
  const bytes = Buffer.from('Not inferred: the prerequisite never completed');
  await fs.writeFile(photo,bytes);
  await fs.writeFile(batch,JSON.stringify({portraits:[{subject:'arbitrary-subject',photo,photoBytes:bytes.length,photoSha256:createHash('sha256').update(bytes).digest('hex')}]}));
  await fs.writeFile(path.join(root,'head-job.json'),JSON.stringify({state:{status:'running'}}));
  const out=path.join(root,'batch');
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/generate-production.mjs',import.meta.url)),
    '--manifest',path.join(root,'unused.json'),'--batch',batch,'--output-root',out,
    '--wait-for-native',root,'--wait-timeout-ms','10'],{encoding:'utf8',timeout:10000});
  assert.equal(result.status,1,result.stderr);
  const state=JSON.parse(await fs.readFile(path.join(out,'progress.json')));
  assert.equal(state.status,'needs-attention');assert.match(state.error,/wait budget exhausted/);
  assert.equal(state.portraits[0].status,'pending');
  await assert.rejects(fs.access(path.join(out,'arbitrary-subject')),{code:'ENOENT'});
});
