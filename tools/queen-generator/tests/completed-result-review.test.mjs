import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {sha,fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {completedPortraitResult,completedPortraitBuild,reviewMode} from '../lib/portrait-review/completed-result.mjs';
test('candidate evaluation has distinct provenance and cannot accept generation inputs',()=>{
 assert.equal(reviewMode({'evaluate-result':'result.json'}),'candidate-evaluation');
 assert.equal(reviewMode({'review-only':true}),'reference-evaluation');
 assert.equal(reviewMode({manifest:'m',photo:'p',subject:'s'}),'fresh-photo-only');
 for(const o of [{},{'evaluate-result':'r','review-only':true},{'evaluate-result':'r',photo:'p'},{'review-only':true,manifest:'m'}])assert.throws(()=>reviewMode(o));
});
test('only complete matching executions and unchanged archive bytes can enter a new read-only evaluation',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-result-review-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const output=root+'/portrait.queen',bytes=Buffer.from('synthetic binding fixture, not a portrait'),outputSha256=sha(bytes),executionJournal=root+'/execution.json';await fs.writeFile(output,bytes);
 const result={schema:'queen.head.result.v1',headOnly:false,autonomyEvidence:{compiled:true,kind:'fresh-photo-only'},output,outputSha256,executionJournal};
 const execution={schema:'queen.portrait-execution.v1',status:'complete',outputSha256,evidence:{kind:'fresh-photo-only'}};
 const save=(name,data)=>fs.writeFile(root+'/'+name,JSON.stringify(data));
 await save('result.json',result);await save('execution.json',execution);await save('status.json',{status:'complete',outputSha256});await save('identity.json',{schema:'queen.current-portrait-job.v1',subject:'synthetic'});
 const check=await completedPortraitResult(root+'/result.json');assert.equal(check.generationStarted,false);assert.equal(check.generationResumed,false);assert.equal(check.visualAccepted,false);assert.equal(check.originKind,'fresh-photo-only');assert.equal(check.archive.sha256,outputSha256);
 await save('result.json',{...result,outputSha256:undefined});await assert.rejects(completedPortraitResult(root+'/result.json'),/bound portrait/);await save('result.json',result);
 await save('execution.json',{...execution,status:'failed'});await assert.rejects(completedPortraitResult(root+'/result.json'),/execution differs/);
 await save('execution.json',execution);await save('result.json',{...result,output:'/tmp/foreign.queen'});await assert.rejects(completedPortraitResult(root+'/result.json'),/bound portrait/);
 await save('result.json',result);await fs.writeFile(output,Buffer.from('changed'));await assert.rejects(completedPortraitResult(root+'/result.json'));
});

test('component review is exclusive and never takes generation inputs',()=>{
 assert.equal(reviewMode({'evaluate-build':'receipt.json'}),'component-build-evaluation');
 for(const o of [{'evaluate-build':'b','evaluate-result':'r'},{'evaluate-build':'b','review-only':true},
                 {'evaluate-build':'b',manifest:'m'},{'evaluate-build':'b',photo:'p'},{'evaluate-build':'b',subject:'s'}])
  assert.throws(()=>reviewMode(o));
});
test('component review authenticates inputs and output without fabricating a generation result',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-component-review-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const make=async(name,data)=>{const p=path.join(root,name);await fs.writeFile(p,data);return fileRecord(p,{packOutput:name.endsWith('.queen')});};
 const originalPhoto=await make('photo.jpg','synthetic binding fixture; not a photo');
 const measuredNativeArchive=await make('native.queen','synthetic binding fixture; not a portrait');
 const frontalCrop=await make('crop.png','synthetic binding fixture; not a crop');
 const nativeMatting=await make('matting.json','{}');
 const authored={schema:'queen.portrait-authoring-inputs.v2',subject:'synthetic',sourcePhotoSha256:originalPhoto.sha256};
 const authoringInput=await make('inputs.json',JSON.stringify(authored));
 const output=await make('synthetic.queen','synthetic binding fixture; actual decode belongs to the V1 review');
 const build={schema:'queen.current-portrait-build.v1',status:'complete',format:'queen.portrait.runtime.v3',acceptedArchiveUsedAsInput:false,
  originalPhoto,measuredNativeArchive,frontalCrop,nativeMatting,authoringInput,output};
 const receipt=root+'/receipt.json',save=b=>fs.writeFile(receipt,JSON.stringify(b));await save(build);
 const result=await completedPortraitBuild(receipt);
 assert.equal(result.originKind,'component-build');assert.equal(result.subject,'synthetic');assert.deepEqual(result.archive,output);
 for(const key of ['generationStarted','generationResumed','freshOriginalOnly','fullAutonomyDemonstrated','visualAccepted'])assert.equal(result[key],false);
 assert.deepEqual(result.proofs.inputs.originalPhoto,originalPhoto);
 for(const version of [4,5,6,7]){await save({...build,format:'queen.portrait.runtime.v'+version});const newer=await completedPortraitBuild(receipt);assert.equal(newer.archive.sha256,output.sha256);assert.equal(newer.visualAccepted,false);}
 // No result/status/identity/execution envelope is present or invented.
 assert.equal((await fs.readdir(root)).some(p=>['result.json','status.json','identity.json','execution.json'].includes(p)),false);
 for(const override of [{status:'running'},{acceptedArchiveUsedAsInput:true},{format:'queen.portrait.unknown'},
                       {output:{...output,path:path.join(path.dirname(root),'external.queen')}},{originalPhoto:{path:originalPhoto.path}}]){
  await save({...build,...override});await assert.rejects(completedPortraitBuild(receipt));
 }
 await save(build);await fs.writeFile(originalPhoto.path,'changed');await assert.rejects(completedPortraitBuild(receipt));
 await fs.writeFile(originalPhoto.path,'synthetic binding fixture; not a photo');
 const foreignAuthor=await make('foreign-inputs.json',JSON.stringify({...authored,sourcePhotoSha256:'0'.repeat(64)}));
 await save({...build,authoringInput:foreignAuthor});await assert.rejects(completedPortraitBuild(receipt),/another source/);
 await save(build);await fs.writeFile(output.path,'changed');await assert.rejects(completedPortraitBuild(receipt));
});
