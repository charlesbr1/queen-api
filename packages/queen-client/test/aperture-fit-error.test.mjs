import test from 'node:test';import assert from 'node:assert/strict';
import {compileApertureRibbon,prepareApertureRibbonSampler} from '../src/head/stable-appearance/aperture-ribbon.mjs';
import {prepareApertureFitError} from '../src/head/stable-appearance/aperture-fit-error.mjs';
const pack=(probes,values)=>Float64Array.from(probes.flatMap(x=>{const {mean,gap}=values(x);return [mean,gap];}));
test('interval reuse retains every strict full-scan maximum and first worst probe, including Float32 scale differences',()=>{
 const probes=Array.from({length:257},(_,i)=>-.5+i/256),values=x=>({mean:.02*Math.sin(x*28),gap:1-4*x*x});
 for(const scale of [1e-24,.123456789,.7]){
  const cached=prepareApertureFitError(probes,pack(probes,values),250,scale);let knots=[-.5,-.25,0,.25,.5];
  for(let iteration=0;iteration<20;iteration++){
   const ribbon=compileApertureRibbon({x:knots,mean:knots.map(x=>values(x).mean),gap:knots.map(x=>values(x).gap),apertureScale:scale});
   const sample=prepareApertureRibbonSampler(ribbon);let maximum=0,worst=0;
   for(const x of probes){const q=sample(x),source=values(x),error=(Math.abs(q.mean-source.mean)+.5*Math.abs(q.gap-scale*source.gap))*250;if(error>maximum){maximum=error;worst=x;}}
   assert.deepEqual(cached(ribbon),{maximum,worst});assert.deepEqual(cached(ribbon),{maximum,worst});
   if(knots.includes(worst))break;knots=[...knots,worst].sort((a,b)=>a-b);
  }
 }
});

test('grouped candidates expose only failing interval maxima without losing the global worst probe',()=>{
 const probes=Array.from({length:257},(_,i)=>-.5+i/256),values=x=>({mean:.02*Math.sin(x*28),gap:1-4*x*x});
 const knots=[-.5,-.25,0,.25,.5],ribbon=compileApertureRibbon({x:knots,mean:knots.map(x=>values(x).mean),gap:knots.map(x=>values(x).gap),apertureScale:.7});
 const packed=pack(probes,values);
 const plain=prepareApertureFitError(probes,packed,250,.7)(ribbon),grouped=prepareApertureFitError(probes,packed,250,.7,.25)(ribbon);
 assert.equal(grouped.maximum,plain.maximum);assert.equal(grouped.worst,plain.worst);
 assert(grouped.violations.length>1);assert(grouped.violations.every(e=>e.maximum>.25&&probes.includes(e.worst)));
 assert(grouped.violations.some(e=>e.maximum===plain.maximum&&e.worst===plain.worst));
 assert.deepEqual(prepareApertureFitError(probes,packed,250,.7,Infinity)(ribbon).violations,[]);
});

test('interval cache retains the compiled immutable ribbon gate even on a cache hit',()=>{
 const x=[-.5,0,.5],values=x=>({mean:0,gap:1-4*x*x}),ribbon=compileApertureRibbon({x,mean:[0,0,0],gap:[0,1,0]}),measure=prepareApertureFitError(x,pack(x,values),250,1);
 measure(ribbon);
 for(const invalid of [{...ribbon},Object.freeze({...ribbon,kind:'unbound'}),Object.freeze({...ribbon,x:[...ribbon.x]})])assert.throws(()=>measure(invalid),/Immutable compiled/);
});
