import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {loadReviewedExternalLipCatalog,applyReviewedExternalLip} from '../lib/portrait-build/reviewed-external-lips.mjs';

async function fixture(){
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-external-lip-'));let serial=0;
 const write=async value=>{const p=path.join(dir,String(serial++)+'.json');await fs.writeFile(p,Buffer.isBuffer(value)?value:JSON.stringify(value));return fileRecord(p);};
 const png=size=>{const b=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);b.write('IHDR',12);b.writeUInt32BE(size,16);b.writeUInt32BE(size,20);return b;};
 const native=await write(png(1254)),rgb=await write(png(768)),overlay=await write('review');
 const points=Array.from({length:20},(_,i)=>[350+60*Math.cos(Math.PI+i*Math.PI/10),500+20*Math.sin(Math.PI+i*Math.PI/10)]);
 const row={view:1,reference:false,rgb,mouth:{frame:[350,500,120,0],outer20:{points},inner20:{points:[[300,500],[400,500]]}},landmarks:[[1,2,3]]};
 const nativePoints=points.map(p=>p.map(v=>(v+.5)*1254/768-.5));nativePoints[0][0]-=6;
 const contour=await write({kind:'observed-native-external-lip-landmarks-v1',native,sourceRgbSha256:rgb.sha256,size:[1254,1254],coordinateConvention:'pixel-centres',points:nativePoints,fullContourReviewed:false});
 const review=await write({kind:'observed-native-external-lip-review-v1',native,contour,overlay,boundaryVisuallyReviewed:true,innerBoundaryUnchanged:true,materialColumnCorrespondencePreserved:true});
 const normalization=await write({schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',source:native,output:rgb,originalPreserved:true,creativeRetouch:false});
 const observations=[{sourceRgbSha256:rgb.sha256,contour,review,normalization}],catalog=await write({kind:'reviewed-native-external-lip-catalog-v1',observations});
 return {dir,write,row,observations,catalog,nativePoints};
}
async function use(fn){const f=await fixture();try{await fn(f);}finally{await fs.rm(f.dir,{recursive:true,force:true});}}
test('reviewed native junction changes both derived geometry and material boundary without changing inner or raw evidence',()=>use(async f=>{
 const before=structuredClone(f.row),r=await loadReviewedExternalLipCatalog(f.catalog.path,[f.row]);
 assert.deepEqual(f.row,before);assert.deepEqual(r.rows[0].mouth.inner20,f.row.mouth.inner20);assert.deepEqual(r.rows[0].landmarks,f.row.landmarks);
 assert.ok(Math.abs(r.rows[0].mouth.outer20.points[0][0]-(290-6*768/1254))<1e-10);
 assert.deepEqual(r.rows[0].mouth.outer20.points,r.boundaries[0].points768);
 assert.deepEqual(applyReviewedExternalLip(f.row,r.boundaries[0]),r.rows[0]);
}));
test('foreign photographs, base replacement, duplicate sources and changed evidence cannot be accepted',()=>use(async f=>{
 await assert.rejects(loadReviewedExternalLipCatalog(f.catalog.path,[{...f.row,view:0,reference:true}]),/base/);
 await assert.rejects(loadReviewedExternalLipCatalog(f.catalog.path,[{...f.row,rgb:{...f.row.rgb,sha256:'0'.repeat(64)}}]),/source/);
 const duplicate=await f.write({kind:'reviewed-native-external-lip-catalog-v1',observations:[...f.observations,...f.observations]});await assert.rejects(loadReviewedExternalLipCatalog(duplicate.path,[f.row]),/Unique/);
 await fs.appendFile(f.observations[0].contour.path,' ');await assert.rejects(loadReviewedExternalLipCatalog(f.catalog.path,[f.row]),/length|hash/i);
}));

test('the approved neutral can supply only its own explicitly approved material outline',()=>use(async f=>{
 const row={...f.row,view:0,reference:true},e=f.observations[0];
 const oldContour=JSON.parse(await fs.readFile(e.contour.path)),oldReview=JSON.parse(await fs.readFile(e.review.path));
 const tracePanels=await f.write({native:oldContour.native,external20:oldContour.points});
 const userApproval=await f.write({sources:{neutral:{native:oldContour.native,evidence:tracePanels}}});
 const contour=await f.write({...oldContour,fullContourReviewed:true});
 const review=await f.write({...oldReview,contour,tracePanels,userApproval});
 const catalog=await f.write({kind:'reviewed-native-external-lip-catalog-v1',
  observations:[{...e,contour,review,referenceMaterialOnly:true}]});
 const options={referenceRgbSha256:row.rgb.sha256};
 const r=await loadReviewedExternalLipCatalog(catalog.path,[row],options);
 assert.deepEqual(r.rows[0].rgb,row.rgb);
 assert.deepEqual(r.rows[0].landmarks,row.landmarks);
 assert.deepEqual(r.rows[0].mouth.inner20,row.mouth.inner20);
 await assert.rejects(loadReviewedExternalLipCatalog(catalog.path,[row],{referenceRgbSha256:'0'.repeat(64)}),/same approved image/);
 const unrelated=await f.write({sources:{neutral:{native:oldContour.native,evidence:contour}}});
 const wrongReview=await f.write({...oldReview,contour,tracePanels,userApproval:unrelated});
 const wrongCatalog=await f.write({kind:'reviewed-native-external-lip-catalog-v1',
  observations:[{...e,contour,review:wrongReview,referenceMaterialOnly:true}]});
 await assert.rejects(loadReviewedExternalLipCatalog(wrongCatalog.path,[row],options),/approved source/);
}));

test('declared native dimensions and folded material correspondence cannot pass',()=>use(async f=>{
 const t=JSON.parse(await fs.readFile(f.observations[0].contour.path));t.size=[1255,1255];const contour=await f.write(t);const oldReview=JSON.parse(await fs.readFile(f.observations[0].review.path));const review=await f.write({...oldReview,contour});const c=await f.write({kind:'reviewed-native-external-lip-catalog-v1',observations:[{...f.observations[0],contour,review}]});await assert.rejects(loadReviewedExternalLipCatalog(c.path,[f.row]),/dimensions/);
 const loaded=await loadReviewedExternalLipCatalog(f.catalog.path,[f.row]);const b=structuredClone(loaded.boundaries[0]);[b.points768[3],b.points768[16]]=[b.points768[16],b.points768[3]];assert.throws(()=>applyReviewedExternalLip(f.row,b),/intersects|outline/);
}));

test('offline atlas and runtime receive the identical reviewed points and preserve inner geometry',()=>use(async f=>{
 const r=await loadReviewedExternalLipCatalog(f.catalog.path,[f.row]);
 const script=`import sys,json\nsys.path.insert(0,sys.argv[1])\nfrom reviewed_external_lips import apply_reviewed_external_lips\nd=json.load(sys.stdin)\nprint(json.dumps(apply_reviewed_external_lips(d['measurements'],d['boundaries'])))`;
 const pythonModules=path.resolve(import.meta.dirname,'../lib/portrait-build/python');
 const result=JSON.parse(execFileSync('python3',['-B','-c',script,pythonModules],{input:JSON.stringify({measurements:[{rows:[f.row]}],boundaries:r.boundaries}),encoding:'utf8'}));
 assert.deepEqual(result[0].rows[0].mouth.outer20.points,r.rows[0].mouth.outer20.points);
 assert.deepEqual(result[0].rows[0].mouth.inner20,f.row.mouth.inner20);
 for(let i=0;i<20;i++)for(let k=0;k<2;k++)assert.ok(Math.abs(result[0].rows[0].mouth.outer20.local[i][k]-r.rows[0].mouth.outer20.local[i][k])<1e-14);
}));
