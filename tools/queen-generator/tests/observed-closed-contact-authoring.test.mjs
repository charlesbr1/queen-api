import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {loadObservedClosedContactCatalog} from '../lib/portrait-build/observed-closed-contact.mjs';
import {toFeaturePoint,fromFeaturePoint,featureFrame} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {deriveSubjectOralCalibration,registerReaderAperture,registerSubjectOralCentres} from '../lib/portrait-build/observed-lip-registration.mjs';
import {commonCanthalFrame} from '../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
async function fixture(){
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-closed-contact-'));let serial=0;
 const write=async(value,ext='json')=>{const p=path.join(dir,String(serial++)+'.'+ext);await fs.writeFile(p,Buffer.isBuffer(value)?value:JSON.stringify(value));return fileRecord(p);};
 // This loader checks already-normalized PNG headers/bindings, not image codecs.
 const header=(size,tag)=>{const b=Buffer.alloc(25);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);b.write('IHDR',12);b.writeUInt32BE(size,16);b.writeUInt32BE(size,20);b[24]=tag;return b;};
 const rows=[],observations=[],helper=await write(Buffer.from('normalization fixture'),'py'),overlay=await write(Buffer.from('bound review fixture'),'png');
 for(const width of [-1,0,1])for(const opening of [0,.5,1]){
  const rgb=await write(header(768,rows.length),'png'),landmarks=Array.from({length:478},()=>[.5,.5,0]),outerLips=Array.from({length:14},()=>[350,500]);outerLips[13]=[290,500];outerLips[7]=[410,500];
  for(const [id,x]of [[33,.32],[133,.38],[362,.57],[263,.63]])landmarks[id]=[x,.3+width*.001,0];
  const gap=2+60*opening,innerLips=[[320,500-gap/2],[350,500-gap/2],[380,500-gap/2],[380,500+gap/2],[350,500+gap/2],[320,500+gap/2]],local=[[-.5,0],[-.25,-gap/240],[0,-gap/240],[.25,-gap/240],[.5,0],[.25,gap/240],[0,gap/240],[-.25,gap/240]];
  const row={width,opening,reference:width===0&&opening===0,rgb,landmarks,vision:{regions:{outerLips,innerLips}},mouth:{centralOpeningPx:gap,frame:[350,500,120,0],innerPatch8:{local}}};rows.push(row);if(opening)continue;
  const native=await write(header(1024,width+2),'png'),points=[280,315,350,385,420].map((x,i)=>[x,502+width+(i-2)**2].map(v=>(v+.5)*1024/768-.5));
  const trace=await write({kind:'observed-native-closed-contact-trace-v1',native,sourceRgbSha256:rgb.sha256,size:[1024,1024],coordinateConvention:'pixel-centres',interpolation:'piecewise-linear',pointDefinition:'visible-contact-shadow-centre',points,uncertaintyNativePx:1.5});
  const review=await write({kind:'observed-native-closed-contact-review-v1',trace,native,overlay,contactVisuallyReviewed:true,noVisibleCavity:true,pointDefinition:'visible-contact-shadow-centre',uncertaintyNativePx:1.5,commissuresCertified:false});
  const normalization=await write({schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',source:native,output:rgb,originalPreserved:true,creativeRetouch:false,helper});observations.push({width,sourceRgbSha256:rgb.sha256,trace,review,normalization});
 }
 const catalog={kind:'observed-native-closed-contact-catalog-v1',baseRgbSha256:rows[3].rgb.sha256,coordinateFrameKind:'canthi-registered-mouth-chart-v1',observations},r=await write(catalog);return{dir,write,rows,catalog,record:r,referenceFrame:[350,500,120,0]};
}
async function run(fn){const f=await fixture();try{await fn(f);}finally{await fs.rm(f.dir,{recursive:true,force:true});}}
const load=f=>loadObservedClosedContactCatalog(f.record.path,f.rows,{referenceFrame:f.referenceFrame});
test('authoring replays native pixel centres through source and reference canthi without mutating raw measurements',()=>run(async f=>{
 const before=JSON.stringify(f.rows),r=await load(f);assert.equal(JSON.stringify(f.rows),before);assert.equal(r.records.length,r.evidence.fileRecords.length);
 const reference=commonCanthalFrame(f.rows[3].landmarks);
 for(let i=0;i<3;i++){
  const row=f.rows[i*3],trace=JSON.parse(await fs.readFile(f.catalog.observations[i].trace.path)),source=commonCanthalFrame(row.landmarks),mf=featureFrame([row.vision.regions.outerLips[13],row.vision.regions.outerLips[7]],0,1);
  for(let j=0;j<trace.points.length;j++){
   const q=trace.points[j].map(v=>(v+.5)*.75-.5),expected=[toFeaturePoint(q,mf)[0],...toFeaturePoint(fromFeaturePoint(toFeaturePoint(q,source),reference),f.referenceFrame)];assert.deepEqual(r.descriptor.observations[i].points[j],expected);
  }
 }
 const shifted=structuredClone(f.rows);for(const row of shifted){row.landmarks[468]=[.1,.1,0];row.landmarks[473]=[.9,.9,0];}
 assert.deepEqual((await loadObservedClosedContactCatalog(f.record.path,shifted,{referenceFrame:f.referenceFrame})).descriptor,r.descriptor);
}));
test('source substitution and relabeling a full photograph as closed are rejected',()=>run(async f=>{
 for(const mutate of [r=>r[0].rgb=r[2].rgb,r=>r[0].opening=1,r=>r[3].reference=false]){const rows=structuredClone(f.rows);mutate(rows);await assert.rejects(loadObservedClosedContactCatalog(f.record.path,rows,{referenceFrame:f.referenceFrame}));}
}));
test('unreviewed, foreign and changed trace dependencies do not produce a runtime contract',()=>run(async f=>{
 for(const key of ['contactVisuallyReviewed','noVisibleCavity']){const c=structuredClone(f.catalog),rev=JSON.parse(await fs.readFile(c.observations[0].review.path));rev[key]=false;c.observations[0].review=await f.write(rev);const r=await f.write(c);await assert.rejects(loadObservedClosedContactCatalog(r.path,f.rows,{referenceFrame:f.referenceFrame}),/review/);}
 await fs.appendFile(f.catalog.observations[0].trace.path,' ');await assert.rejects(load(f),/hash|length/i);
}));
test('native coordinates, dimensions and trace domain are checked before coercion or extrapolation',()=>run(async f=>{
 for(const mutate of [t=>t.points[1][1]='500',t=>t.points[1][1]=true,t=>t.points[0][0]=-.1,t=>t.points[2][0]=t.points[1][0],t=>t.points=t.points.map(p=>[p[0]*.2+400,p[1]]),t=>t.size=[1000,1000]]){
  const c=structuredClone(f.catalog),t=JSON.parse(await fs.readFile(c.observations[0].trace.path));mutate(t);c.observations[0].trace=await f.write(t);const rev=JSON.parse(await fs.readFile(c.observations[0].review.path));rev.trace=c.observations[0].trace;c.observations[0].review=await f.write(rev);const r=await f.write(c);await assert.rejects(loadObservedClosedContactCatalog(r.path,f.rows,{referenceFrame:f.referenceFrame}));
 }
}));

test('reviewed commissures recover subpixel detector coverage without moving the photographed seam',()=>run(async f=>{
 const entry=f.catalog.observations[0],trace=JSON.parse(await fs.readFile(entry.trace.path));
 const nativeX=x=>(x+.5)*1024/768-.5;
 trace.points[0][0]=nativeX(291);trace.points.at(-1)[0]=nativeX(409);
 const review=JSON.parse(await fs.readFile(entry.review.path));
 entry.trace=await f.write(trace);review.trace=entry.trace;
 const bind=async uncertainty=>{
  const mobile=await f.write({kind:'observed-native-mobile-labial-boundary-v1',contact:true,native:trace.native,
   sourceRgbSha256:trace.sourceRgbSha256,size:trace.size,upper:trace.points,lower:trace.points,commissureUncertaintyNativePx:uncertainty});
  const visual=await f.write({kind:'observed-native-mobile-labial-review-v1',trace:mobile,native:trace.native,
   commissuresVisuallyReviewed:true,commissureUncertaintyNativePx:uncertainty});
  entry.review=await f.write({...review,mobileBoundary:{trace:mobile,review:visual}});
  f.record=await f.write(f.catalog);
 };
 await bind(1);await assert.rejects(load(f),/beyond measured uncertainty/);
 await bind(2);const {descriptor,evidence}=await load(f),points=descriptor.observations[0].points;
 assert.deepEqual([points[0][0],points.at(-1)[0]],[-.5,.5]);
 assert.equal(evidence.observations[0].axisRegistration.kind,'reviewed-commissure-abscissa-v1');
 const source=commonCanthalFrame(f.rows[0].landmarks),reference=commonCanthalFrame(f.rows[3].landmarks);
 for(let j=0;j<points.length;j++){
  const q=trace.points[j].map(v=>(v+.5)*.75-.5);
  assert.deepEqual(points[j].slice(1),toFeaturePoint(fromFeaturePoint(toFeaturePoint(q,source),reference),f.referenceFrame));
 }
}));

test('physical source calibration uses observed open gaps relative to the reviewed zero contact, never subtracts the false closed detector gap',()=>run(async f=>{
 const {descriptor}=await load(f),metadata={anchors:[{referenceRgbSha256:f.rows[3].rgb.sha256,reference:{frame:f.referenceFrame}}]},before=JSON.stringify(f.rows);
 const legacy=deriveSubjectOralCalibration(metadata,f.rows),physical=deriveSubjectOralCalibration(metadata,f.rows,{closedContact:descriptor});
 for(let i=0;i<3;i++){
  const iod=Math.hypot(...commonCanthalFrame(f.rows[i*3].landmarks).slice(2));
  assert.equal(physical.increasesIOD[i][0],0);
  for(const j of [1,2])assert.ok(Math.abs(physical.increasesIOD[i][j]-(2+60*j/2)/iod)<1e-14);
  assert.ok(Math.abs(physical.increasesIOD[i][1]-legacy.increasesIOD[i][1]-2/iod)<1e-14);
 }
 assert.equal(JSON.stringify(f.rows),before);assert.deepEqual(physical.sourceBindings,legacy.sourceBindings);
 const changed=structuredClone(f.rows);for(const row of changed.filter(r=>r.opening===0)){row.mouth.centralOpeningPx=100;row.vision.regions.innerLips=row.vision.regions.innerLips.map(([x,y])=>[x,500+(y-500)*50]);}
 assert.throws(()=>deriveSubjectOralCalibration(metadata,changed));
 assert.deepEqual(deriveSubjectOralCalibration(metadata,changed,{closedContact:descriptor}),physical);
 const registered=registerSubjectOralCentres(registerReaderAperture(physical),f.rows,null,{referenceFrame:f.referenceFrame,closedContact:descriptor});
 assert.deepEqual(registerSubjectOralCentres(registerReaderAperture(physical),changed,null,{referenceFrame:f.referenceFrame,closedContact:descriptor}),registered);
 for(let i=0;i<3;i++)assert.ok(Math.abs(registered.centreRegistration.centresHeadY[i][0]-descriptor.observations[i].points[2][2])<1e-14);
 const wrong=structuredClone(metadata);wrong.anchors[0].reference.frame[1]+=1;
 assert.throws(()=>deriveSubjectOralCalibration(wrong,f.rows,{closedContact:descriptor}),/reference binding/);
}));
