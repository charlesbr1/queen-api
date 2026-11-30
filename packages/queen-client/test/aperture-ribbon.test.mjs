import test from 'node:test';
import assert from 'node:assert/strict';
import {compileApertureRibbon,apertureRibbonAt,prepareApertureRibbonSampler,apertureRibbonGlsl} from '../src/head/stable-appearance/aperture-ribbon.mjs';
const input=()=>({x:[-.5,-.25,0,.25,.5],mean:[.03,.02,.01,.025,.04],gap:[0,.4,.5,.35,0],apertureScale:.2,centreShift:.01});
test('ordered probe sampler is exact across knots, backwards queries and outside the domain',()=>{
 for(const count of [3,5,17,33])for(const scale of [1e-24,.2,1]){
  const x=Array.from({length:count},(_,i)=>-.5+i/(count-1)),r=compileApertureRibbon({x,mean:x.map(v=>.03*Math.sin(v*8)),gap:x.map((v,i)=>i===0||i===count-1?0:1-4*v*v),apertureScale:scale,centreShift:.013}),sample=prepareApertureRibbonSampler(r);
  const probes=[-1,...r.x,...Array.from({length:513},(_,i)=>-.5+i/512),1,...r.x.toReversed(),0,-1,.5,-.5];
  for(const p of probes)assert.deepEqual(sample(p),apertureRibbonAt(r,p));
  assert.throws(()=>sample(NaN),/finite query/);assert.throws(()=>sample(Infinity),/finite query/);
 }
});

test('Float32 upload rejects the three finite overflow counterexamples and preserves inputs',()=>{
 const a=input(),before=JSON.stringify(a);compileApertureRibbon(a);assert.equal(JSON.stringify(a),before);
 for(const mutate of [v=>v.apertureScale=1e40,v=>v.centreShift=1e40,v=>v.mean[0]=1e40,v=>v.gap[2]=1e40,v=>v.apertureScale=1e-50,v=>{v.apertureScale=1e-45;v.gap=v.gap.map(x=>x*.5);},v=>v.x[2]=v.x[1]+1e-12]){const v=input();mutate(v);assert.throws(()=>compileApertureRibbon(v));}
});

test('positive gap hull survives tiny commands without reclassifying them as closed',()=>{
 for(const amplitude of [1,1e-4,1e-8,1e-12,1e-24]){
  const r=compileApertureRibbon({...input(),apertureScale:amplitude});assert.equal(r.positive,true);
  assert.ok(apertureRibbonAt(r,0,{float32:true}).gap>0);
  for(let i=0;i<=1000;i++){const q=apertureRibbonAt(r,-.5+i/1000,{float32:true});assert.ok(q.gap>=0);assert.ok(q.upper<=q.lower);}
 }
 const tiny=apertureRibbonAt(compileApertureRibbon({...input(),apertureScale:1e-24}),0,{float32:true});
 assert.equal(tiny.edgeDifferenceResolved,false);assert.ok(tiny.gap>0);
});

test('strict domain and shared corners do not extrapolate or invent a cavity',()=>{
 const r=compileApertureRibbon(input());
 assert.deepEqual(apertureRibbonAt(r,-.5001),{inside:false});assert.deepEqual(apertureRibbonAt(r,.5001),{inside:false});
 for(const x of [-.5,.5]){const q=apertureRibbonAt(r,x,{float32:true});assert.equal(q.gap,0);assert.equal(q.upper,q.lower);}
 const negative=input();negative.gap[1]=-.01;assert.throws(()=>compileApertureRibbon(negative));
 const corners=input();corners.gap[0]=.01;assert.throws(()=>compileApertureRibbon(corners));
});

test('the measured GPU right-commissure counterexample retains an exact zero endpoint',()=>{
 const r=compileApertureRibbon({x:[-.5083204507827759,-.15400026738643646,.06532393395900726,.2544434666633606,.49681735038757324],mean:[.009784944355487823,.020351801067590714,.03288988396525383,.02362547256052494,.0014262974727898836],gap:[0,1.072067141532898,1.2791595458984375,1.072042465209961,0],apertureScale:2.564326049798839e-7,centreShift:6.69967158753773e-8});
 const q=apertureRibbonAt(r,r.x.at(-1),{float32:true});assert.equal(q.gap,0);assert.equal(q.upper,q.lower);
 const bytes=new ArrayBuffer(4),f=new Float32Array(bytes),u=new Uint32Array(bytes);f[0]=r.x.at(-1);u[0]--;assert.ok(apertureRibbonAt(r,f[0],{float32:true}).gap>0);
});

test('capacity bounds shader storage and its mean/gap expression is shared',()=>{
 for(const n of [3,5,9,33]){const source=apertureRibbonGlsl(n);assert.ok(source.includes(`apertureRibbonMean[${n-1}]`));assert.ok(source.includes('return vec3(m-.5*g,m+.5*g,g)'));}
 for(const n of [0,2,34,Infinity])assert.throws(()=>apertureRibbonGlsl(n));
});

// Keep the old double arithmetic as an independent operation-order oracle.
// Optimizing its hot path must preserve tiny gaps and exact native endpoints.
test('direct double sampler preserves the original convex operation order',()=>{
 const bezier=(v,t)=>{const f=x=>x,s=f(1-t),mix=(a,b)=>f(f(s*a)+f(t*b)),a=mix(v[0],v[1]),b=mix(v[1],v[2]),c=mix(v[2],v[3]);return mix(mix(a,b),mix(b,c));};
 for(const scale of [1,.01,1e-12,1e-24]){
  const r=compileApertureRibbon({...input(),apertureScale:scale});
  for(const x of [...r.x,...Array.from({length:257},(_,i)=>-.5+i/256)]){
   let k=0;while(k<r.count-2&&x>=r.x[k+1])k++;
   const l=x-r.x[k],h=r.x[k+1]-r.x[k],d=r.x[k+1]-x,t=l<=d?l/h:1-d/h,a=Math.min(1,Math.abs(x)/.5);
   const mean=bezier(r.meanBezier[k],t)+r.centreShift*(1-a*a*(3-2*a)),gap=r.apertureScale*bezier(r.gapBezier[k],t),upper=mean-.5*gap,lower=mean+.5*gap;
   assert.deepEqual(apertureRibbonAt(r,x),{inside:true,mean,gap,upper,lower,edgeDifferenceResolved:gap===0||lower>upper});
  }
 }
});
