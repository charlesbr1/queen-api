import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {freshJson,fileRecord} from '../lib/files.mjs';
import {acquireObservation,validateAcquisitionPolicy,bindAcquisitionInputs} from '../lib/native-acquisition.mjs';
const policy={schema:'queen.head.acquisition-policy.v1',attempts:1,prompt:'Keep the first pose and original iris identity.'};
test('automatic acquisition requires rejected eyes, closed mouth and measured acceptable pose before inference',async()=>{
 const ctx={runtime:{recipe:{nativeAcquisition:policy}},run:async()=>assert.fail('No inference permitted')};
 for(const reason of ['mouthClosed','eyesRejected','poseAccepted']){
  const eligibility={mouthClosed:true,eyesRejected:true,poseAccepted:true,[reason]:false};
  assert.equal(await acquireObservation(ctx,'unused',{}, {pointId:1,yaw:0,pitch:14},{},eligibility),null);
 }
});
test('cache-only recovery cannot silently start acquisition inference',async()=>{
 const ctx={runtime:{recipe:{nativeAcquisition:policy},nativeAttemptCache:{mode:'only'}},run:async()=>assert.fail('No inference permitted')};
 await assert.rejects(acquireObservation(ctx,'unused',{}, {pointId:1,yaw:0,pitch:14},{},{mouthClosed:true,eyesRejected:true,poseAccepted:true}),e=>e.code==='NATIVE_ACQUISITION_INPUT_MISS');
});
test('acquisition cannot disable independent pose and whole-bank quality or multiply attempts',()=>{
 const runtime={recipe:{nativePosePolicy:{},neutralViewPolicy:{},observedBank:{}}};validateAcquisitionPolicy(policy,runtime);
 for(const key of ['nativePosePolicy','neutralViewPolicy','observedBank'])assert.throws(()=>validateAcquisitionPolicy(policy,{recipe:{...runtime.recipe,[key]:null}}));
 assert.throws(()=>validateAcquisitionPolicy({...policy,attempts:2},runtime));
});

test('a pre-existing native producer document cannot pretend new inference occurred in this job',async t=>{
 const work=fileURLToPath(new URL('../.test-work/',import.meta.url));await fs.mkdir(work,{recursive:true});const dir=await fs.mkdtemp(path.join(work,'acquisition-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const doc=path.join(dir,'observation.json');await freshJson(doc,{schema:'queen.head.acquisition-observation.v1',provenance:{kind:'native-acquisition'},request:{pointId:1},inventory:[{path:'unused'}]});
 const runtime={recipe:{nativeAcquisition:policy,rawRequests:[{pointId:1}]},nativeAcquisitionInputs:[{pointId:1,observation:await fileRecord(doc)}]};
 await assert.rejects(bindAcquisitionInputs(runtime,[]),e=>e.code==='CONTRACT'&&e.message.includes('author observation'));
});
