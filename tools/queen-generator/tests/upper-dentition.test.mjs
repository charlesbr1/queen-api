import test from 'node:test';
import assert from 'node:assert/strict';
import {rigidUpperArch,completeUpperLaterals} from '../../../packages/queen-client/src/head/stable-appearance/upper-dentition.mjs';

const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);
const dot=(row,p)=>row[0]*p[0]+row[1]*p[1]+row[2];
function rotation(yaw,pitch,roll=0){
 const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,r=roll*Math.PI/180;
 return v=>{const x=Math.cos(a)*v[0]+Math.sin(a)*v[2],y=Math.sin(b)*Math.sin(a)*v[0]+Math.cos(b)*v[1]-Math.sin(b)*Math.cos(a)*v[2];return [Math.cos(r)*x-Math.sin(r)*y,Math.sin(r)*x+Math.cos(r)*y];};
}
// Evaluate the piecewise inverse on known projected crown positions.
function sample(arch,p){
 const x=dot(arch.x,p);let i=7;
 for(let j=0;j<8;j++)if(x<=arch.knots[(j+1)*3]){i=j;break;}
 const k=arch.knots,t=(x-k[i*3])/(k[(i+1)*3]-k[i*3]);
 return k[i*3+1]*(1-t)+k[(i+1)*3+1]*t;
}
test('Upper crowns remain attached to their maxillary centre through combined yaw, pitch, roll and resize',()=>{
 for(const size of[512,768,1024])for(const yaw of[-16,0,16])for(const pitch of[-9,0,9])for(const roll of[-6,0,6]){
  const s=size/768,f=[380*s,535*s,120*s,-2*s],length=Math.hypot(f[2],f[3]),rot=rotation(yaw,pitch,roll);
  const centre=[405*s,532*s],project=()=>centre;
  // Deliberately offset/sheared old mouth chart: the new crown locations must
  // not inherit its recessed-corner origin or width distortion.
  const chart={x:[.008/s,.001/s,-3.2],y:[-.0003/s,.011/s,-5.8]};
  const arch=rigidUpperArch(f,project,rot,chart),clearance=rot([0,0,.018*length]);
  for(let j=0;j<9;j++){
   const u=-.65+j*1.3/8,v=rot([f[2]*u,f[3]*u,.22*(u/.5)**2*length]);
   const pixel=centre.map((c,i)=>c+clearance[i]+v[i]),old=[dot(chart.x,pixel),dot(chart.y,pixel)];
   near(sample(arch,old),u);
   if(j)assert.ok(arch.knots[j*3]>arch.knots[(j-1)*3]);
  }
 }
});
test('Frontal upper sampling is unchanged and the lateral curve has continuous yaw',()=>{
 const f=[380,535,120,0],chart={x:[1/120,0,-380/120],y:[0,1/120,-535/120]};
 const neutral=rigidUpperArch(f,()=>f.slice(0,2),rotation(0,0),chart);
 for(const x of[-.6,-.3,0,.3,.6])near(sample(neutral,[x,.1]),x);
 const values=[-.0001,0,.0001].map(yaw=>rigidUpperArch(f,()=>f.slice(0,2),rotation(yaw,yaw),chart));
 for(const x of[-.6,-.3,0,.3,.6])assert.ok(Math.abs(sample(values[0],[x,.1])-sample(values[2],[x,.1]))<.00001);
});
test('Invalid or folded dental projection fails instead of passing NaN to the GPU',()=>{
 const chart={x:[.01,0,0],y:[0,.01,0]};
 assert.throws(()=>rigidUpperArch([0,0,0,0],()=>[0,0],rotation(0,0),chart),/Degenerate/);
 assert.throws(()=>rigidUpperArch([0,0,100,0],()=>[0,0],rotation(0,0),{x:[0,0,0],y:[0,0,0]}),/Invalid/);
 assert.throws(()=>rigidUpperArch([0,0,100,0],()=>[NaN,0],rotation(0,0),chart),/Nonfinite/);
 assert.throws(()=>rigidUpperArch([0,0,100,0],()=>[0,0],rotation(75,0),chart),/Folded/);
});
function material(){
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,anchors:[{nodes:[{width:0,opening:0},{width:0,opening:1}],oralPartition:{splitY:.11}}]};
 const banks=[new Uint8Array(256*256*4),new Uint8Array(256*256*4)];
 for(let x=75;x<=185;x++)for(let y=164;y<=190;y++)banks[1].set([185+x%12,175+x%12,155+x%12,255],(y*256+x)*4);
 banks[1].set([130,60,55,255],(50*256+100)*4);
 banks[1].set([80,25,22,255],(210*256+100)*4);
 return {bank,banks};
}
test('Posterior completion stays outside observed central crowns and does not modify lips, lower teeth or input',()=>{
 const {bank,banks}=material(),before=banks.map(b=>b.slice()),r=completeUpperLaterals(bank,banks,{observedBanks:banks});
 assert.ok(r.changedPixels>0);assert.deepEqual(banks,before);assert.equal(r.banks[0],banks[0]);
 let left=0,right=0;
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){
  const k=(y*256+x)*4,a=banks[1].slice(k,k+4),b=r.banks[1].slice(k,k+4);
  if(!a.every((v,i)=>v===b[i])){
   assert.ok(y>=128&&y<=198);assert.ok(x<75||x>185);assert.ok(x>=40&&x<=220);
   if(x<75)left++;else right++;
  }
  assert.ok(Math.max(...b.slice(0,3))<=b[3],'Premultiplied alpha');
 }
 assert.ok(left>100&&right>100);
});
test('Red tissue, dark cavities and small highlights cannot seed posterior teeth',()=>{
 for(const color of[[170,65,62,255],[15,10,8,255]]){
  const {bank,banks}=material();banks[1].fill(0);
  for(let x=70;x<=190;x++)for(let y=164;y<=190;y++)banks[1].set(color,(y*256+x)*4);
  for(let y=164;y<=190;y++)banks[1].set([190,180,160,255],(y*256+110)*4);
  const r=completeUpperLaterals(bank,banks,{observedBanks:banks});assert.equal(r.changedPixels,0);assert.equal(r.banks,banks);
 }
 const {bank,banks}=material();assert.equal(completeUpperLaterals({...bank,version:1},banks).banks,banks);
 assert.throws(()=>completeUpperLaterals(bank,[]),/Invalid/);
});

test('An additional posterior crown joins the previous outer contact while preserving inner crowns and widths',()=>{
 const {bank,banks}=material(),old=completeUpperLaterals(bank,banks,{observedBanks:banks}),next=completeUpperLaterals(bank,banks,{extraPosteriorTooth:true,observedBanks:banks});
 assert.equal(next.posteriorWidths.length,3);assert.deepEqual(next.posteriorWidths.slice(0,2),old.posteriorWidths);
 const extent=old.posteriorWidths.reduce((a,b)=>a+b),[left,right]=old.span;let extraLeft=0,extraRight=0;
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){
  const k=(y*256+x)*4,a=old.banks[1].slice(k,k+4),b=next.banks[1].slice(k,k+4);
  if(!a.every((v,i)=>v===b[i])){assert.ok(x<=left-extent||x>=right+extent);assert.ok(y>=128&&y<=198);if(x<left)extraLeft++;else extraRight++;}
  assert.ok(Math.max(...b.slice(0,3))<=b[3]);
 }
 assert.ok(extraLeft>20&&extraRight>20);
});

test('Isolated posterior strips cannot move the donor window into the cavity',()=>{
 const {bank,banks}=material();
 for(const start of[60,196])for(let x=start;x<start+4;x++)for(let y=158;y<183;y++)banks[1].set([185,175,155,255],(y*256+x)*4);
 const r=completeUpperLaterals(bank,banks,{extraPosteriorTooth:true,observedBanks:banks});
 assert.deepEqual(r.span,[75,185]);
 for(const x of[69,71,189,191]){
  const k=(172*256+x)*4;assert.ok(r.banks[1][k+1]>140,'Posterior crown retains observed enamel');
 }
});

test('A real lateral crown separated by a four-pixel shadow remains observed enamel',()=>{
 const {bank,banks}=material();
 // This is the failure topology measured on Aster: ten supported columns,
 // four dark columns, then the main row. A codec must not erase the crown.
 for(let x=61;x<=70;x++)for(let y=164;y<=188;y++)banks[1].set([181,170,152,255],(y*256+x)*4);
 const result=completeUpperLaterals(bank,banks,{extraPosteriorTooth:true,observedBanks:banks});
 assert.deepEqual(result.span,[61,185]);
 for(let x=61;x<=70;x++)for(let y=128;y<256;y++){
  const k=(y*256+x)*4;assert.deepEqual(result.banks[1].slice(k,k+4),banks[1].slice(k,k+4),'Observed lateral crown is never overwritten');
 }
});

test('A donor uses one observed crown, not the dark gap repeated inside it',()=>{
 const {bank,banks}=material(),observed=banks.map(b=>b.slice());
 // The continued row can be broad while the original side crown ends at84.
 for(let x=85;x<=88;x++)for(let y=128;y<256;y++)observed[1].fill(0,(y*256+x)*4,(y*256+x)*4+4);
 const before=banks.map(b=>b.slice()),r=completeUpperLaterals(bank,banks,{extraPosteriorTooth:true,observedBanks:observed});
 assert.deepEqual(r.donors[0],{side:-1,start:75,extent:9,columns:10});
 assert.deepEqual(banks,before);assert.deepEqual(r.posteriorWidths,[17,12,9]);
 for(let y=0;y<256;y++)assert.deepEqual(r.banks[1].subarray((y*256+75)*4,(y*256+186)*4),before[1].subarray((y*256+75)*4,(y*256+186)*4));
});
test('Nine observed donor columns fail with traceable source evidence, never silently fill a stripe',()=>{
 const {bank,banks}=material(),observed=banks.map(b=>b.slice());bank.anchors[0].nodes[1].sourceRgbSha256='a'.repeat(64);
 for(let x=84;x<=88;x++)for(let y=128;y<256;y++)observed[1].fill(0,(y*256+x)*4,(y*256+x)*4+4);
 const before=banks.map(b=>b.slice());
 assert.throws(()=>completeUpperLaterals(bank,banks,{extraPosteriorTooth:true,observedBanks:observed}),e=>{
  assert.equal(e.code,'UPPER_DENTAL_DONOR_SUPPORT');assert.deepEqual(e.details,{side:'left',sourceRgbSha256:'a'.repeat(64),minimumColumns:10,observedColumns:9,edgeColumn:75,measuredBeforeEnamelContinuation:true});return true;
 });assert.deepEqual(banks,before);
});
test('Posterior reconstruction requires the original photographed support',()=>{
 const {bank,banks}=material();assert.throws(()=>completeUpperLaterals(bank,banks),/Photographed donor support required/);
 const observed=banks.map(b=>new Uint8Array(b.length));assert.throws(()=>completeUpperLaterals(bank,banks,{observedBanks:observed}),e=>e.code==='UPPER_DENTAL_DONOR_SUPPORT'&&e.details.observedColumns===0);
});

test('One interpolation footprint outside the observed row cannot become the posterior donor',()=>{
 const {bank,banks}=material(),observed=banks.map(b=>b.slice());
 for(let y=164;y<=190;y++)banks[1].set([190,180,160,255],(y*256+74)*4);
 const result=completeUpperLaterals(bank,banks,{observedBanks:observed});
 assert.deepEqual(result.span,[75,185]);assert.equal(result.donors[0].start,75);assert.ok(result.donors.every(d=>d.columns>=10));
 assert.deepEqual(result.boundarySelection,[{side:-1,from:74,to:75,maximumColumns:1}]);
 // A missing region wider than the sampling footprint still fails.
 for(let y=164;y<=190;y++)banks[1].set([190,180,160,255],(y*256+73)*4);
 assert.throws(()=>completeUpperLaterals(bank,banks,{observedBanks:observed}),e=>e.code==='UPPER_DENTAL_DONOR_SUPPORT');
});
