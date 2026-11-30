import test from 'node:test';
import assert from 'node:assert/strict';
import {selectMouthBank} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-selection.mjs';
import {compileObservedFan} from '../../../packages/queen-client/src/head/nodal2d/observed-fan.mjs';
const anchor=index=>({index,oralFallbackRgb:[.1,.02,.025],nodes:[-1,0,1].flatMap(width=>[0,.5,1].map(opening=>({width,opening})))});
const full={anchors:[0,1,2,3,4].map(anchor)};
const close=(actual,expected,tolerance=1e-12)=>assert.ok(Math.abs(actual-expected)<tolerance,`${actual} != ${expected}`);
function partition(s,layers){
 assert.ok(s.nodes.length<=12);assert.equal(new Set(s.nodes.map(n=>n.layer)).size,s.nodes.length);
 assert.ok(s.nodes.every(n=>n.layer>=0&&n.layer<layers&&Number.isFinite(n.weight)&&n.weight>0));
 close(s.nodes.reduce((sum,n)=>sum+n.weight,0),1);close(s.coverage+s.frontalFallbackCoverage,1);
 assert.ok(s.oralNodes.length<=6);assert.equal(new Set(s.oralNodes.map(n=>n.layer)).size,s.oralNodes.length);
 assert.ok(s.oralNodes.every(n=>n.layer>=0&&n.layer<layers&&n.layer%3===2&&Number.isFinite(n.weight)&&n.weight>0));
 close(s.oralNodes.reduce((sum,n)=>sum+n.weight,0),1);
}
test('bank interpolation reproduces every measured mouth and head anchor exactly',()=>{
  for(const a of full.anchors)for(const[n,node]of a.nodes.entries()){
    const s=selectMouthBank(full,node.width,node.opening,[a.index],[1],1);
    assert.deepEqual(s.nodes,[{layer:a.index*9+n,weight:1}]);assert.equal(s.coverage,1);assert.equal(s.frontalFallbackCoverage,0);
    assert.deepEqual(s.oralNodes,[{layer:a.index*9+(node.width+1)*3+2,weight:1}]);
  }
});
test('mouth and head weights form a continuous nonnegative partition',()=>{
  for(let step=0;step<=100;step++){
    const t=step/100,s=selectMouthBank(full,2*t-1,t,[0,1,2],[.4,.35,.25],3);
    assert.ok(s.nodes.length<=12);assert.equal(s.coverage,1);
    assert.ok(Math.abs(s.nodes.reduce((v,n)=>v+n.weight,0)-1)<1e-12);
    assert.ok(s.nodes.every(n=>n.weight>0&&Number.isFinite(n.weight)));
  }
});
test('Missing angular weights use frontal material without dropping coverage or duplicating layers',()=>{
  const bank={anchors:[anchor(0)]};
  const s=selectMouthBank(bank,.2,.25,[0,1,4],[.4,.35,.25],3);
  assert.equal(s.coverage,.4);assert.equal(s.frontalFallbackCoverage,.6);partition(s,9);
  assert.deepEqual(s.nodes,selectMouthBank(bank,.2,.25,[0],[1],1).nodes);
  for(const [fields,weights] of [[[1],[1]],[[1,2,4],[.2,.35,.45]]]){
   const none=selectMouthBank(bank,0,.5,fields,weights,fields.length);
   assert.deepEqual(none,{nodes:[{layer:4,weight:1}],oralNodes:[{layer:5,weight:1}],coverage:0,frontalFallbackCoverage:1,fallback:[.1,.02,.025],oralMass:1});
  }
});
test('negative rest opening stays on the measured closed row and rejects nonfinite controls',()=>{
  assert.deepEqual(selectMouthBank(full,0,-.16,[0],[1],1).nodes,[{layer:3,weight:1}]);
  assert.throws(()=>selectMouthBank(full,NaN,.2,[0],[1],1));
});

test('closed states keep oral reveal at zero while open controls increase it continuously',()=>{
 const s=selectMouthBank(full,0,.1,[0],[1],1);assert.ok(Math.abs(s.oralMass-.2)<1e-12);
 assert.equal(selectMouthBank(full,0,0,[0],[1],1).oralMass,0);
 assert.equal(selectMouthBank(full,0,.75,[0],[1],1).oralMass,1);
});

test('Cavity sources stay open and fixed through articulation; width and angle still interpolate',()=>{
 const bank={anchors:[anchor(0),anchor(3)]};
 for(const width of [-1,-.25,0,.2,1]){
  const reference=selectMouthBank(bank,width,1,[0,2,3],[.2,.3,.5],3).oralNodes;
  for(const opening of [-.16,0,.01,.04,.08,.25,.5,.75,1]){
   const s=selectMouthBank(bank,width,opening,[0,2,3],[.2,.3,.5],3);
   partition(s,18);assert.deepEqual(s.oralNodes,reference);
   close(s.oralNodes.filter(n=>n.layer>=9).reduce((sum,n)=>sum+n.weight,0),.5);
  }
 }
});

test('Sparse angles address their packed layers and aggregate frontal substitution',()=>{
 const bank={anchors:[anchor(0),anchor(3)]};
 assert.deepEqual(selectMouthBank(bank,0,.5,[3],[1],1).nodes,[{layer:13,weight:1}]);
 const mixed=selectMouthBank(bank,.25,.75,[0,2,3],[.2,.3,.5],3);
 close(mixed.coverage,.7);close(mixed.frontalFallbackCoverage,.3);partition(mixed,18);
 close(mixed.nodes.filter(n=>n.layer>=9).reduce((n,v)=>n+v.weight,0),.5);
 close(mixed.nodes.filter(n=>n.layer<9).reduce((n,v)=>n+v.weight,0),.5);
});

test('Oral colour and valid cavity mass follow the same substituted material weights',()=>{
 const bank={anchors:[anchor(0),{...anchor(3),oralFallbackRgb:[.3,.2,.125]}]};
 for(const opening of [0,.1,.5,.75,1]){
  const s=selectMouthBank(bank,.2,opening,[0,2,3],[.2,.3,.5],3);partition(s,18);
  s.fallback.forEach((v,i)=>close(v,(bank.anchors[0].oralFallbackRgb[i]+bank.anchors[1].oralFallbackRgb[i])/2));
  close(s.oralMass,Math.min(1,opening*2));
 }
});

const fan=compileObservedFan({neutralNode:0,nodes:[[0,0],[-1,0],[0,-1],[1,0],[0,1]],fan:{patches:[[0,1,2],[0,2,3],[0,3,4],[0,4,1]],textureIds:[0,1,2,3,4]}});
const storage={fields:new Int32Array(4),textures:new Int32Array(4),weights:new Float32Array(4)};
test('Actual Float32 head selection always partitions observed or substituted materials within twelve samples',()=>{
 const banks=[full,{anchors:[anchor(0)]},{anchors:[anchor(0),anchor(3)]}];
 for(let x=-20;x<=20;x++)for(let y=-20;y<=20;y++){
  if(Math.abs(x)+Math.abs(y)>20)continue;
  const count=fan.writeInto(x/20,y/20,storage);
  for(const bank of banks)for(const [width,opening] of [[-.2,.23],[.7,.86],[0,.5]]){
   const s=selectMouthBank(bank,width,opening,storage.fields,storage.weights,count);partition(s,bank.anchors.length*9);
   if(bank===full){assert.equal(s.coverage,1);assert.equal(s.frontalFallbackCoverage,0);}
  }
 }
});

test('Material weights remain continuous across angular triangle boundaries and at missing anchors',()=>{
 const bank={anchors:[anchor(0),anchor(1),anchor(2)]};
 function pose(x,y){const count=fan.writeInto(x,y,storage);return selectMouthBank(bank,.23,.26,storage.fields,storage.weights,count);}
 const distance=(a,b)=>{const av=new Map(a.nodes.map(n=>[n.layer,n.weight])),bv=new Map(b.nodes.map(n=>[n.layer,n.weight]));return Math.max(...[...new Set([...av.keys(),...bv.keys()])].map(k=>Math.abs((av.get(k)??0)-(bv.get(k)??0))));};
 const e=1e-6;
 for(const [a,b] of [[pose(-.6,-e),pose(-.6,e)],[pose(.6,-e),pose(.6,e)],[pose(-e,0),pose(e,0)],[pose(1,0),pose(1-e,0)]]){
  partition(a,27);partition(b,27);assert.ok(distance(a,b)<4e-6);close(a.coverage,b.coverage,4e-6);close(a.frontalFallbackCoverage,b.frontalFallbackCoverage,4e-6);
 }
 const missing=pose(1,0);assert.equal(missing.coverage,0);assert.equal(missing.frontalFallbackCoverage,1);assert.ok(missing.nodes.every(n=>n.layer<9));
});

test('V2 oral sources remain neutral-open through every width and opening while lip materials still change',()=>{
 const bank={version:2,anchors:[anchor(0),anchor(3)]},fields=[0,2,3],weights=[.2,.3,.5];
 const expected=[{layer:5,weight:.5},{layer:14,weight:.5}];
 for(const width of [-1,-.75,-.2,0,.2,.75,1])for(const opening of [-.16,0,.01,.08,.25,.5,.8,1]){
  const s=selectMouthBank(bank,width,opening,fields,weights,3);partition(s,18);assert.deepEqual(s.oralNodes,expected);assert.ok(s.oralNodes.length<=3);
  close(s.oralMass,Math.min(1,Math.max(0,opening)*2));close(s.coverage,.7);close(s.frontalFallbackCoverage,.3);
 }
 const narrow=selectMouthBank(bank,-1,.5,fields,weights,3),wide=selectMouthBank(bank,1,.5,fields,weights,3);
 assert.notDeepEqual(narrow.nodes,wide.nodes,'width still changes lips');assert.deepEqual(narrow.oralNodes,wide.oralNodes,'width never changes teeth material');
 const legacy={...bank,version:1};assert.notDeepEqual(selectMouthBank(legacy,-1,.5,fields,weights,3).oralNodes,selectMouthBank(legacy,1,.5,fields,weights,3).oralNodes,'v1 width selection remains unchanged');
});

test('V2 oral angle weights and missing-angle substitution stay normalized in the packed layer order',()=>{
 const banks=[{...full,version:2},{version:2,anchors:[anchor(0)]},{version:2,anchors:[anchor(0),anchor(3)]}];
 for(let x=-10;x<=10;x++)for(let y=-10;y<=10;y++){
  if(Math.abs(x)+Math.abs(y)>10)continue;
  const count=fan.writeInto(x/10,y/10,storage);
  for(const bank of banks){
   const s=selectMouthBank(bank,-.3,.12,storage.fields,storage.weights,count);partition(s,bank.anchors.length*9);assert.ok(s.oralNodes.length<=3);
   assert.ok(s.oralNodes.every(n=>n.layer%9===5));
   assert.deepEqual(s.oralNodes,selectMouthBank(bank,.8,.91,storage.fields,storage.weights,count).oralNodes);
  }
 }
 const s=selectMouthBank(banks[2],-1,1,[1,2,4],[.2,.35,.45],3);
 assert.deepEqual(s.oralNodes,[{layer:5,weight:1}]);assert.equal(s.coverage,0);assert.equal(s.frontalFallbackCoverage,1);
});

test('Measured frontal material phase never moves dental sources, reveal or angular samples',()=>{
 const bank={version:2,anchors:[anchor(0),anchor(3)]},fields=[0,3],weights=[.4,.6];
 for(const smoothMaterials of [false,true])for(const opening of [0,.1,.5,1]){
  const baseline=selectMouthBank(bank,.2,opening,fields,weights,2,{smoothMaterials});
  const s=selectMouthBank(bank,.2,opening,fields,weights,2,{smoothMaterials,frontalMaterialOpening:opening*.6});
  assert.deepEqual(s.nodes.filter(n=>n.layer>=9),baseline.nodes.filter(n=>n.layer>=9));
  assert.deepEqual(s.oralNodes,baseline.oralNodes);close(s.oralMass,baseline.oralMass);
  close(s.nodes.reduce((sum,n)=>sum+n.weight,0),1);assert.ok(s.nodes.every(n=>n.weight>0));
 }
});
