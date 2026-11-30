import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {readOralAnatomicalOwnershipInput} from '../lib/portrait-build/oral-anatomical-ownership-input.mjs';
const h='a'.repeat(64);
async function fixture(){
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-oral-role-'));
 const put=async(name,value)=>{const p=path.join(dir,name);await fs.writeFile(p,JSON.stringify(value));return fileRecord(p);};
 const native=await put('native.json',{original:true}),generation=await put('generation.json',{generated:true}),normalization=await put('normalization.json',{scale:1}),roleEvidence=await put('role-evidence.json',{sourceOnly:true});
 const texture={imageRef:0,width:4,height:4,bounds:[0,0,1,1]};
 const observations=[{id:'upper',role:'support',plate:'upper',wholeUpperArcade:{},sourceRgbSha256:h,generationSha256:generation.sha256,viewPose:[0,0],texture},{id:'soft',role:'buccal',sourceRgbSha256:h,generationSha256:generation.sha256,viewPose:[0,0],texture:{...texture,imageRef:1}}];
 const ev=[];for(const o of observations){const r=await put(o.id+'-evidence.json',{input:{id:o.id,native,generation,normalization},sourceCanthalFrame:[0,0,1,0],sampling:{bounds:texture.bounds},sourceRGBExactlyUnchanged:true,maskAlphaNeverExceedsPhotographicAlpha:true});o.evidenceSha256=r.sha256;ev.push(r);}
 const evidence=await put('prepared-evidence.json',{observations:ev});
 const preparation={scene:{observations},evidence},preparationRecord=await put('preparation.json',preparation);
 const roles={lowerArcades:[],cavityDomains:[],mobileLabial:[],softExclusions:[{observation:'upper',softObservation:'soft',evidenceSha256:roleEvidence.sha256}]};
 const manifest=await put('manifest.json',{kind:'observed-oral-anatomical-ownership-source-manifest-v1',sourceScene:preparationRecord,roles,evidence:[roleEvidence],sourceOnly:true,productionAccepted:false});
 const review=await put('review.json',{kind:'observed-oral-anatomical-ownership-source-review-v1',manifest,sourceScene:preparationRecord,sourceOnly:true,sourceRolesReviewed:true,productionAccepted:false});
 const input=await put('input.json',{kind:'observed-oral-anatomical-ownership-input-v1',preparation:preparationRecord,manifest,review});
 return{dir,put,native,input,preparation,preparationRecord,manifest,review};
}
test('source-only review admits explicit same-native roles and preserves its limits',async()=>{const f=await fixture();try{const v=await readOralAnatomicalOwnershipInput(f.input.path,f);assert.equal(v.descriptor.softExclusions.length,1);assert.equal(v.descriptor.evidenceSha256,f.review.sha256);assert.equal(v.evidence.visualAccepted,false);assert.equal(v.evidence.sourceAlphaIncreased,false);}finally{await fs.rm(f.dir,{recursive:true,force:true});}});
test('changing a native source after review is refused',async()=>{const f=await fixture();try{await fs.writeFile(f.native.path,'changed');await assert.rejects(readOralAnatomicalOwnershipInput(f.input.path,f),/hash|SHA|size|bytes|differs|changed/i);}finally{await fs.rm(f.dir,{recursive:true,force:true});}});
test('a review of another manifest cannot authorize these roles',async()=>{const f=await fixture();try{const review=JSON.parse(await fs.readFile(f.review.path));review.manifest={...f.manifest,sha256:'b'.repeat(64)};const r=await f.put('other-review.json',review),i=JSON.parse(await fs.readFile(f.input.path));i.review=r;const input=await f.put('other-input.json',i);await assert.rejects(readOralAnatomicalOwnershipInput(input.path,f),/exact manifest/);}finally{await fs.rm(f.dir,{recursive:true,force:true});}});

async function lowerFixture(mutate=()=>{}){
 const f=await fixture(),region={source:f.native,plate:'lower',viewPose:[0,0],coordinateConvention:'native-pixel-centres',polygon:[[10,80],[90,80],[90,90],[10,90]],incisalBoundaryNative:[[10,80],[90,80]]};
 const extracted=await f.put('extracted-region.json',{...region,reviewer:'material preparation'}),declared=structuredClone(region);mutate(declared);
 const sourceMaterialRegion=await f.put('branch-region.json',{...declared,reviewer:'independent geometry review'}),incisalMeasurement=await f.put('incisal.json',{native:f.native,nativeSize:768,point:[50,80]});
 const branch=await f.put('branch.json',{kind:'native-whole-lower-arcade-boundary-candidate-v1',source:f.native,sourceMaterialRegion,incisalMeasurement,observedProbePoints:[[40,80],[60,80]],representativeDatum:[50,80],upperBoundaryNative:[[10,80],[40,80],[50,80],[60,80],[90,80]]});
 const observed=await f.put('lower-prepared.json',{input:{id:'lower',native:f.native,admissibleRegion:extracted},sourceCanthalFrame:[0,0,100,0]});
 const coordinateFrame=await f.put('coordinates.json',{canthalFrame:[0,0,100,0],mouthFrame:[0,0,100,0]});
 const evidence=await f.put('lower-evidence.json',{observations:[observed],coordinateFrame});
 const scene={observations:[{id:'lower',role:'support',plate:'lower',registration:[.5,.8],texture:{imageRef:0,width:4,height:4,bounds:[0,0,1,1]},evidenceSha256:observed.sha256}]};
 const preparation={scene,evidence},preparationRecord=await f.put('lower-preparation.json',preparation),roles={lowerArcades:[{observation:'lower',upperBoundary:[[.1,.8],[.4,.8],[.5,.8],[.6,.8],[.9,.8]],evidenceSha256:branch.sha256}],cavityDomains:[],mobileLabial:[],softExclusions:[]};
 const manifest=await f.put('lower-manifest.json',{kind:'observed-oral-anatomical-ownership-source-manifest-v1',sourceScene:preparationRecord,roles,evidence:[branch],sourceOnly:true,productionAccepted:false});
 const review=await f.put('lower-review.json',{kind:'observed-oral-anatomical-ownership-source-review-v1',manifest,sourceScene:preparationRecord,sourceOnly:true,sourceRolesReviewed:true,productionAccepted:false});
 const input=await f.put('lower-input.json',{kind:'observed-oral-anatomical-ownership-input-v1',preparation:preparationRecord,manifest,review});return{...f,preparation,preparationRecord,input};
}
test('different provenance wrappers preserve identical extracted anatomical geometry',async()=>{const f=await lowerFixture();try{const actual=await readOralAnatomicalOwnershipInput(f.input.path,f);assert.equal(actual.descriptor.lowerArcades.length,1);}finally{await fs.rm(f.dir,{recursive:true,force:true});}});
test('same RGB cannot authorize a different extracted lower mask or coordinate convention',async()=>{
 for(const change of [r=>{r.polygon[2][0]=85;},r=>{r.incisalBoundaryNative[0][1]=79;},r=>{r.coordinateConvention='normalized-pixels';}]){
  const f=await lowerFixture(change);try{await assert.rejects(readOralAnatomicalOwnershipInput(f.input.path,f),/extracted native region geometry/);}finally{await fs.rm(f.dir,{recursive:true,force:true});}
 }
});
