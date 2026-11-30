import {test} from 'node:test';
import assert from 'node:assert/strict';
import {withRoundedGlideRelease,createDurationCoarticulationSupport,writeDurationCoarticulatedPose} from '../../src/engine/speech/duration-coarticulation.ts';
import {VISUAL_CLASS as V} from '@cercle/queen-commons/internal/engine/speech/visual-pronunciation';

const plan=()=>({classIds:Uint8Array.of(V.BILABIAL_CLOSE,V.ROUND_FRONT,V.WIDE_EI),
 startSamples:Uint32Array.of(1000,3000,3400),endSamples:Uint32Array.of(3000,3400,6000),
 acousticStartSamples:Uint32Array.of(2800,3100,3500),acousticEndSamples:Uint32Array.of(3000,3300,3700),
 acousticAnchorSamples:Uint32Array.of(2900,3200,3600),weights:Float32Array.of(1,1,1),
 phoneSymbols:['p','y','i'],visualPhoneSymbols:['p','ɥ','i'],segmentCount:3,endSample:6000,timing:'phone-aligned',source:'aligned-ipa'});

test('Brief rounded release borrows a bounded width interval without changing acoustic or contact support',()=>{
 const p=plan(),saved=structuredClone(p),support=createDurationCoarticulationSupport(p,0,960,768),before=structuredClone(support);
 const next=withRoundedGlideRelease(p,support);
 assert.equal(next.widthEnds[1]-support.ends[1],192);
 assert.equal(next.widthEnds[1],next.widthStarts[2]);
 assert.deepEqual(next.starts,support.starts);assert.deepEqual(next.ends,support.ends);
 assert.deepEqual(p,saved);assert.deepEqual(support,before);
});
test('A pause, an ordinary y+i or a nonlabial onset cannot acquire rounded-release timing',()=>{
 for(const change of [p=>p.visualPhoneSymbols=['p','y','i'],p=>p.classIds[0]=V.DENTAL_ALVEOLAR,p=>p.startSamples[1]=3100,p=>p.startSamples[2]=3500,p=>p.acousticEndSamples[1]=3800,p=>p.acousticStartSamples[2]=4300,p=>p.acousticStartSamples=undefined]){
  const p=plan();change(p);const s=createDurationCoarticulationSupport(p,0,960,768);assert.equal(withRoundedGlideRelease(p,s),s);
 }
 const p=plan();p.endSamples[2]=3403;const s=createDurationCoarticulationSupport(p,0,960,768),n=withRoundedGlideRelease(p,s);
 assert.equal(n.widthEnds[1]-s.ends[1],1);assert(n.widthStarts[2]<n.widthEnds[2]);
});
test('Every coarticulated width stays convex and continuous; other channels remain bit-identical',()=>{
 const p=plan(),s=createDurationCoarticulationSupport(p,0,960,768),n=withRoundedGlideRelease(p,s);
 const sample=(support,t,constant=false)=>{const out=new Float32Array(6),scratch=new Float32Array(6);
  writeDurationCoarticulatedPose(p,support,t,.7,(id,w,e,dest,index)=>dest.set(index===undefined?[0,0,0,0,0,0]:[constant?.2:[-.16,-.3,.24][index],.12*index,-.2-.1*index,.03*index,.2*index,.3*index]),out,scratch);return out;};
 let last=sample(n,0);
 for(let t=1;t<8000;t++){
  const a=sample(s,t),b=sample(n,t);assert.deepEqual(b.slice(1),a.slice(1));assert(b[0]>=-.300001&&b[0]<=.240001);assert(Math.abs(b[0]-last[0])<.002);last=b;
  assert.equal(sample(s,t,true)[0],sample(n,t,true)[0]);
 }
});
