import test from 'node:test';import assert from 'node:assert/strict';
import {compileObservedLipSampler} from '../src/head/stable-appearance/observed-lip-sampler.mjs';
import {observedLipProfileKnots,observedUpperInnerKnots,OBSERVED_LIP_PROFILE_KIND,OBSERVED_LIP_SHAPE_KIND,OBSERVED_LIP_PROFILE_X,OBSERVED_LIP_CONTOUR_X} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
import {prepareFeatureVectorTransport} from '../src/head/stable-appearance/feature-vector-transport.mjs';
import {fromFeaturePoint,toFeaturePoint} from '../src/head/nodal2d/local-features.mjs';
import {createSurfaceUpdater} from '../src/head/stable-appearance/surface-update-cache.mjs';
import {compileApertureRibbon,apertureRibbonAt,prepareApertureRibbonSampler} from '../src/head/stable-appearance/aperture-ribbon.mjs';

test('prepared measured lip profiles retain every Float32 knot of the direct PCHIP oracle',()=>{
 for(const x of [OBSERVED_LIP_PROFILE_X,OBSERVED_LIP_CONTOUR_X]){
  const table=offset=>[-1,0,1].map(w=>[0,.5,1].map(o=>x.map((q,i)=>offset+.02*Math.sin(i*1.7+o*2+w)+.03*o+.01*w)));
  const data={kind:x.length===9?OBSERVED_LIP_PROFILE_KIND:OBSERVED_LIP_SHAPE_KIND,x:[...x],upperIOD:table(.08),lowerIOD:table(.09),...(x.length===33?{upperInnerOffsetIOD:table(0)}:{})};
  const original=structuredClone(data),sample=compileObservedLipSampler(data),out=new Float32Array(132),inner=new Float32Array(66);
  data.upperIOD[0][0][0]=999; // compilation owns its source snapshot
  for(const o of [-.1,0,1e-14,.025,.23,.5,.50000001,.91,1,1.1])for(const w of [-1.1,-1,-.73,-1e-12,0,.33,.9,1,1.1])for(const scale of [.73,1,1.123456789]){
   const expected=observedLipProfileKnots(original,o,w,scale,new Float32Array(132));
   for(let repeat=0;repeat<2;repeat++){
    out.fill(999);inner.fill(999);sample(o,w,scale,out,inner);assert.deepEqual(out,expected);
    if(x.length===33)assert.deepEqual(inner,observedUpperInnerKnots(original,o,w,scale));
   }
  }
  for(const args of [[NaN,0,1],[0,Infinity,1],[0,0,0]])assert.throws(()=>sample(...args,out,inner));
 }
 assert.equal(compileObservedLipSampler(undefined),null);
});

test('prepared feature vectors preserve the point-conversion order exactly',()=>{
 for(let i=1;i<=100;i++){
  const frames=Array.from({length:4},(_,j)=>[.11*i/(j+3),.13*j+.001*i,.3+Math.sin(i+j)*.1,.1*Math.cos(i-j)]),[r,c,n,t]=frames;
  const map=p=>toFeaturePoint(fromFeaturePoint(toFeaturePoint(fromFeaturePoint(p,r),c),n),t),zero=map([0,0]),sample=prepareFeatureVectorTransport(...frames);
  for(const p of [[0,0],[0,1],[-.5,1e-8],[.237,-.199]]){const expected=map(p).map((v,k)=>v-zero[k]);assert.deepEqual(sample(...p,[0,0]),expected);}
 }
});

test('surface cache restores every owned output across alternating canonical and display poses',()=>{
 let updates=0;
 const surface=Object.fromEntries(['target','headTarget','rearTarget','dentalTarget','projectedDepth','observedHeadWeights'].map((k,i)=>[k,new Float32Array(i+1)]));
 surface.update=(y,p,r,b,a)=>{updates++;if(!Number.isFinite(y))throw Error('invalid');for(const [i,k]of Object.keys(surface).filter(k=>k!=='update').entries())surface[k].fill(i+y+p+r+b+(a?.mandible?.angle??0));return surface.target;};
 const update=createSurfaceUpdater(surface),snapshot=()=>Object.fromEntries(Object.entries(surface).filter(([,v])=>ArrayBuffer.isView(v)).map(([k,v])=>[k,v.slice()]));
 const articulation={opening:.4,mandible:{angle:.3}};
 update(1,2,0,0,articulation);const display=snapshot();update(0,0);const canonical=snapshot();
 for(const v of Object.values(surface))if(ArrayBuffer.isView(v))v.fill(999);
 update(1,2,0,0,articulation);assert.equal(updates,2);assert.deepEqual(snapshot(),display);
 update(0,0);assert.deepEqual(snapshot(),canonical);assert.equal(updates,2);
 assert.throws(()=>update(NaN,0));update(1,2,0,0,articulation);assert.deepEqual(snapshot(),display);assert.equal(updates,3);
 articulation.mandible.angle=.4;update(1,2,0,0,articulation);assert.equal(updates,4);assert.notDeepEqual(snapshot(),display);
});

test('allocation-free ribbon samples retain backwards scans, bounds and tiny positive gaps',()=>{
 for(const scale of [1,1e-30]){
  const r=compileApertureRibbon({x:[-.5,-.19,0,.22,.5],mean:[0,-.1,.03,.1,0],gap:[0,.4,.7,.2,0],apertureScale:scale}),sample=prepareApertureRibbonSampler(r),out=[999,999];
  for(const x of [-.51,-.5,-.199,.5,.51,0,.123,-.34]){const expected=apertureRibbonAt(r,x);assert.equal(sample.into(x,out),expected.inside);if(expected.inside)assert.deepEqual(out,[expected.mean,expected.gap]);}
  assert.throws(()=>sample.into(NaN,out));
 }
});
