import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {readMaterialCache} from '../lib/portrait-authoring/material-cache.mjs';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
async function fixture(){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-material-cache-')));
 const write=async(name,value)=>{const p=path.join(root,name);await fs.writeFile(p,typeof value==='string'?value:JSON.stringify(value));return fileRecord(p);};
 const source=await write('source','source pixels'),backend=await write('backend','fixed backend'),image=await write('image','material pixels');
 const prep=await write('prep.json',{source});
 const generation=await write('generation.json',{schema:'queen.dental-crop-generation.v1',status:'complete',acquisition:'derived-mouth-crop-edit',image,preparation:prep,prompt:'exact prompt',recipe:{seed:86,backendManifest:backend,weightQuantization:{bits:4}}});
 const state={schema:'queen.independent-oral-acquisition.v1',status:'quality-exhausted',attempts:[{index:0,status:'rejected',source,image,generation,prompt:'exact prompt'}]};
 const manifest=await write('state.json',state),candidates=[{row:{rgb:source}}];return {write,state,file:manifest.path,candidates,backend,image,generation};
}
test('a closed acquisition imports photographs, not its acceptance or donor selection',async()=>{
 const f=await fixture();f.state.attempts[0].donor={path:'never-consume.queen'};await f.write('state.json',f.state);
 const c=await readMaterialCache(f.file,f.candidates,f.backend);assert.equal(c.entries.length,1);assert.equal(c.entries[0].origin,'cache');assert.deepEqual(c.entries[0].generation,f.generation);assert.equal(c.entries[0].donor,undefined);
});
test('live or oversized histories cannot become material caches',async()=>{
 const f=await fixture();f.state.status='running';await f.write('state.json',f.state);await assert.rejects(readMaterialCache(f.file,f.candidates,f.backend),/closed bounded/);
 f.state.status='quality-exhausted';f.state.attempts=Array(5).fill(f.state.attempts[0]);await f.write('state.json',f.state);await assert.rejects(readMaterialCache(f.file,f.candidates,f.backend),/closed bounded/);
});
test('changed images, foreign source poses and altered captions fail before reuse',async()=>{
 for(const kind of ['image','source','prompt','backend']){const f=await fixture();
  if(kind==='image')await fs.appendFile(f.image.path,'tampered');
  if(kind==='source')f.candidates=[];
  if(kind==='prompt'){f.state.attempts[0].prompt='different';await f.write('state.json',f.state);}
  if(kind==='backend')f.backend={...f.backend,sha256:'foreign'};
  await assert.rejects(readMaterialCache(f.file,f.candidates,f.backend));
 }
});
test('duplicate images cannot expand the cache qualification budget',async()=>{
 const f=await fixture();f.state.attempts.push({...f.state.attempts[0],index:1});await f.write('state.json',f.state);await assert.rejects(readMaterialCache(f.file,f.candidates,f.backend),/duplicate/);
});
