import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';import {readUpperArcadeProjectionInput} from '../lib/portrait-build/upper-arcade-projection-input.mjs';
const h='a'.repeat(64);
test('lower context is opt-in and needs matching native pixels, generation and canthal frame',async()=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-lower-context-'));let sequence=0;
 const write=async value=>{const p=path.join(dir,`${sequence++}.json`);await fs.writeFile(p,JSON.stringify(value));return fileRecord(p);};
 try{
  const native=await write({native:true}),other=await write({native:false}),frame=[370,365,147,-1.5];
  async function prepare({version=2,lowerNative=native,lowerFrame=frame,generation=h,source=h,alpha=true}={}){
   const records=[];for(const id of ['upper','wall','lower'])records.push(await write({input:{id,native:id==='lower'?lowerNative:native},sourceCanthalFrame:id==='lower'?lowerFrame:frame,sourceRGBExactlyUnchanged:true,maskAlphaNeverExceedsPhotographicAlpha:id==='lower'?alpha:true,...(id==='upper'?{wholeUpperArcade:{reviewedSource:true}}:{})}));
   const observations=['upper','wall','lower'].map((id,i)=>({id,role:id==='wall'?'buccal':'support',...(id==='wall'?{}:{plate:id}),texture:{imageRef:i},sourceRgbSha256:id==='lower'?source:h,generationSha256:id==='lower'?generation:h,evidenceSha256:records[i].sha256,...(id==='upper'?{registration:[0,0],wholeUpperArcade:{lowerBoundary:[[-.5,.1],[0,.01],[.5,.1]],contactPoints:[-.2,-.1,0,.1,.2].map(x=>[x,0])}}:{})}));
   const scene={kind:'photographic-oral-scene-v3',observations,views:[{support:{upper:'upper',lower:'lower'},buccalObservation:'wall'}]},evidence=await write({kind:'native-photographic-oral-scene-preparation-evidence-v1',observations:records}),preparation={scene,evidence},preparationRecord=await write(preparation),input=await write({kind:`observed-global-upper-arcade-projection-input-v${version}`,preparation:preparationRecord});
   return readUpperArcadeProjectionInput(input.path,{preparation,preparationRecord});
  }
  assert.deepEqual((await prepare()).descriptor.lowerContextPairs,[{lower:'lower',buccal:'wall'}]);
  assert.equal('lowerContextPairs'in(await prepare({version:1})).descriptor,false);
  for(const options of [{lowerNative:other},{lowerFrame:[370,365,148,-1.5]},{generation:'b'.repeat(64)},{source:'b'.repeat(64)}])assert.deepEqual((await prepare(options)).descriptor.lowerContextPairs,[]);
  await assert.rejects(prepare({alpha:false}),/unchanged observed pixels/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('global projection admits coefficients only from bound whole-arcade curves and proves same-native context independently',async()=>{
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-upper-projection-'));let sequence=0;
 const write=async value=>{const p=path.join(dir,`${sequence++}.json`);await fs.writeFile(p,JSON.stringify(value));return fileRecord(p);};
 try{
  const native=await write({native:true}),base={input:{id:'upper',native},sourceCanthalFrame:[370,365,147,-1.5],sourceRGBExactlyUnchanged:true,maskAlphaNeverExceedsPhotographicAlpha:true,wholeUpperArcade:{reviewedSource:true}};
  const a=await write(base),b=await write({...base,input:{id:'wall',native}});
  const scene={kind:'photographic-oral-scene-v3',observations:[{id:'upper',texture:{imageRef:0},sourceRgbSha256:h,generationSha256:h,evidenceSha256:a.sha256,registration:[0,0],wholeUpperArcade:{lowerBoundary:[[-.5,.1],[0,.01],[.5,.1]],contactPoints:[-.2,-.1,0,.1,.2].map(x=>[x,0])}},{id:'wall',role:'buccal',texture:{imageRef:1},sourceRgbSha256:h,generationSha256:h,evidenceSha256:b.sha256}],views:[{support:{upper:'upper'},buccalObservation:'wall'}]};
  const evidence=await write({kind:'native-photographic-oral-scene-preparation-evidence-v1',observations:[a,b]}),prep={scene,evidence},preparation=await write(prep),input=await write({kind:'observed-global-upper-arcade-projection-input-v1',preparation}),result=await readUpperArcadeProjectionInput(input.path,{preparation:prep,preparationRecord:preparation});
  assert.deepEqual(result.descriptor.contextPairs,[{upper:'upper',buccal:'wall'}]);assert.equal(result.evidence.profiles.upper.fit.samples,257);assert.equal(result.evidence.widthChanged,false);assert.equal(result.evidence.sourceAlphaChanged,false);
  const other=await write({...base,input:{id:'wall',native},sourceCanthalFrame:[370,365,148,-1.5]}),s2=structuredClone(scene);s2.observations[1].evidenceSha256=other.sha256;
  const e2=await write({kind:'native-photographic-oral-scene-preparation-evidence-v1',observations:[a,other]}),p2={scene:s2,evidence:e2},r2=await write(p2),i2=await write({kind:'observed-global-upper-arcade-projection-input-v1',preparation:r2});
  assert.deepEqual((await readUpperArcadeProjectionInput(i2.path,{preparation:p2,preparationRecord:r2})).descriptor.contextPairs,[],'same RGB alone cannot establish the same coordinate frame');
  await assert.rejects(readUpperArcadeProjectionInput(input.path,{preparation:p2,preparationRecord:r2}),/actual oral preparation/);
  const coefficients=await write({kind:'observed-global-upper-arcade-projection-input-v1',preparation,coefficients:[0,0]});await assert.rejects(readUpperArcadeProjectionInput(coefficients.path,{preparation:prep,preparationRecord:preparation}),/Explicit/);
  await fs.appendFile(a.path,' ');await assert.rejects(readUpperArcadeProjectionInput(input.path,{preparation:prep,preparationRecord:preparation}),/changed|hash|bytes|size|mismatch/i);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
