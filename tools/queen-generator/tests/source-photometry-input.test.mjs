import test,{after} from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {sha} from '../lib/photo-pipeline/lib/files.mjs';
import {defaultObservedHeadOptions,observedHeadDataDigest} from '../../../packages/queen-client/src/head/stable-appearance/observed-head-bindings.mjs';
import {encodeObservedHead} from '../../../packages/queen-client/src/head/stable-appearance/observed-head-codec.mjs';
const temporary=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'photometry-test-'));
after(()=>fs.rm(temporary,{recursive:true,force:true}));
import assert from 'node:assert/strict';
import {validateSourcePhotometry,readBoundedObservedBytes} from '../lib/portrait-build/source-photometry-input.mjs';

async function fixture(){
  let id=0;const objects=new Map(),seen=[];
  const record=(value)=>{const r={path:`/fixture/${++id}.json`,sha256:id.toString(16).padStart(64,'0'),bytes:100};objects.set(r.path,value);return r;};
  const source=record({}),reference=record({}),transform={kind:'linear-srgb-diagonal-preserve-y-compress-neutral-v1',gains:[.9,1,1.1]};
  const parameterReview=record({kind:'queen.source-photometry-parameter-review.v1',sourceNormalized:source,reference,transform,scope:'experimental-only',productionAccepted:false});
  const evidence=record({kind:'queen.source-photometry-calibration.v1',sourceNormalized:source,reference,transform,parameterReview,measurements:[record({})]});
  const receipt=record({kind:'queen.source-photometry.v1',productionAccepted:false,sourceNormalized:source,reference,transform,evidence,
    input:record({}),tool:record({}),foreground:record({}),derivedNormalized:record({}),derivedForeground:record({}),
    implementations:Object.fromEntries(['a','b','c','d','e'].map(x=>[x,record({})]))});
  const labels=record({}),input=record({photometricPreparation:receipt,actualLabels:labels});
  const common={source,photometricPreparation:receipt,productionAccepted:false,input,tool:record({}),projection:record({}),canthalComparison:record({})};
  Object.assign(objects.get(input.path),{sourceNormalized:source,projection:common.projection,canthalComparison:common.canthalComparison});
  const material={...common,kind:'queen.observed-contact-photo.v1',rgbPolicy:'source-photometry-before-native-bilinear-sampling-premultiplication',rgba:record({})};
  const coverage={...common,kind:'queen.observed-hair-coverage.v1',rgbPolicy:'source-photometry-before-native-premultiply-bilinear-sampling',pixels:record({}),confidence:record({})};
  const acquisition={native:record({}),normalized:source,normalization:record({}),generation:record({}),request:record({}),prompt:record({})};
  const priorRole=record({kind:'observed-head-source-review-v1',role:'observed-head-material',decision:'accepted-for-local-correction',normalizedSha256:source.sha256,productionAccepted:false});
  const bindings={meshSha256:'1'.repeat(64),modelSha256:'2'.repeat(64),calibrationSha256:'3'.repeat(64)};
  const fields={kind:'observed-head-fields-v1',coordinateConvention:'normalized-projected-head-xy-before-roll',vertexCount:4,bindings,
    nodes:[{support:{kind:'quadrant-c1-saturated-product-v1',yawSign:1,pitchSign:1,yawFull:1,pitchFull:1},fields:[{layer:'front-hair',indices:Uint16Array.of(0),xy:Float32Array.of(.01,.01)}]}]};
  const fieldsSha256=await observedHeadDataDigest(fields),pixel=Uint8Array.of(20,30,40,255),cp=new Uint8Array(64),cf=new Uint8Array(16);cp.set(pixel,20);cf[5]=200;cf[6]=255;
  const photographs={kind:'observed-head-photographs-v2',bindings,fieldsSha256,materialSha256:'4'.repeat(64),patches:[{nodeIndex:0,layer:'joint-front-skin-hair',sourceSha256:source.sha256,provenanceSha256:priorRole.sha256,transportSha256:fieldsSha256,chartSize:[8,8],crop:[0,0,1,1],encoding:'rgba8-premultiplied-srgb',pixels:pixel,sampling:{kind:'reference-chart-v1'},coverageRole:'observed-material-confidence-not-output-alpha',composite:'rgb-over-preserve-existing-coverage-v1',
    nativeHairCoverage:{kind:'native-observed-hair-coverage-v1',sourceSha256:source.sha256,matteSha256:'5'.repeat(64),reviewSha256:'6'.repeat(64),crop:[0,0,4,4],pixels:cp,confidence:cf}}]};
  const chunks=[],head={kind:'observed-head-corrections-v1',bindingOptions:defaultObservedHeadOptions({motionRig:{surfaceDepth:{}},mouthBank:{},hairVolume:{fiberRegistration:{}}}),fields,photographs};
  const corrections=encodeObservedHead(head,{vertexCount:4,encodeArray:a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength),add:b=>{chunks.push(b.slice());return chunks.length-1;}}),payloads=[];
  for(const bytes of chunks){const file=path.join(temporary,`${Date.now()}-${++id}-${Math.random()}.bin`);await fs.writeFile(file,bytes);payloads.push({path:file,bytes:bytes.length,sha256:sha(bytes)});}
  const oldMaterial={source,tool:record({}),input:record({}),crop:[0,0,1,1],rgba:{...record({}),sha256:sha(pixel),bytes:pixel.length}};
  const oldCover={source,tool:record({}),input:record({}),crop:[0,0,4,4],pixels:{...record({}),sha256:sha(cp),bytes:cp.length},confidence:{...record({}),sha256:sha(cf),bytes:cf.length}};
  objects.get(receipt.path).antecedents={material:{preparation:record(oldMaterial),toolSnapshot:oldMaterial.tool},coverage:{preparation:record(oldCover),toolSnapshot:oldCover.tool}};
  objects.get(receipt.path).antecedentAuthoring=record({kind:'observed-head-authoring-inputs-v1',base:{reference},sources:[{...acquisition,roleReview:priorRole}],payloads,corrections,review:record({kind:'observed-head-correction-review-v1',localCorrectionReviewed:true,productionAccepted:false,fieldsSha256,photographsSha256:await observedHeadDataDigest(photographs)})});
  const binding=record({kind:'queen.source-photometry-role.v1',sourceNormalized:source,reference,receipt,evidence,material:record(material),coverage:record(coverage),productionAccepted:false});
  const options={source,acquisition,reference,vertexCount:4,chartSize:[8,8],coverage,json:async r=>{assert(r&&objects.has(r.path));seen.push(r.path);return objects.get(r.path);},checked:async r=>{assert(r?.path);seen.push(r.path);return r;}};
  return {binding,options,objects,seen,labels,input,material,receipt,coverage};
}

test('photometry refuses admission without confined native replay',async()=>{
  const f=await fixture();await assert.rejects(validateSourcePhotometry(f.binding,f.options),/requires confined native pixel replay/);
});
test('reference-chart materials (055/061 shape) bind both paths without paired transport',async()=>{
  const f=await fixture();let calls=0;
  const material=await validateSourcePhotometry(f.binding,{...f.options,replay:async request=>{calls++;assert.equal(request.receipt,f.receipt);}});
  assert.equal(material,f.material);assert.equal(calls,1);assert(f.seen.filter(x=>x===f.labels.path).length>=2);
});
test('paired transport (073 shape) must bind its exact material',async()=>{
  const f=await fixture();await assert.rejects(validateSourcePhotometry(f.binding,{...f.options,paired:{...f.material,crop:[0,0,1,1]},replay:async()=>{throw Error('must not run');}}),/differs from paired/);
});
test('unknown sampling fields and disguised pack inputs refused before replay',async()=>{
  const f=await fixture();f.objects.get(f.input.path).unused=true;
  await assert.rejects(validateSourcePhotometry(f.binding,{...f.options,replay:async()=>{throw Error('must not run');}}),/Unknown photometric/);
  delete f.objects.get(f.input.path).unused;f.objects.get(f.input.path).actualLabels={...f.labels,path:'/fixture/archive.queen'};
  await assert.rejects(validateSourcePhotometry(f.binding,{...f.options,replay:async()=>{throw Error('must not run');}}),/resource limit/);
});
test('replay failure is not softened into admission',async()=>{
  const f=await fixture();await assert.rejects(validateSourcePhotometry(f.binding,{...f.options,replay:async()=>{throw Error('actual pixels differ');}}),/actual pixels differ/);
});
test('historical payload duplicates and cumulative size fail before reading files',async()=>{
  const f=await fixture(),receipt=f.objects.get(f.receipt.path),prior=f.objects.get(receipt.antecedentAuthoring.path);
  prior.payloads=[prior.payloads[0],prior.payloads[0]];
  await assert.rejects(validateSourcePhotometry(f.binding,{...f.options,replay:async()=>{throw Error('must not run');}}),/duplicate\/size/);
  prior.payloads=Array.from({length:5},(_,i)=>({path:`/not-read/${i}`,bytes:32*1024*1024,sha256:'0'.repeat(64)}));
  await assert.rejects(validateSourcePhotometry(f.binding,{...f.options,replay:async()=>{throw Error('must not run');}}),/cumulative limit/);
});
test('bounded payload reading rejects oversized replacements and direct symlinks',async()=>{
  const file=path.join(temporary,'bounded.bin');await fs.writeFile(file,Buffer.alloc(8192));
  await assert.rejects(readBoundedObservedBytes({path:file,bytes:1,sha256:sha(Buffer.alloc(1))}),/size differs/);
  const link=path.join(temporary,'linked.bin');await fs.symlink(file,link);
  await assert.rejects(readBoundedObservedBytes({path:link,bytes:8192,sha256:sha(Buffer.alloc(8192))}));
  const record={path:file,bytes:8192,sha256:sha(Buffer.alloc(8192))},bytes=await readBoundedObservedBytes(record);
  await fs.writeFile(file,Buffer.alloc(8192,1));assert.equal(bytes[0],0);
});
