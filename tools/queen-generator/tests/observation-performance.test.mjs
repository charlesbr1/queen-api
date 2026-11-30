import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

test('resident edit/inpaint and authenticated reference reuse preserve algorithms and evidence',()=>{
  const result=spawnSync('python3',[path.join(import.meta.dirname,'observation-performance.test.py')],{
    encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});
