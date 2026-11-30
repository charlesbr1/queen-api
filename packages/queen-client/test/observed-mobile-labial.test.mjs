import test from 'node:test';
import assert from 'node:assert/strict';
import {validateObservedMobileLabial,compileObservedMobileLabial} from '../src/head/stable-appearance/observed-mobile-labial.mjs';

function fixture(){
 const referenceFrame=[380,520,120,0],referenceCanthalFrame=[380,340,160,0],baseRgbSha256='a'.repeat(64);
 const coordinateFrame={kind:'canthi-registered-mouth-chart-v1',referenceFrame,referenceCanthalFrame},observations=[];
 const anchors=[{index:0,reference:{frame:referenceFrame},nodes:[]}];
 for(let view=1;view<=4;view++){
  const nodes=[];anchors.push({index:view,nodes});
  for(const width of [-1,0,1])for(const opening of [0,.5,1]){
   const sourceRgbSha256=(view*100+(width+1)*10+opening*2).toString(16).padStart(64,'0');nodes.push({width,opening,sourceRgbSha256});
   const x=[-.5,-.25,0,.25,.5],gap=x.map((v,i)=>i===0||i===4?0:opening*(1-v*v*4)*(1+view*.1+width*.05));
   observations.push({view,width,opening,sourceRgbSha256,nativeSha256:'b'.repeat(64),evidenceSha256:'c'.repeat(64),reviewSha256:'d'.repeat(64),nativeSize:[1254,1254],uncertaintyNativePx:2,commissureUncertaintyNativePx:3,frame:[width*.1,opening*.02,1+width*.1,view*.001],input:{x,mean:[0,-.02,0,.01,0],gap},fit:{nativePixelsPerLocalUnit:200,maximumSampledErrorNativePx:1.5,continuousErrorCertified:false}});
  }
 }
 return {data:{kind:'observed-angular-mobile-labial-v1',baseRgbSha256,coordinateFrame,observations},bank:{referenceRgbSha256:baseRgbSha256,anchors,observedClosedContact:{coordinateFrame}}};
}

test('portable angular observations retain exact source nodes and convex positive gaps',()=>{
 const {data,bank}=fixture(),compiled=compileObservedMobileLabial(data,bank);
 for(let view=1;view<=4;view++)for(const width of [-1,-.37,0,.63,1])for(const opening of [0,1e-40,.2,.5,.77,1])for(const u of [-.5,-.3,0,.2,.5]){
  const q=compiled.sample({view,width,opening,u});assert.ok(q.gap>=0);if(opening>0&&Math.abs(u)<.5)assert.ok(q.gap>0);else assert.equal(q.gap,0);
 }
 const request={view:2,width:1,opening:1,u:0},before=compiled.sample(request);
 data.observations.forEach(o=>o.input.gap.fill(0));assert.deepEqual(compiled.sample(request),before);
 assert.throws(()=>compiled.sample({...request,opening:1e-300}),/underflows/);
 for(const change of [{view:0},{width:1.01},{opening:-.1},{u:.50001}])assert.throws(()=>compiled.sample({...request,...change}),/domain/);
});

test('format refuses incomplete, substituted, crossed, overflowed or unbound anatomy',()=>{
 for(const mutate of [
  d=>d.observations.pop(),d=>d.observations[1].sourceRgbSha256='f'.repeat(64),
  d=>d.coordinateFrame.referenceFrame=[380,520,121,0],d=>d.observations[1].input.gap[2]=-.01,
  d=>d.observations[1].input.mean[2]=1e40,d=>d.observations[1].fit.maximumSampledErrorNativePx=2.01,
  d=>d.observations[0].input.gap[2]=.1,d=>d.observations[1].input.mean[0]=.1,
  d=>d.observations[1].input.extra=true,d=>d.observations[1].nativeSize=[1254,0]
 ]){const {data,bank}=fixture();mutate(data);assert.throws(()=>validateObservedMobileLabial(data,bank));}
});

test('each native view inversely calibrates the physical canthal gap without a tiny-command phase floor',()=>{
 const {data,bank}=fixture(),model=compileObservedMobileLabial(data,bank);
 for(const view of [1,2,3,4])for(const width of [-1,-.4,0,.7,1])for(const desiredCanthalGap of [0,1e-30,1e-24,1e-12,.01,.1,.3]){
  const q=model.openingPhase({view,width,desiredCanthalGap});assert.ok(q.phase>=0&&q.phase<=1);if(desiredCanthalGap>0){assert.ok(q.phase>0);assert.ok(Math.abs(q.sourceCanthalGap-desiredCanthalGap)<=desiredCanthalGap*1e-11);}else assert.equal(q.phase,0);
 }
 assert.notEqual(model.openingPhase({view:1,width:0,desiredCanthalGap:.2}).phase,model.openingPhase({view:4,width:0,desiredCanthalGap:.2}).phase);
 assert.throws(()=>model.openingPhase({view:1,width:0,desiredCanthalGap:100}),/exceeds/);
 const invalid=fixture();invalid.data.observations.find(o=>o.view===1&&o.width===0&&o.opening===1).input.gap[2]=.001;assert.throws(()=>compileObservedMobileLabial(invalid.data,invalid.bank),/increasing/);
});

function fullFixture(){
 const f=fixture();f.data.kind='observed-five-view-mobile-labial-v2';
 for(const o of f.data.observations.filter(o=>o.view===1)){
  const v=structuredClone(o);v.view=0;v.sourceRgbSha256=v.width===0&&v.opening===0?f.data.baseRgbSha256:(900+(v.width+1)*10+v.opening*2).toString(16).padStart(64,'0');
  f.data.observations.push(v);f.bank.anchors[0].nodes.push({width:v.width,opening:v.opening,sourceRgbSha256:v.sourceRgbSha256});
 }return f;
}
test('an explicit five-view contract admits measured frontal anatomy and refuses incomplete or relabelled grids',()=>{
 const {data,bank}=fullFixture(),m=compileObservedMobileLabial(data,bank);assert.equal(m.hasFrontalObservations,true);
 for(const width of [-1,-.43,0,.7,1])for(const opening of [0,1e-24,.5,1]){const p=m.sample({view:0,width,opening,u:0});assert.ok(p.gap>=0);if(opening>0)assert.ok(p.gap>0);}
 assert.ok(m.openingPhase({view:0,width:-1,desiredCanthalGap:1e-24}).phase>0);
 for(const mutate of [f=>f.data.observations.pop(),f=>f.data.kind='observed-angular-mobile-labial-v1',f=>{const o=f.data.observations.find(o=>o.view===0&&o.width===0&&o.opening===0);o.sourceRgbSha256='f'.repeat(64);f.bank.anchors[0].nodes.find(o=>o.width===0&&o.opening===0).sourceRgbSha256=o.sourceRgbSha256;}]){const f=fullFixture();mutate(f);assert.throws(()=>validateObservedMobileLabial(f.data,f.bank));}
 const legacy=fixture();assert.equal(compileObservedMobileLabial(legacy.data,legacy.bank).hasFrontalObservations,false);
});

test('prepared native samplers retain exact legacy samples, independent results and refusal boundaries',()=>{
 for(const make of [fixture,fullFixture]){
  const {data,bank}=make(),model=compileObservedMobileLabial(data,bank);
  for(const view of model.hasFrontalObservations?[0,1,2,3,4]:[1,2,3,4])for(const width of [-1,-.37,0,.63,1])for(const opening of [0,1e-40,.2,.5,.77,1]){
   const sample=model.prepareSample({view,width,opening});
   for(const u of [-.5,-.499,-.3,0,.2,.499,.5])assert.deepEqual(sample(u),model.sample({view,width,opening,u}));
   const before=sample(0),mutated=sample(0);mutated.frame.fill(999);assert.deepEqual(sample(0),before);
   for(const u of [NaN,Infinity,-.50001,.50001])assert.throws(()=>sample(u),/domain/);
  }
  const request={view:1,width:0,opening:.5},sample=model.prepareSample(request),before=sample(.2);
  request.opening=0;data.observations.forEach(o=>o.input.gap.fill(0));assert.deepEqual(sample(.2),before);
  for(const change of [{view:5},{width:1.01},{opening:-.1},{opening:NaN}])assert.throws(()=>model.prepareSample({...request,...change}),/domain/);
  assert.throws(()=>model.prepareSample({...request,opening:1e-300}),/underflows/);
 }
});
test('precomputed probes and adjacent floating-point abscissae exactly match uncached native curves',()=>{
 const {data,bank}=fullFixture(),model=compileObservedMobileLabial(data,bank);
 for(const view of [0,1,4])for(const width of [-.7,0,.3])for(const opening of [0,.01,.4,.8,1]){
  const prepared=model.prepareSample({view,width,opening});
  for(const x of model.probeKnots)for(const u of [x,x+Number.EPSILON,x-Number.EPSILON])if(u>=-.5&&u<=.5)assert.deepEqual(prepared(u),model.sample({view,width,opening,u}));
 }
});

test('bounded exact native query reuse survives eviction and never rounds an abscissa',()=>{
 const {data,bank}=fullFixture(),model=compileObservedMobileLabial(data,bank),request={view:1,width:.31,opening:.73},sample=model.prepareSample(request);
 const queries=Array.from({length:4200},(_,i)=>-.49999+i*.99998/4199);
 for(const u of [...queries,...queries.slice(0,40).toReversed(),0,Number.EPSILON,-Number.EPSILON]){
  const expected=model.sample({...request,u});assert.deepEqual(sample(u),expected);assert.deepEqual(sample(u),expected);
 }
});

test('external material remains a separately bound, immutable contour at native nodes and transitions',()=>{
 const {data,bank}=fullFixture();data.kind='observed-five-view-mobile-labial-material-v3';data.columnMapping='outer-landmark-columns-v1';
 for(const o of data.observations){o.outerEvidenceSha256='e'.repeat(64);o.outer20=Array.from({length:20},(_,k)=>{const angle=Math.PI+k*Math.PI/10;return[(.55-.15*o.opening)*Math.cos(angle),(.1+.2*o.opening)*Math.sin(angle)];});}
 const model=compileObservedMobileLabial(data,bank);assert.equal(model.hasExternalMaterial,true);
 for(const o of data.observations)assert.deepEqual(model.prepareSample(o).outer,o.outer20);
 const request={view:0,width:-.37,opening:.22},before=model.prepareSample(request).outer;
 assert.equal(before.length,20);assert.ok(before.every(p=>p.every(Number.isFinite)));
 data.observations[0].outer20[0][0]=999;assert.deepEqual(model.prepareSample(request).outer,before);
 for(const mutate of [d=>delete d.observations[1].outerEvidenceSha256,d=>d.observations[1].outer20.reverse(),d=>d.observations[1].outer20.pop(),d=>d.observations[1].outer20[3][0]=NaN]){
  const valid=structuredClone(data);valid.observations[0].outer20=model.prepareSample(valid.observations[0]).outer.map(p=>[...p]);mutate(valid);assert.throws(()=>compileObservedMobileLabial(valid,bank));
 }
});

test('exterior continuation is an explicit material-only enum, absent on legacy archives',()=>{
 const {data,bank}=fullFixture();
 data.exteriorTransport='constant-boundary-displacement-v1';
 assert.throws(()=>validateObservedMobileLabial(data,bank),/exterior transport/);
 data.kind='observed-five-view-mobile-labial-material-v3';data.columnMapping='outer-landmark-columns-v1';
 for(const o of data.observations){o.outerEvidenceSha256='e'.repeat(64);o.outer20=Array.from({length:20},(_,k)=>{const a=Math.PI+k*Math.PI/10;return[.55*Math.cos(a),.3*Math.sin(a)];});}
 assert.doesNotThrow(()=>validateObservedMobileLabial(data,bank));
 for(const value of [null,false,'','looser-boundary',undefined]){const invalid={...data,exteriorTransport:value};assert.throws(()=>validateObservedMobileLabial(invalid,bank),/exterior transport/);}
 delete data.exteriorTransport;assert.doesNotThrow(()=>validateObservedMobileLabial(data,bank));
});
