import test from 'node:test';
import assert from 'node:assert/strict';
import {
 validatePhotographicOralMaterial,validatePhotographicOralObservation,
 selectPhotographicOralContributions,createPhotographicOralProjection,
 photographicOralSourcePoint,photographicOralSourceUV,
} from '../src/head/stable-appearance/photographic-oral-material.mjs';

const hash='a'.repeat(64);
function observation(tile=4){return {tile,sourceRgbSha256:hash,generationSha256:hash,evidenceSha256:hash,pose:[0,0,0,.5],supportBounds:[-.55,-.2,.55,.35],registration:{upper:[0,-.12,-.02],lower:[0,.12,.19]},visibility:{upperTeeth:true,lowerTeeth:true,tongue:true,palate:false}};}
function material(observations=[observation()]){return {kind:'photographic-oral-material-v1',baseRgbSha256:hash,evidenceSha256:hash,observations};}
const sourceTarget=observation=>({upper:observation.registration.upper?.filter((_,i)=>i!==1)??null,lower:observation.registration.lower?.slice(0,2)??null});
const close=(actual,expected)=>actual.forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-12,`${actual} != ${expected}`));

test('source-pose inverse is identity over the whole oral chart',()=>{
 const source=observation(),projection=createPhotographicOralProjection(source,sourceTarget(source));
 for(let y=0;y<=128;y++)for(let x=0;x<=32;x++){
  const point=[-.65+1.3*x/32,-.25+.65*y/128];close(photographicOralSourcePoint(point,projection),point);
 }
});

test('both dental bands translate rigidly while only the tissue gap changes',()=>{
 const source=observation(),target={upper:[.03,-.04],lower:[-.02,.23]},projection=createPhotographicOralProjection(source,target);
 for(const [band,shift]of [[source.registration.upper,projection.upperShift],[source.registration.lower,projection.lowerShift]]){
  const points=[[-.3,band[1]+.01],[.3,band[2]-.01]];
  const mapped=points.map(point=>photographicOralSourcePoint(point.map((v,i)=>v+shift[i]),projection));
  mapped.forEach((point,i)=>close(point,points[i]));
  close(mapped[1].map((v,i)=>v-mapped[0][i]),points[1].map((v,i)=>v-points[0][i]));
 }
 const midpoint=[.005,(target.upper[1]+target.lower[1])/2];
 close(photographicOralSourcePoint(midpoint,projection),[0,(source.registration.upper[2]+source.registration.lower[1])/2]);
 let last=-Infinity;
 for(let i=0;i<=100;i++){
  const y=target.upper[1]+i*(target.lower[1]-target.upper[1])/100;
  const mapped=photographicOralSourcePoint([0,y],projection)[1];assert.ok(mapped>last);last=mapped;
 }
});

test('one observed row translates the complete photograph; neither means identity',()=>{
 const source=observation();source.registration.lower=null;source.visibility.lowerTeeth=false;
 let projection=createPhotographicOralProjection(source,{upper:[.02,.01],lower:null});
 close(photographicOralSourcePoint([.2,.25],projection),[.18,.22]);
 assert.throws(()=>createPhotographicOralProjection(source,{upper:[.02,.01],lower:[0,.15]}),/unmeasured/);
 source.registration.upper=null;source.visibility.upperTeeth=false;
 projection=createPhotographicOralProjection(source,{upper:null,lower:null});
 close(photographicOralSourcePoint([.2,.25],projection),[.2,.25]);
});

test('visible thin teeth can retain photo pixels without claiming a qualified band',()=>{
 const source=observation();source.registration.lower=null;
 assert.equal(validatePhotographicOralObservation(source),source);
 const projection=createPhotographicOralProjection(source,{upper:[.02,.01],lower:null});
 close(photographicOralSourcePoint([.2,.25],projection),[.18,.22]);
 assert.equal(source.visibility.lowerTeeth,true);
 source.registration.upper=null;
 close(photographicOralSourcePoint([.2,.25],createPhotographicOralProjection(source,{upper:null,lower:null})),[.2,.25]);
});

test('UVs address only the oral half and reject unsupported points without edge clamp',()=>{
 const source=observation();source.supportBounds=[-.65,-.25,.65,.4];
 close(photographicOralSourceUV([-.65,-.25],source),[.5/256,128.5/256]);
 close(photographicOralSourceUV([.65,.4],source),[255.5/256,255.5/256]);
 assert.equal(photographicOralSourceUV([.65001,0],source),null);
 assert.equal(photographicOralSourceUV([0,-.25001],source),null);
});

test('selection is deterministic; closed zero-weight tiles need no observation',()=>{
 const a=observation(4),b=observation(5),data=material([a,b]);
 const selected=selectPhotographicOralContributions(data,[{tile:3,weight:0},{tile:5,weight:.5},{tile:4,weight:.5}]);
 assert.equal(selected[0].observation,a);assert.equal(selected[0].weight,1);assert.equal(selected.length,1);
 const exact=selectPhotographicOralContributions(data,[{tile:5,weight:1}]);assert.equal(exact[0].observation,b);
 assert.throws(()=>selectPhotographicOralContributions(data,[{tile:3,weight:.1}]),/Missing positively/);
});

test('registered blend normalizes weights and refuses incompatible observed rows',()=>{
 const a=observation(4),b=observation(5),data=material([a,b]);
 const selected=selectPhotographicOralContributions(data,[{tile:4,weight:.2},{tile:5,weight:.4}],{mode:'registered-blend'});
 close(selected.map(row=>row.weight),[2/3,1/3]);
 b.registration.lower=null;b.visibility.lowerTeeth=false;
 assert.throws(()=>selectPhotographicOralContributions(data,[{tile:4,weight:.5},{tile:5,weight:.5}],{mode:'registered-blend'}),/different observed/);
 const qualified=selectPhotographicOralContributions(data,[{tile:4,weight:.2},{tile:5,weight:.8}],{requiredVisibility:['lowerTeeth']});
 assert.equal(qualified[0].observation,a);
 assert.throws(()=>selectPhotographicOralContributions(data,[{tile:4,weight:1}],{requiredVisibility:['palate']}),/No observed/);
});

test('strict metadata rejects unknown keys, nonfinite coordinates and inconsistent support',()=>{
 const mutations=[
  value=>{value.unknown=1;},value=>{value.pose[0]=NaN;},value=>{value.pose[3]=0;},
  value=>{value.supportBounds[2]=Infinity;},value=>{value.supportBounds[2]=value.supportBounds[0];},
  value=>{value.registration.upper[1]=-.4;},value=>{value.registration.lower[1]=-.05;},
  value=>{value.visibility.upperTeeth=false;},
  value=>{value.registration.upper[0]=NaN;},value=>{value.visibility.palate='yes';},
  value=>{value.sourceRgbSha256='not-a-hash';},value=>{value.tile=45;},
 ];
 for(const mutate of mutations){const value=observation();mutate(value);assert.throws(()=>validatePhotographicOralObservation(value),RangeError);}
 assert.throws(()=>validatePhotographicOralMaterial({...material(),unexpected:true}),RangeError);
 assert.throws(()=>validatePhotographicOralMaterial(material([observation(),observation()])),/Duplicate/);
 assert.throws(()=>validatePhotographicOralMaterial(material([])),/limit/);
});

test('projection and weights fail on nonfinite, crossed or unbounded inputs',()=>{
 const source=observation(),data=material();
 for(const target of [{upper:[0,NaN],lower:[0,.2]},{upper:[0,.2],lower:[0,.1]},{upper:[1,0],lower:[0,.2]}])assert.throws(()=>createPhotographicOralProjection(source,target),RangeError);
 for(const weight of [NaN,Infinity,-.1,1.1])assert.throws(()=>selectPhotographicOralContributions(data,[{tile:4,weight}]),RangeError);
 assert.throws(()=>selectPhotographicOralContributions(data,[{tile:4,weight:1}],{mode:'rgb-fade'}),RangeError);
 assert.throws(()=>selectPhotographicOralContributions(data,[{tile:4,weight:1}],{unknown:true}),RangeError);
 assert.throws(()=>photographicOralSourcePoint([0,0],{upperShift:[Infinity,0],lowerShift:[0,0],targetGap:[0,.2]}),RangeError);
 assert.throws(()=>photographicOralSourcePoint([0,0],{upperShift:[0,0],lowerShift:[0,0],targetGap:[0,0]}),RangeError);
 assert.throws(()=>photographicOralSourcePoint([0,0],{upperShift:[0,0],lowerShift:[0,.3],targetGap:[0,.2]}),/Folded/);
});

test('selection and projection never mutate observations or caller state',()=>{
 const data=material([observation(4),observation(5)]),before=structuredClone(data),target={upper:[.03,-.04],lower:[-.02,.23]},targetBefore=structuredClone(target);
 const candidates=[{tile:4,weight:.25},{tile:5,weight:.75}],candidatesBefore=structuredClone(candidates);
 selectPhotographicOralContributions(data,candidates,{mode:'registered-blend'});
 createPhotographicOralProjection(data.observations[0],target);
 assert.deepEqual(data,before);assert.deepEqual(target,targetBefore);assert.deepEqual(candidates,candidatesBefore);
});
