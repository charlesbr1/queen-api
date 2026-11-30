import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {requireObservedPhotoRecipe} from '../lib/photo-pipeline/lib/observed-policy.mjs';

test('public generation refuses the rejected guide and old atlas paths',()=>{
  for(const runtime of [undefined, {}, {recipe:{flux:{inputMode:'warped-guide'}}},
    {recipe:{flux:{inputMode:'original-photo-only'}}}])
    assert.throws(()=>requireObservedPhotoRecipe(runtime), /original-photo FLUX observations/);
  assert.doesNotThrow(()=>requireObservedPhotoRecipe({recipe:{flux:{inputMode:'original-photo-only'},observedBank:{}}}));
});

test('public CLI/API entry points describe the current diagnostic contract',()=>{
  for(const script of ['generate.mjs','serve-generator.mjs']){
    const result=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/'+script,import.meta.url)),'--help'],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    assert.doesNotMatch(result.stdout,/SHARP|\.queen v7|photo -> v7/);
    assert.match(result.stdout,/--manifest/);
    if(script==='serve-generator.mjs'){assert.match(result.stdout,/queen-generator-api/);assert.doesNotMatch(result.stdout,/--until/);}
  }
});
