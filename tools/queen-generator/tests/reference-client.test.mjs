import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {bindReferenceClient,currentSourceClient} from '../lib/portrait-review/reference-client.mjs';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
test('review binds an explicit reader and survives a concurrent rebuild of its source',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-reader-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source.js'),descriptor=path.join(root,'reader.json');await fs.writeFile(source,'export const version="V1";');
 const record=await fileRecord(source);await fs.writeFile(descriptor,JSON.stringify({schema:'queen.reference-client.v1',client:record}));
 const out=path.join(root,'review');await fs.mkdir(out);const bound=await bindReferenceClient({descriptor,outputDir:out});
 assert.equal(bound.client.sha256,record.sha256);assert.equal(bound.source.path,source);assert.ok(bound.descriptor.sha256);
 await fs.writeFile(source,'export const version="new build";');assert.equal((await fileRecord(bound.client.path)).sha256,record.sha256);
 const other=path.join(root,'other');await fs.mkdir(other);await assert.rejects(bindReferenceClient({descriptor,outputDir:other}),{code:'HASH_MISMATCH'});
});
test('the default shared reader is also frozen before rendering',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-reader-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const dir=path.join(root,'packages/queen-client/dist');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'index.js'),'current verified reader');
 const out=path.join(root,'review');await fs.mkdir(out);const b=await bindReferenceClient({referenceRoot:root,outputDir:out});
 assert.equal(b.client.sha256,b.source.sha256);assert.notEqual(b.client.path,b.source.path);assert.equal(b.descriptor,undefined);
});

test('explicit V1 speech is frozen with its reader and survives concurrent source edits',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-speech-reader-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'client.js'),speech=path.join(root,'speech.js'),descriptor=path.join(root,'reader.json');
 await fs.writeFile(source,'export const version="V1";');await fs.writeFile(speech,'export const speech="V1";');
 const contract={schema:'queen.reference-client.v1',client:await fileRecord(source),speech:await fileRecord(speech)};
 await fs.writeFile(descriptor,JSON.stringify(contract));const out=path.join(root,'review');await fs.mkdir(out);
 const bound=await bindReferenceClient({descriptor,outputDir:out});assert.equal(bound.speech.sha256,contract.speech.sha256);
 await fs.writeFile(speech,'export const speech="concurrent update";');
 assert.equal((await fileRecord(bound.speech.path)).sha256,contract.speech.sha256);
 const other=path.join(root,'other');await fs.mkdir(other);
 await assert.rejects(bindReferenceClient({descriptor,outputDir:other}),{code:'HASH_MISMATCH'});
});
test('malformed optional speech is rejected before a reference folder is published',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-speech-contract-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'client.js'),descriptor=path.join(root,'reader.json');await fs.writeFile(source,'reader');
 const client=await fileRecord(source);
 for(const speech of [null,{path:'relative',sha256:'0'.repeat(64),bytes:1},{path:source,sha256:'bad',bytes:1}]) {
  await fs.writeFile(descriptor,JSON.stringify({schema:'queen.reference-client.v1',client,speech}));
  await assert.rejects(bindReferenceClient({descriptor,outputDir:root}),/reference speech descriptor/);
  await assert.rejects(fs.access(path.join(root,'reference-client')));
 }
});

test('current builds reject a stale dist fallback and bind the source graph instead',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-source-reader-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const write=async(name,text)=>{const p=path.join(root,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,text);return fileRecord(p);};
 await write('packages/queen-client/dist/index.js','stale dist');
 const reader=await write('frozen.js','source bundle'),entry=await write('packages/queen-client/src/index.ts','entry'),identity=await write('packages/queen-client/src/head/stable-appearance/observed-head-build-identity.mjs','identity');
 const sourceBinding=path.join(root,'binding.json');await fs.writeFile(sourceBinding,JSON.stringify({kind:'queen.frozen-public-reader.v1',reader,modules:[entry,identity]}));
 const out=path.join(root,'review');await fs.mkdir(out);
 await assert.rejects(bindReferenceClient({referenceRoot:root,currentSource:true,outputDir:out}),/explicit bundle\/module binding/);
 await assert.rejects(fs.access(path.join(out,'reference-client')));
 const bound=await bindReferenceClient({referenceRoot:root,currentSource:true,sourceBinding,outputDir:out});assert.equal(bound.client.sha256,reader.sha256);assert.equal(bound.currentSource,true);assert.equal(bound.modules.length,2);
 await assert.rejects(currentSourceClient({referenceRoot:root,sourceBinding,clientPath:path.join(root,'packages/queen-client/dist/index.js')}),{code:'HASH_MISMATCH'});
 await fs.appendFile(identity.path,'changed');await assert.rejects(currentSourceClient({referenceRoot:root,sourceBinding}),{code:'HASH_MISMATCH'});
});

test('a current source binding cannot omit its public entry or identity',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-source-graph-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const clientPath=path.join(root,'client.js');await fs.writeFile(clientPath,'bundle');const reader=await fileRecord(clientPath),sourceBinding=path.join(root,'binding.json');
 for(const modules of[[],[reader],[reader,reader]]){await fs.writeFile(sourceBinding,JSON.stringify({kind:'queen.frozen-public-reader.v1',reader,modules}));await assert.rejects(currentSourceClient({referenceRoot:root,sourceBinding}),/module graph|entry or build identity|Duplicate/);}
});
