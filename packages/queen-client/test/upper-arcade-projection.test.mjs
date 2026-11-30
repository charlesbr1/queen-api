import test from'node:test';import assert from'node:assert/strict';
import{fitUpperArcadeProfile,blendUpperArcadeProjections,projectUpperArcadePoint,unprojectUpperArcadePoint}from'../src/head/stable-appearance/upper-arcade-projection.mjs';
const near=(a,b,e=1e-12)=>assert.ok(Math.abs(a-b)<=e,`${a} differs from ${b}`);
const profile=(slope,curvature,width=null)=>({datum:[.03,.02],domain:[-.5,.5],slope,curvature,width});
test('a measured line fits globally without moving its datum',()=>{
 const p=fitUpperArcadeProfile([[-.5,-.1],[.5,.3]],[.1,.2]);near(p.slope,.4);near(p.curvature,0);near(p.fit.offset,-.06);assert.equal(p.fit.samples,257);
 const [f]=blendUpperArcadeProjections([{weight:1,profile:p,shift:[.2,-.3]}]);assert.deepEqual(projectUpperArcadePoint(f,p.datum),f.targetDatum);assert.equal(f.deltaSlope,0);assert.equal(f.deltaCurvature,0);
});
test('whole-arcade inverse and contacts share the same positive global field',()=>{
 const cs=[{weight:.4,profile:profile(-.02,-.2,.34),shift:[.1,.2]},{weight:.6,profile:profile(.02,-.42,.32),shift:[.1,.2]}],fields=blendUpperArcadeProjections(cs);
 for(const f of fields){
  assert.ok(f.scaleX>0);assert.deepEqual(projectUpperArcadePoint(f,f.sourceDatum),f.targetDatum);
  let prior=-Infinity;
  for(let i=0;i<=100;i++){const p=[-.7+1.4*i/100,.01+i/300],q=projectUpperArcadePoint(f,p),r=unprojectUpperArcadePoint(f,q);near(r[0],p[0]);near(r[1],p[1]);assert.ok(q[0]>prior);prior=q[0];}
  const h=1e-5,p=[-.31,.12],a=projectUpperArcadePoint(f,p),b=projectUpperArcadePoint(f,[p[0]+h,p[1]]),c=projectUpperArcadePoint(f,[p[0],p[1]+h]);near(((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/(h*h),f.scaleX,1e-10);
 }
});
test('a different source domain ending never changes the field or its derivative',()=>{
 const cs=[{weight:.3,profile:profile(.1,.2),shift:[0,0]},{weight:.7,profile:{...profile(-.2,.1),domain:[-.1,.1]},shift:[0,0]}];
 const f=blendUpperArcadeProjections(cs)[0],h=1e-7,left=projectUpperArcadePoint(f,[.1-h,.2]),right=projectUpperArcadePoint(f,[.1+h,.2]);near((right[0]-left[0])/(2*h),1,1e-9);near((right[1]-left[1])/(2*h),f.deltaSlope+2*(.1-f.sourceDatum[0])*f.deltaCurvature,1e-9);
});
test('partial calibration and non-convex or unnormalised weights are explicit errors',()=>{
 assert.throws(()=>blendUpperArcadeProjections([{weight:.4,profile:profile(0,0,.3),shift:[0,0]},{weight:.6,profile:profile(0,0),shift:[0,0]}]),/Partial/);
 assert.throws(()=>blendUpperArcadeProjections([{weight:.5,profile:profile(0,0),shift:[0,0]}]),/sum/);
 assert.throws(()=>blendUpperArcadeProjections([{weight:-1,profile:profile(0,0),shift:[0,0]}]),/Finite/);
 assert.throws(()=>fitUpperArcadeProfile([[0,0],[0,.1]],[0,0]),/Ordered/);
});
