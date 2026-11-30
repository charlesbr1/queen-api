import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {auditNativeSourceChain,buildNativeSourceChain,NATIVE_SOURCE_CHAIN_INPUTS} from '../lib/portrait-build/native-source-chain.mjs';

async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-native-source-chain-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const write=async(name,value)=>{const p=path.join(root,name),bytes=Buffer.from(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value));await fs.writeFile(p,bytes);return{path:p,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};};
 const original=await write('original.jpg','native'),guide=await write('guide.png','guide'),reference=await write('reference.png','reference');
 const approval=await write('approval.json',{status:'user_approved',original:original.path,sha256:original.sha256,nativeBytesUnmodified:true,approvedAt:'2026-10-01T00:00:00Z',width:1024,height:1024});
 const prep=await write('preparation.json',{schema:'queen.head.photo-preparation.v1',inputs:{input:original},outputs:{neutralGrayGuide:guide},gatePass:true,sourceRgbUnchanged:true,targetPackUsed:false,generationRun:false});
 const wrapper=await write('wrapper.json',{schema:'queen.native-approved-base-preparation.v1',originalSource:original,baseApproval:approval,preparation:prep,neutralGrayGuide:guide});
 const normal=await write('normalization.json',{schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',originalPreserved:true,creativeRetouch:false,source:guide,output:reference});
 const base=await write('base.json',{original,approved:original,approval,preparation:wrapper,reference,referenceNormalization:normal});
 const manifest={kind:'queen.native-portrait-source-chain.v1',subject:'subject-a',base,inputs:Object.fromEntries(NATIVE_SOURCE_CHAIN_INPUTS.map(k=>[k,null])),observedHead:null};
 return{root,write,manifest,reference};
}
test('missing native ingredients remain explicit and refuse before any build output',async t=>{
 const f=await fixture(t),input=(await f.write('input.json',f.manifest)).path;
 const {report}=await auditNativeSourceChain(input);assert.equal(report.ready,false);assert.deepEqual(report.missing,NATIVE_SOURCE_CHAIN_INPUTS);
 const out=path.join(f.root,'output');await assert.rejects(buildNativeSourceChain({input,outputDir:out,runtime:{}}),/incomplete/);
 await assert.rejects(fs.stat(out),{code:'ENOENT'});
});
test('an external completed avatar cannot be supplied as a source-chain shortcut',async t=>{
 const f=await fixture(t);let input=await f.write('input.json',{...f.manifest,source:'finished.queen'});
 await assert.rejects(auditNativeSourceChain(input.path),/external archives/);
 f.manifest.inputs.headFields=await f.write('finished.queen','archive');input=await f.write('input.json',f.manifest);
 await assert.rejects(auditNativeSourceChain(input.path),/Avatar packs/);
});
test('foreign oral authoring and changed declared files are rejected before compilation',async t=>{
 const f=await fixture(t);f.manifest.inputs.authoring=await f.write('authoring.json',{schema:'queen.portrait-authoring-inputs.v2',subject:'another-subject',sourcePhotoSha256:'0'.repeat(64),measurements:[1,2,3,4,5]});
 let input=await f.write('input.json',f.manifest);await assert.rejects(auditNativeSourceChain(input.path),/another subject/);
 await fs.writeFile(f.manifest.inputs.authoring.path,'changed');await assert.rejects(auditNativeSourceChain(input.path),/hash|length|changed|mismatch/i);
});
test('all mandatory role keys must be declared even while acquisitions are pending',async t=>{
 const f=await fixture(t);delete f.manifest.inputs.eyelidMeasurements;
 await assert.rejects(auditNativeSourceChain((await f.write('input.json',f.manifest)).path),/complete input role inventory/);
});
test('the frontal PNG crop is verified as binary input and still rejects changed bytes',async t=>{
 const f=await fixture(t);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=','base64');
 f.manifest.inputs.frontalCrop=await f.write('frontal-crop.png',png);
 const input=await f.write('input.json',f.manifest),{report}=await auditNativeSourceChain(input.path);
 assert.deepEqual(report.records.frontalCrop,f.manifest.inputs.frontalCrop);
 assert.equal(report.ready,false);
 assert.deepEqual(report.missing,NATIVE_SOURCE_CHAIN_INPUTS.filter(k=>k!=='frontalCrop'));
 await fs.writeFile(f.manifest.inputs.frontalCrop.path,Buffer.from('changed'));
 await assert.rejects(auditNativeSourceChain(input.path),/hash|length/i);
});
test('opening response is an authenticated authoring input with a bounded reducing curve',async t=>{
 const f=await fixture(t),response={kind:'upper-range-opening-response-v1',unchangedThrough:.5,maximum:.75};
 f.manifest.openingResponse=await f.write('response.json',response);
 let input=await f.write('input.json',f.manifest),audit=await auditNativeSourceChain(input.path);
 assert.deepEqual(audit.report.records.openingResponse,f.manifest.openingResponse);assert.deepEqual(audit.data.openingResponse,response);
 f.manifest.openingResponse=await f.write('invalid-response.json',{...response,maximum:1});input=await f.write('input.json',f.manifest);
 await assert.rejects(auditNativeSourceChain(input.path),/reducing/);
 f.manifest.openingResponse=await f.write('response.json',response);input=await f.write('input.json',f.manifest);
 await fs.writeFile(f.manifest.openingResponse.path,'changed');await assert.rejects(auditNativeSourceChain(input.path),/hash|length/i);
});
