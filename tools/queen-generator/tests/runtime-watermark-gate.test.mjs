import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {safeError} from '../lib/photo-pipeline/lib/errors.mjs';
import {verifyMinimumPhotoWatermark,PHOTO_WATERMARK_PAYLOAD} from '../lib/portrait-build/runtime-images.mjs';
const bytes=new Uint8Array([1,2,3]),sha=createHash('sha256').update(bytes).digest('hex');
const image=(key='volume-0',role='photo')=>({key,role,bytes});
const report=(key='volume-0',marked=true)=>({key,watermark:{scheme:'trustmark-q-webp90-v1',owner:'cercledesreines.com',encoding:'BCH_5',decoderSchema:1,payload:PHOTO_WATERMARK_PAYLOAD,status:marked?'applied':'skipped',decoded:marked,encodedSha256:sha,baselineSha256:sha}});
test('the exact site message, schema and model are mandatory, including skipped proofs',()=>{
 assert.equal(PHOTO_WATERMARK_PAYLOAD,'1000100010010001000100101100100100010010001000011010010010010');
 assert.equal(PHOTO_WATERMARK_PAYLOAD.length,61);
 for(const mutation of [{scheme:'trustmark-p-webp90-v1'},{payload:'0'.repeat(40)},{payload:'0'+PHOTO_WATERMARK_PAYLOAD.slice(1)},{decoderSchema:0},{encoding:'BCH_SUPER'}]){
  for(const marked of [true,false]){
   const invalid=report('volume-0',marked);Object.assign(invalid.watermark,mutation);
   assert.throws(()=>verifyMinimumPhotoWatermark([image()],[invalid]),/site payload and model contract/);
  }
 }
});
test('zero verified marks rejects the archive; a numeric mask cannot satisfy the minimum',()=>{
 assert.throws(()=>verifyMinimumPhotoWatermark([image()],[report('volume-0',false)]),/No verified photographic/);
 assert.throws(()=>verifyMinimumPhotoWatermark([image('rim','rim')],[report('rim')]),/No verified photographic/);
});
test('one final verified photograph passes; duplicate bitstreams count only once',()=>{
 assert.equal(verifyMinimumPhotoWatermark([image()],[report()]),1);
 assert.equal(verifyMinimumPhotoWatermark([image(),image('volume-1')],[report(),report('volume-1')]),1);
 const existing=report();existing.watermark.status='already-present';
 assert.equal(verifyMinimumPhotoWatermark([image()],[existing]),1);
});
test('changed bytes, missing proof and inconsistent statuses cannot pass',()=>{
 assert.throws(()=>verifyMinimumPhotoWatermark([{...image(),bytes:new Uint8Array([4])}],[report()]),/differs from watermark proof/);
 assert.throws(()=>verifyMinimumPhotoWatermark([image()],[]),/Missing final watermark/);
 const invalid=report();invalid.watermark.status='skipped';
 assert.throws(()=>verifyMinimumPhotoWatermark([image()],[invalid]),/Invalid watermark decision/);
 const changed=report('volume-0',false);changed.watermark.baselineSha256='0'.repeat(64);
 assert.throws(()=>verifyMinimumPhotoWatermark([image()],[changed]),/Invalid watermark decision/);
});

test('an unmarked final archive retains a safe actionable domain error',()=>{
 const sensitiveKey='/private/example/token-DO-NOT-EXPOSE';
 const input=[image(sensitiveKey)],proof=[report(sensitiveKey,false)];
 let accepted=false;
 try{verifyMinimumPhotoWatermark(input,proof);accepted=true;}catch(error){
  const safe=safeError(error);
  assert.equal(safe,error);
  assert.equal(safe.code,'PREPARATION_GATE');
  assert.equal(safe.message,'No verified photographic watermark survives final WebP90; .queen generation stopped');
  assert.ok(!JSON.stringify({error:safe.code,message:safe.message}).includes(sensitiveKey));
 }
 assert.equal(accepted,false);
 assert.equal(safeError(new Error(sensitiveKey)).code,'IO_ERROR');
 assert.equal(safeError(new Error(sensitiveKey)).message,'Local operation failed');
});
