import test from 'node:test';
import assert from 'node:assert/strict';
import {rigidUpperArch,upperDentalSourcePoint,upperDentalTargetPoint,translateUpperArchHeight} from '../src/head/stable-appearance/upper-dentition.mjs';
import {mouthBankHeadChart,screenPointFromMouthChart} from '../src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {canonicalUpperObservation,usesLegacyUpperProjection} from '../src/head/stable-appearance/photographic-oral-scene.mjs';
const frame=[350,500,120,0];
function archAt(yaw,recess){
 const rotate=([x,y,z])=>[Math.cos(yaw)*x+Math.sin(yaw)*z,y],project=([x,y])=>{const p=rotate([x-frame[0],y-frame[1],0]);return[p[0]+frame[0],p[1]+frame[1]];};
 return rigidUpperArch(frame,project,rotate,mouthBankHeadChart(frame,project),recess);
}
test('measured recession keeps frontal pixels and one rigid bilateral inverse',()=>{
 for(const p of [[-.45,.02],[0,.05],[.45,.02]]){
  assert.deepEqual(upperDentalTargetPoint(archAt(0,.045),p),upperDentalTargetPoint(archAt(0),p));
  for(const yaw of [-.4,.4]){
   const a=archAt(yaw,.045),q=upperDentalTargetPoint(a,p),r=upperDentalSourcePoint(a,q);
   r.forEach((v,i)=>assert(Math.abs(v-p[i])<1e-12));
   const delta=q[0]-upperDentalTargetPoint(archAt(yaw),p)[0];assert(delta*yaw>0);
  }
 }
 assert.throws(()=>archAt(.4,.5),/maxillary/);
});
test('existing rigid arch has one exact inverse for colour, incisal cut and F points',()=>{
 for(const yaw of [-.45,0,.45]){
  const arch=archAt(yaw);
  for(const p of [[-.55,-.04],[-.25,.02],[0,.05],[.25,.03],[.55,-.02]]){
   const q=upperDentalTargetPoint(arch,p),r=upperDentalSourcePoint(arch,q);
   r.forEach((x,i)=>assert(Math.abs(x-p[i])<1e-12));
  }
 }
 const frontal=archAt(0);for(const p of [[-.4,.02],[0,.05],[.4,.02]])upperDentalTargetPoint(frontal,p).forEach((x,i)=>assert(Math.abs(x-p[i])<3e-8));
});
test('rotation is symmetric and posterior depth does not become a manual translation',()=>{
 const left=archAt(-.45),right=archAt(.45);
 for(const p of [[0,0],[.25,.03],[.5,.02]]){
  const a=upperDentalTargetPoint(left,p),b=upperDentalTargetPoint(right,[-p[0],p[1]]);
  assert(Math.abs(a[0]+b[0])<1e-7);assert(Math.abs(a[1]-b[1])<1e-12);
 }
 assert.notEqual(upperDentalTargetPoint(right,[.5,0])[0]-.5,upperDentalTargetPoint(right,[0,0])[0]);
});
test('native attachment moves enamel and F/V probes together along the posed chart',()=>{
 const chart={x:[.01,.002,-4],y:[-.001,.009,-3.5]},dy=-.09;
 const arch=rigidUpperArch(frame,p=>p,([x,y,z])=>[.9*x+.3*z,y-.15*z],chart,.08);
 const shifted=translateUpperArchHeight(arch,chart,dy);
 assert.equal(translateUpperArchHeight(arch,chart,0),arch);
 assert.equal(shifted.knots,arch.knots);
 for(const probe of [[-.4,.01],[0,.07],[.35,.025]]){
  const old=upperDentalTargetPoint(arch,probe),target=upperDentalTargetPoint(shifted,probe);
  assert.ok(Math.abs(target[0]-old[0])<1e-12&&Math.abs(target[1]-old[1]-dy)<1e-12);
  upperDentalSourcePoint(shifted,target).forEach((v,i)=>assert.ok(Math.abs(v-probe[i])<1e-12));
 }
 const start=screenPointFromMouthChart(chart,[0,0]),end=screenPointFromMouthChart(chart,[0,dy]);
 shifted.origin.forEach((v,i)=>assert.ok(Math.abs(v-arch.origin[i]-end[i]+start[i])<1e-12));
});
test('canonical selection requires explicit ownership and a complete acquired whole arcade',()=>{
 const o={id:'front',wholeUpperArcade:{}},scene={observations:[o],views:[{pose:[0,0],support:{upper:'front'}}]};
 assert.equal(canonicalUpperObservation(scene),null);scene.anatomicalOwnership={};assert.equal(canonicalUpperObservation(scene),o);
 scene.upperArcadeProjection={};assert.equal(canonicalUpperObservation(scene),o);assert.equal(usesLegacyUpperProjection(scene),false);
 scene.views.push({pose:[1,0],support:{upper:null}});assert.equal(canonicalUpperObservation(scene),null);assert.equal(usesLegacyUpperProjection(scene),true);
});
