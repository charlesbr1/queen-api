import test from 'node:test';
import assert from 'node:assert/strict';
import {photographicMouthFrame} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {photographicOralSourcePoint} from '../src/head/stable-appearance/photographic-oral-material.mjs';

const hash='a'.repeat(64);
const close=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-12,`${a} != ${b}`));
function fixture(registrations){
 const observations=registrations.map((registration,tile)=>({tile,sourceRgbSha256:hash,generationSha256:hash,evidenceSha256:hash,
  pose:[0,0,0,.5],supportBounds:[-.55,-.24,.55,.39],registration,
  visibility:{upperTeeth:true,lowerTeeth:true,tongue:true,palate:false}}));
 return {anchors:[{nodes:registrations.map(()=>({width:0,opening:.5}))}],
  preparedMaterials:{kind:'photographic-oral-material-v1',baseRgbSha256:hash,evidenceSha256:hash,observations}};
}

test('partial registrations cannot cross the common target of a paired photograph',()=>{
 const bank=fixture([
  {upper:[0,-.03,0],lower:[0,.02,.05]},
  {upper:[.04,.26,.30],lower:null},
  {upper:null,lower:[-.04,-.20,-.17]},
 ]),before=structuredClone(bank);
 // Independent row averaging would yield upper=.12857 and lower=-.07429.
 const frame=photographicMouthFrame(bank,[{layer:0,weight:.4},{layer:1,weight:.3},{layer:2,weight:.3}]);
 assert.equal(frame.observation.tile,0);close(frame.target.upper,[0,0]);close(frame.target.lower,[0,.02]);
 assert.deepEqual(frame.targetCohort,{registration:'paired',candidateCount:1});
 for(const point of [[-.2,-.03],[0,.01],[.3,.05]])close(photographicOralSourcePoint(point,frame.projection),point);
 assert.deepEqual(bank,before);
});

test('paired targets retain the convex gap and rigid enamel across the cohort',()=>{
 const bank=fixture([
  {upper:[0,-.08,0],lower:[0,.06,.10]},
  {upper:[.04,.01,.07],lower:[-.02,.09,.15]},
  {upper:[.1,.25,.30],lower:null},
 ]);
 for(let i=0;i<=100;i++){
  const a=.45+.001*i,b=.8-a,frame=photographicMouthFrame(bank,[{layer:0,weight:a},{layer:1,weight:b},{layer:2,weight:.2}]);
  close(frame.target.upper,[.04*b/.8,.07*b/.8]);close(frame.target.lower,[-.02*b/.8,(.06*a+.09*b)/.8]);
  assert.ok(frame.target.lower[1]>frame.target.upper[1]);assert.equal(frame.targetCohort.candidateCount,2);
  for(const [key,shift]of [['upper',frame.projection.upperShift],['lower',frame.projection.lowerShift]]){
   const band=frame.observation.registration[key];
   for(const y of [band[1],(band[1]+band[2])/2,band[2]]){
    const point=[.12,y];close(photographicOralSourcePoint(point.map((v,k)=>v+shift[k]),frame.projection),point);
   }
  }
 }
});

test('one qualified row uses its observed cohort while an unqualified photo stays identity',()=>{
 const bank=fixture([
  {upper:[0,-.08,0],lower:null},
  {upper:[.04,-.06,.02],lower:[0,.1,.15]},
  {upper:null,lower:[0,.2,.25]},
  {upper:null,lower:null},
 ]);
 const frame=photographicMouthFrame(bank,[{layer:0,weight:.5},{layer:1,weight:.3},{layer:2,weight:.2}]);
 close(frame.target.upper,[.015,.0075]);assert.equal(frame.target.lower,null);
 assert.deepEqual(frame.targetCohort,{registration:'upper',candidateCount:2});
 assert.equal(frame.observation.visibility.lowerTeeth,true);
 close(frame.projection.upperShift,frame.projection.lowerShift);
 const identity=photographicMouthFrame(bank,[{layer:1,weight:.4},{layer:3,weight:.6}]);
 assert.deepEqual(identity.target,{upper:null,lower:null});
 assert.deepEqual(identity.targetCohort,{registration:'identity',candidateCount:0});
 close(photographicOralSourcePoint([.1,.2],identity.projection),[.1,.2]);
});

test('dominant selection remains deterministic and its photographic change is explicit',()=>{
 const bank=fixture([{upper:[0,-.08,0],lower:[0,.1,.15]},{upper:[0,-.08,0],lower:[0,.1,.15]}]);
 const frames=[.4999,.5,.5001].map(weight=>photographicMouthFrame(bank,[{layer:0,weight:1-weight},{layer:1,weight}]));
 assert.deepEqual(frames.map(f=>f.observation.tile),[0,0,1]);
 assert.deepEqual(frames.map(f=>f.target),Array(3).fill(frames[0].target));
 // Identical geometric targets do not establish photographic continuity.
 for(const frame of frames)assert.equal(frame.selection,'dominant');
});
