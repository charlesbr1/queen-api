import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {verifySharedCavityBoundaries} from '../lib/portrait-build/shared-cavity-boundaries.mjs';

async function fixture(t,{differentContour=false,foreignPixels=false,foreignSource=false,mobileObservable=false,nativeDifference=false}={}){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-cavity-link-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 async function json(name,value){const p=path.join(root,name);await fs.writeFile(p,JSON.stringify(value));return fileRecord(p);}
 const source='a'.repeat(64),other='b'.repeat(64);
 const native={kind:'observed-native-cavity-contour-v1',sourceRgbSha256:source,native:{path:'/native.png',sha256:source,bytes:64},size:[768,768],upper:[[1,2],[3,1],[5,2]],lower:[[1,2],[3,5],[5,2]]};
 const contour=await json('contour.json',mobileObservable?native:{trace:'original'}),review=await json('review.json',{contour});
 const alternate=await json('contour-other.json',mobileObservable?{...native,kind:'observed-native-mobile-labial-boundary-v1',lower:[[1,2],[3,nativeDifference?6:5],[5,2]]}:{trace:'revised'});
 const mobileReview=await json('mobile-review.json',{trace:alternate});
 const png={path:'/photograph.png',sha256:'c'.repeat(64),bytes:128};
 const rgba={path:'/photograph.rgba',sha256:'d'.repeat(64),bytes:256};
 const measured=await json('oral-evidence.json',{sourceRgb:{sha256:foreignSource?other:source},png,premultiplied:rgba,
  cavityBoundary:{binding:mobileObservable?{trace:alternate,review:mobileReview}:{contour:differentContour?alternate:contour,review}}});
 const scene={observations:[{id:'canonical',sourceRgbSha256:source,evidenceSha256:measured.sha256}]};
 const sceneFile=await json('scene.json',scene);
 const evidence=await json('evidence.json',{kind:'native-photographic-oral-scene-preparation-evidence-v1',sceneFile,observations:[measured]});
 return {preparation:{scene,evidence,materials:[{imageRef:0,png:foreignPixels?{...png,sha256:other}:png,rgba}]},
  rows:[{rgb:{sha256:source},observedCavityBoundary:{contour,review}}]};
}

test('shared source retains its exact lip and oral boundary evidence',async t=>{
 const {preparation,rows}=await fixture(t);
 const result=await verifySharedCavityBoundaries(preparation,rows);
 assert.equal(result.evidence.sharedObservations.length,1);
 assert.deepEqual(result.evidence.sharedObservations[0].contour,rows[0].observedCavityBoundary.contour);
 assert.equal(result.records.length,3);
});
test('separately bound but different contours of one photograph are refused',async t=>{
 const {preparation,rows}=await fixture(t,{differentContour:true});
 await assert.rejects(verifySharedCavityBoundaries(preparation,rows),/different oral and lip cavity boundaries/);
});
test('boundary evidence cannot be paired with another material or photograph',async t=>{
 for(const option of ['foreignPixels','foreignSource']){
  const {preparation,rows}=await fixture(t,{[option]:true});
  await assert.rejects(verifySharedCavityBoundaries(preparation,rows),/differs from its boundary evidence|another photograph/);
 }
});
test('a scene descriptor must match its independently bound scene file',async t=>{
 const {preparation,rows}=await fixture(t);
 preparation.scene.observations[0].id='changed';
 await assert.rejects(verifySharedCavityBoundaries(preparation,rows),/differs from its preparation/);
});

test('distinct cavity and mobile observables must have exactly identical native vertices',async t=>{
 const good=await fixture(t,{mobileObservable:true});const result=await verifySharedCavityBoundaries(good.preparation,good.rows);assert.equal(result.evidence.sharedObservations[0].relation,'exact-native-vertices-across-typed-observables');
 const bad=await fixture(t,{mobileObservable:true,nativeDifference:true});await assert.rejects(verifySharedCavityBoundaries(bad.preparation,bad.rows),/different oral and lip cavity boundaries/);
});
