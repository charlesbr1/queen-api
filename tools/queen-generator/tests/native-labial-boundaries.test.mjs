import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {validateNativeLabialBoundaryTrace, loadNativeLabialBoundaryCatalog} from '../lib/portrait-build/native-labial-boundaries.mjs';
import {commonCanthalFrame} from '../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {toFeaturePoint, fromFeaturePoint} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {compileNativeLabialShape} from '../lib/portrait-build/native-labial-shape.mjs';

// Minimal image headers exercise provenance and coordinate replay. This is
// deliberately not a PNG decoder test or a substitute for native visual review.
async function fixture(subjectOffset=0) {
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-mobile-lips-')); let serial=0;
 const write=async (data,ext='json')=>{const p=path.join(dir,`${serial++}.${ext}`);await fs.writeFile(p,Buffer.isBuffer(data)?data:JSON.stringify(data));return fileRecord(p);};
 const png=(size,tag)=>{const b=Buffer.alloc(25);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);b.write('IHDR',12);b.writeUInt32BE(size,16);b.writeUInt32BE(size,20);b[24]=tag;return b;};
 const helper=await write(Buffer.from('fixture normalization'),'py'),overlay=await write(Buffer.from('fixture reviewed overlay'),'png');
 const landmarks=Array.from({length:478},()=>[.5,.5,0]);for(const [id,x] of [[33,.3],[133,.4],[362,.6],[263,.7]])landmarks[id]=[x,.3,0];
 const referenceRow={reference:true,rgb:await write(png(768,1),'png'),landmarks,angles:{yaw:0,pitch:0,roll:0}},referenceMeasurement=await write({rows:[referenceRow]});
 const rawRows=[],observations=[];
 for(const [i,opening] of [0,.5,1].entries()) {
  const rgb=await write(png(768,i+2),'png'),native=await write(png(1024,i+2),'png'),row={width:1,opening,rgb,landmarks:structuredClone(landmarks),angles:{yaw:-17+opening,pitch:2,roll:0}};
  rawRows.push(row);
  const upper=[300,350,400,450,500].map((x,k)=>[x+subjectOffset,600+(k-2)**2-opening*15]);
  const lower=upper.map(([x,y],k)=>[x,y+opening*(k===0||k===4?0:60)]);
  const trace=await write({kind:'observed-native-mobile-labial-boundary-v1',native,sourceRgbSha256:rgb.sha256,size:[1024,1024],coordinateConvention:'pixel-centres',pointDefinition:'mobile-lip-oral-contents-occlusion',interpolation:'piecewise-linear',contact:opening===0,upper,lower,uncertaintyNativePx:2,commissureUncertaintyNativePx:3});
  const review=await write({kind:'observed-native-mobile-labial-review-v1',trace,native,overlay,pointDefinition:'mobile-lip-oral-contents-occlusion',fullWidthVisuallyReviewed:true,commissuresVisuallyReviewed:true,supportAlphaUsedAsAnatomy:false,uncertaintyNativePx:2,commissureUncertaintyNativePx:3});
  const normalization=await write({schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',source:native,output:rgb,originalPreserved:true,creativeRetouch:false,helper});
  observations.push({view:1,width:1,opening,sourceRgbSha256:rgb.sha256,trace,review,normalization});
 }
 const measurement=await write({rows:rawRows});for(const o of observations)o.measurement=measurement;
 const catalog={kind:'observed-native-mobile-labial-catalog-v1',baseRgbSha256:referenceRow.rgb.sha256,observations},record=await write(catalog);
 return {dir,write,catalog,record,rows:rawRows.map(r=>({...r,view:1})),options:{referenceRow,referenceMeasurement,referenceFrame:[380,520,120,3]}};
}
async function run(fn){const f=await fixture();try{await fn(f);}finally{await fs.rm(f.dir,{recursive:true,force:true});}}
const load=f=>loadNativeLabialBoundaryCatalog(f.record.path,f.rows,f.options);

test('catalogue rejects unknown transport and partial-grid transport declarations',()=>run(async f=>{
 for(const value of ['unknown',null,'constant-boundary-displacement-v1']){
  const c={...f.catalog,exteriorTransport:value};
  await assert.rejects(loadNativeLabialBoundaryCatalog((await f.write(c)).path,f.rows,f.options),/exterior transport/);
 }
}));

test('unequally subdivided native contact stays coincident after Float32 registration',()=>run(async f=>{
 const entry=f.catalog.observations[1],trace=JSON.parse(await fs.readFile(entry.trace.path));
 trace.upper=[[422,844],[434,842],[441,835],[444,828],[454,824],[467,823],[482,824],[495,828],[508,834],[519,842],[529,847],[539,850],[545,850]];
 trace.lower=[[422,844],[430,850],[442,859],[455,866],[470,871],[482,870.5],[495,866],[507,859],[519,853],[531,850],[545,850]];
 const before=structuredClone(trace);
 async function catalogFor(value){
  const c=structuredClone(f.catalog),e=c.observations[1],review=JSON.parse(await fs.readFile(e.review.path));
  e.trace=await f.write(value);review.trace=e.trace;e.review=await f.write(review);return f.write(c);
 }
 const input=await catalogFor(trace),measured=await loadNativeLabialBoundaryCatalog(input.path,f.rows,f.options),o=measured.observations[1];
 assert.deepEqual(trace,before);assert.deepEqual(o.nativeUpper,trace.upper);assert.deepEqual(o.nativeLower,trace.lower);
 // The upper's contact vertex is also present in the compiled lower branch.
 // Its native authoring counterpart remains the original longer straight line.
 assert.equal(o.lower.length,trace.lower.length+1);
 assert.deepEqual(o.lower.at(-2),o.upper.at(-2));
 const shape=compileNativeLabialShape(o,measured);
 assert.ok(shape.audit.maximumErrorNativePx<=trace.uncertaintyNativePx);
 const crossed=structuredClone(trace);crossed.lower.at(-2)[1]-=.001;
 await assert.rejects(loadNativeLabialBoundaryCatalog((await catalogFor(crossed)).path,f.rows,f.options),/branches cross/);
}));

test('native mobile traces preserve both subjects, pixel-centre convention and canthal registration',async()=>{
 const results=[];
 for(const offset of [0,31]) {
  const f=await fixture(offset);try{
   const before=JSON.stringify(f.rows),r=await load(f);results.push(r);
   assert.equal(JSON.stringify(f.rows),before);assert.equal(r.coverage.completeAngular,false);assert.equal(r.coverage.completeNeutralWide,false);
   const trace=JSON.parse(await fs.readFile(f.catalog.observations[1].trace.path)),p=trace.upper[2],q=p.map(v=>(v+.5)*.75-.5);
   const expected=toFeaturePoint(fromFeaturePoint(toFeaturePoint(q,commonCanthalFrame(f.rows[1].landmarks)),commonCanthalFrame(f.options.referenceRow.landmarks)),f.options.referenceFrame).map(Math.fround);
   assert.deepEqual(r.observations[1].upper[2],expected);
   // No iris coordinates participate in replay, including the bound reference.
   const changed=structuredClone(f.options.referenceRow);changed.landmarks[468]=[.01,.99,0];changed.landmarks[473]=[.99,.01,0];
   const referenceMeasurement=await f.write({rows:[changed]});
   const again=await loadNativeLabialBoundaryCatalog(f.record.path,f.rows,{...f.options,referenceRow:changed,referenceMeasurement});
   assert.deepEqual(again.observations,r.observations);
  }finally{await fs.rm(f.dir,{recursive:true,force:true});}
 }
 assert.notDeepEqual(results[0].observations[1].upper,results[1].observations[1].upper);
});

test('alpha-support relabeling, missing review and source/landmark substitution are rejected',()=>run(async f=>{
 for(const mutate of [review=>review.supportAlphaUsedAsAnatomy=true,review=>review.commissuresVisuallyReviewed=false,review=>review.fullWidthVisuallyReviewed=false]) {
  const c=structuredClone(f.catalog),review=JSON.parse(await fs.readFile(c.observations[1].review.path));mutate(review);c.observations[1].review=await f.write(review);
  await assert.rejects(loadNativeLabialBoundaryCatalog((await f.write(c)).path,f.rows,f.options),/review/);
 }
 const rows=structuredClone(f.rows);rows[1].landmarks[33][0]+=.01;await assert.rejects(loadNativeLabialBoundaryCatalog(f.record.path,rows,f.options),/substituted/);
 const options=structuredClone(f.options);options.referenceRow.landmarks[33][0]+=.01;await assert.rejects(loadNativeLabialBoundaryCatalog(f.record.path,f.rows,options),/reference measurement/);
 await fs.appendFile(f.catalog.observations[1].trace.path,' ');await assert.rejects(load(f),/hash|length/i);
}));

test('native graphs are certified on the union of knots, with strict contact and shared corners',()=>run(async f=>{
 const t=JSON.parse(await fs.readFile(f.catalog.observations[1].trace.path));
 for(const mutate of [r=>r.upper[1][1]='600',r=>r.lower[1][0]=r.lower[0][0],r=>r.upper[1][1]=Infinity,r=>r.lower.splice(2,0,[375,500]),r=>r.lower[0][1]+=1,r=>r.contact=true,r=>r.pointDefinition='alpha-support',r=>r.upper[1][0]=-1,r=>r.uncertaintyNativePx=0]) {
  const changed=structuredClone(t);mutate(changed);assert.throws(()=>validateNativeLabialBoundaryTrace(changed));
 }
}));

test('incomplete phase triplets and excessive measured pose drift remain explicit failures',()=>run(async f=>{
 const c=structuredClone(f.catalog);c.observations.pop();await assert.rejects(loadNativeLabialBoundaryCatalog((await f.write(c)).path,f.rows,f.options),/closed, small and open/);
 const rows=structuredClone(f.rows);rows[2].angles.yaw+=4;
 const measurement=await f.write({rows:rows.map(({view,...row})=>row)}),drift=structuredClone(f.catalog);for(const e of drift.observations)e.measurement=measurement;
 await assert.rejects(loadNativeLabialBoundaryCatalog((await f.write(drift)).path,rows,f.options),/3 degrees/);
}));

test('changing the declared view cannot promote a photograph from the other axis',()=>run(async f=>{
 const c=structuredClone(f.catalog),rows=structuredClone(f.rows);for(const e of c.observations)e.view=2;for(const r of rows)r.view=2;
 await assert.rejects(loadNativeLabialBoundaryCatalog((await f.write(c)).path,rows,f.options),/declared view/);
}));
