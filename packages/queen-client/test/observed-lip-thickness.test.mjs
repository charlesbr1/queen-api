import test from 'node:test';import assert from 'node:assert/strict';
import {monotoneLipInverse,observedLipThicknessAt,validateObservedLipThickness} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
test('measured lip inverse preserves boundaries and stays monotone across strong photographic thickness changes',()=>{
 for(const old of [.02,.04,.1,.2])for(const current of [.02,.04,.1,.2]){
  let previous=-1;
  for(let i=0;i<=1000;i++){const y=current*i/1000,v=monotoneLipInverse(y,0,current,0,old);assert.ok(Number.isFinite(v)&&v>=previous&&v>=0&&v<=old);previous=v;}
  assert.equal(monotoneLipInverse(0,0,current,0,old),0);assert.equal(monotoneLipInverse(current,0,current,0,old),old);
  const h=1e-9;assert.ok(Math.abs(monotoneLipInverse(h,0,current,0,old)/h-1)<1e-4);
  assert.ok(Math.abs((old-monotoneLipInverse(current-h,0,current,0,old))/h-1)<1e-4);
 }
});
const data={kind:'observed-lip-thickness-v1',referenceRgbSha256:'a'.repeat(64),sourceBindings:[],upperIOD:[[.04,.05,.06],[.05,.06,.07],[.06,.07,.08]],lowerIOD:[[.05,.06,.07],[.06,.07,.08],[.07,.08,.09]]};
test('thickness interpolation reaches subject measurements with finite transitions',()=>{
 for(const [i,width]of [-1,0,1].entries())for(const [j,opening]of [0,.5,1].entries())assert.deepEqual(observedLipThicknessAt(data,opening,width),[data.upperIOD[i][j],data.lowerIOD[i][j]]);
 for(let o=0;o<=100;o++)for(let w=-100;w<=100;w++)assert.ok(observedLipThicknessAt(data,o/100,w/100).every(v=>Number.isFinite(v)&&v>=.04&&v<=.09));
 assert.deepEqual(observedLipThicknessAt(undefined,1,0),[0,0]);
});
test('a thickness profile must bind the already authenticated aperture photographs',()=>{
 const bank={referenceRgbSha256:data.referenceRgbSha256,observedOralCalibration:{sourceBindings:[]}};
 assert.doesNotThrow(()=>validateObservedLipThickness(data,bank));assert.doesNotThrow(()=>validateObservedLipThickness(undefined,{}));
 for(const mutate of [d=>d.referenceRgbSha256='b'.repeat(64),d=>d.sourceBindings=[{}],d=>d.upperIOD[0][0]=0,d=>d.lowerIOD[0][0]=.401,d=>d.manualOffset=.01]){const d=structuredClone(data);mutate(d);assert.throws(()=>validateObservedLipThickness(d,bank));}
});

import {observedLipProfileKnots,OBSERVED_LIP_PROFILE_KIND,OBSERVED_LIP_PROFILE_X} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
const profile={...data,kind:OBSERVED_LIP_PROFILE_KIND,x:[...OBSERVED_LIP_PROFILE_X],upperIOD:data.upperIOD.map(row=>row.map(t=>OBSERVED_LIP_PROFILE_X.map(x=>t+(.025*Math.exp(-(((x+.15)/.07)**2))+.04*Math.exp(-(((x-.15)/.07)**2)))))),lowerIOD:data.lowerIOD.map(row=>row.map(t=>OBSERVED_LIP_PROFILE_X.map(x=>t+.025*x)))};
test('spatial transfer retains two different photographed lobes and both lips at all measured poses',()=>{
 for(const [wi,w] of [-1,0,1].entries())for(const [oi,o] of [0,.5,1].entries())for(const [xi,x] of profile.x.entries()){
  const actual=observedLipThicknessAt(profile,o,w,x);assert.deepEqual(actual,[profile.upperIOD[wi][oi][xi],profile.lowerIOD[wi][oi][xi]]);
 }
 const center=observedLipThicknessAt(profile,1,0,0)[0],left=observedLipThicknessAt(profile,1,0,-.1)[0],right=observedLipThicknessAt(profile,1,0,.1)[0];
 assert.ok(left>center&&right>left);assert.ok(observedLipThicknessAt(profile,1,0,-.3)[1]<observedLipThicknessAt(profile,1,0,.3)[1]);
 // The old centre-only contract is independent of x, preserving old archives.
 assert.deepEqual(observedLipThicknessAt(data,.6,.2,-.3),observedLipThicknessAt(data,.6,.2,.3));
});
test('GPU profile knots match continuous bounded CPU sampling, including intermediate width/opening',()=>{
 for(const o of [0,.23,.5,.73,1])for(const w of [-1,-.3,0,.4,1]){
  const scale=1.3,knots=observedLipProfileKnots(profile,o,w,scale);
  for(let i=0;i<=160;i++){
   const x=-.4+i*.005,k=Math.min(7,Math.max(0,Math.floor((x+.4)*10))),t=Math.max(0,Math.min(1,(x-(-.4+k*.1))*10)),expected=observedLipThicknessAt(profile,o,w,x);
   for(let b=0;b<2;b++){const a=knots[4*k+b],z=knots[4*(k+1)+b],v=(2*t**3-3*t*t+1)*a+(t**3-2*t*t+t)*.1*knots[4*k+b+2]+(-2*t**3+3*t*t)*z+(t**3-t*t)*.1*knots[4*(k+1)+b+2];assert.ok(Math.abs(Math.max(Math.min(a,z),Math.min(Math.max(a,z),v))-expected[b]*scale)<2e-8);}
  }
 }
 const x=.1,h=1e-5,v=observedLipThicknessAt(profile,.73,.4,x)[0];const l=(v-observedLipThicknessAt(profile,.73,.4,x-h)[0])/h,r=(observedLipThicknessAt(profile,.73,.4,x+h)[0]-v)/h;assert.ok(Math.abs(l-r)<.001);
});
test('spatial profile storage rejects unbound, incomplete, nonfinite and unobservable samples',()=>{
 const bank={referenceRgbSha256:data.referenceRgbSha256,observedOralCalibration:{sourceBindings:[]}};assert.doesNotThrow(()=>validateObservedLipThickness(profile,bank));
 for(const mutate of [d=>d.x[0]=-.5,d=>d.upperIOD[0][0].pop(),d=>d.upperIOD[0][0][2]=0,d=>d.lowerIOD[0][0][2]=NaN,d=>d.lowerIOD[0][0][2]=.401,d=>d.sourceBindings=[{}]]){const p=structuredClone(profile);mutate(p);assert.throws(()=>validateObservedLipThickness(p,bank));}
});

test('spatial profile joins its clamped commissure extension with zero slope at both endpoints',()=>{
 const h=1e-7;
 for(const edge of [-.4,.4])for(const branch of [0,1]){
  const inside=edge-Math.sign(edge)*h,at=observedLipThicknessAt(profile,.73,.3,edge)[branch],near=observedLipThicknessAt(profile,.73,.3,inside)[branch],outside=observedLipThicknessAt(profile,.73,.3,edge+Math.sign(edge)*h)[branch];
  assert.equal(at,outside);assert.ok(Math.abs((near-at)/h)<1e-5);
 }
});

import {observedLipInfluence} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
test('spatial lobes reach their measured amplitude before tissue safety clamps, without a second central taper',()=>{
 const before=.025,desired=.09;
 for(const x of profile.x){const actual=before+(desired-before)*observedLipInfluence(x,true);assert.equal(actual,desired);}
 // The regression attenuated the lateral measurement to 40.96% at x=.3.
 assert.equal(observedLipInfluence(.3),.4096);
 assert.equal(observedLipInfluence(0),1);assert.equal(observedLipInfluence(.5),0);assert.ok(Math.abs(observedLipInfluence(-.4)-.1296)<1e-15);
});
test('spatial transfer fades C1 only outside observed support and remains attached to both corners',()=>{
 const h=1e-7;
 for(const x of [-.5,-.4,.4,.5]){
  const at=observedLipInfluence(x,true),left=observedLipInfluence(x-h,true),right=observedLipInfluence(x+h,true);
  assert.ok(Math.abs((at-left)/h)<4e-5);assert.ok(Math.abs((right-at)/h)<4e-5);
 }
 for(let i=0;i<=100;i++){const x=.4+i*.001,v=observedLipInfluence(x,true);assert.ok(v>=0&&v<=1);assert.equal(v,observedLipInfluence(-x,true));if(i)assert.ok(v<=observedLipInfluence(x-.001,true)+1e-14);}
 assert.equal(observedLipInfluence(.5,true),0);assert.equal(observedLipInfluence(-.8,true),0);
});

import {observedLipPhotoY} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
import {lipTissuePhotoY} from '../src/head/stable-appearance/lip-tissue.mjs';
test('measured contour and V1 tissue response compose without cancelling volume, moving teeth or folding skin',()=>{
 const live=[-.1,.23],outer=[-.14,.48],nose=-.5;
 for(const measured of [[-.06,.01],[-.02,-.04],[0,0]])for(const gain of [0,.2,.6,1]){
  const calibrated=outer.map((v,i)=>v+measured[i]),volume=[-.12*(live[0]-calibrated[0])*gain,-.16*(calibrated[1]-live[1]-.02)*gain],final=calibrated.map((v,i)=>v+volume[i]);
  const inverse=y=>observedLipPhotoY(lipTissuePhotoY(y,live,calibrated,volume,nose),live,outer,measured,nose);
  for(let i=0;i<2;i++)assert.ok(Math.abs(inverse(final[i])-outer[i])<1e-14);
  if(gain>0){assert.ok(live[0]-final[0]>live[0]-calibrated[0]);assert.ok(final[1]-live[1]<calibrated[1]-live[1]);}
  for(let y=live[0];y<=live[1];y+=.001)assert.equal(inverse(y),y);
  let last=inverse(nose);
  for(let y=nose+.0001;y<=.8;y+=.0001){const next=inverse(y);assert.ok(Number.isFinite(next)&&next>last);assert.ok(next-last<.002);last=next;}
 }
});

import {OBSERVED_LIP_CONTOUR_KIND,OBSERVED_LIP_CONTOUR_X} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
test('dense profile resolves a narrow off-centre Cupid notch without recentering or filling it',()=>{
 const shape=x=>.08-.025*Math.max(0,1-Math.abs(x+.025)/.025);
 const dense={...profile,kind:OBSERVED_LIP_CONTOUR_KIND,x:[...OBSERVED_LIP_CONTOUR_X],upperIOD:data.upperIOD.map(row=>row.map(()=>OBSERVED_LIP_CONTOUR_X.map(shape))),lowerIOD:data.lowerIOD.map(row=>row.map(t=>OBSERVED_LIP_CONTOUR_X.map(x=>t+.025*x)))};
 const bank={referenceRgbSha256:data.referenceRgbSha256,observedOralCalibration:{sourceBindings:[]}};
 assert.doesNotThrow(()=>validateObservedLipThickness(dense,bank));
 assert.equal(observedLipThicknessAt(dense,.73,.2,-.025)[0],.055);
 assert.ok(observedLipThicknessAt(dense,.73,.2,0)[0]>.075);
 const coarse={...dense,kind:OBSERVED_LIP_PROFILE_KIND,x:profile.x,upperIOD:data.upperIOD.map(row=>row.map(()=>profile.x.map(shape))),lowerIOD:profile.lowerIOD};
 assert.ok(observedLipThicknessAt(coarse,.73,.2,-.025)[0]-observedLipThicknessAt(dense,.73,.2,-.025)[0]>.02);
 const knots=observedLipProfileKnots(dense,.73,.2,1.3);
 for(let i=0;i<32;i++)for(const t of [0,.25,.5,.75,1]){
  const h=.025,x=dense.x[i]+h*t,expected=observedLipThicknessAt(dense,.73,.2,x);
  for(let b=0;b<2;b++){const a=knots[4*i+b],z=knots[4*(i+1)+b],v=(2*t**3-3*t*t+1)*a+(t**3-2*t*t+t)*h*knots[4*i+b+2]+(-2*t**3+3*t*t)*z+(t**3-t*t)*h*knots[4*(i+1)+b+2];assert.ok(Math.abs(Math.max(Math.min(a,z),Math.min(Math.max(a,z),v))-expected[b]*1.3)<2e-8);}
 }
 const reused=new Float32Array(132).fill(123);observedLipProfileKnots(profile,1,0,1,reused);assert.ok(reused.slice(36).every(v=>v===0));
 for(const mutate of [d=>d.x[15]=0,d=>d.upperIOD[0][0].pop(),d=>d.lowerIOD[0][0][16]=.401]){const d=structuredClone(dense);mutate(d);assert.throws(()=>validateObservedLipThickness(d,bank));}
});

import {OBSERVED_LIP_SHAPE_KIND,observedUpperInnerKnots,observedUpperShapeThickness} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
const shapeProfile={...profile,kind:OBSERVED_LIP_SHAPE_KIND,x:[...OBSERVED_LIP_CONTOUR_X],
 upperIOD:data.upperIOD.map(row=>row.map(t=>OBSERVED_LIP_CONTOUR_X.map(x=>t+.01*Math.cos(20*x)))),
 lowerIOD:data.lowerIOD.map(row=>row.map(t=>OBSERVED_LIP_CONTOUR_X.map(()=>t))),
 upperInnerOffsetIOD:[-1,0,1].map(w=>[0,.5,1].map(o=>OBSERVED_LIP_CONTOUR_X.map(x=>(.4+o*.2)*x*x+w*.02*x)))};
test('outer contour transfer preserves photo shape where supported and cannot erase measured vermilion under a flatter aperture',()=>{
 for(const liveCentre of [-.2,-.1,0])for(const amplitude of [-.1,.1,.4])for(const x of OBSERVED_LIP_CONTOUR_X){
  const photoCentre=-.08,photoInner=photoCentre+.2*x*x,photoOuter=-.16+.02*Math.cos(20*x),thickness=photoInner-photoOuter,live=liveCentre+amplitude*x*x+.015*x;
  const target=observedUpperShapeThickness(thickness,live,liveCentre,photoInner-photoCentre);
  const shapeTarget=thickness+(live-liveCentre)-(photoInner-photoCentre);
  assert.ok(target>=thickness);
  if(shapeTarget>=thickness)assert.ok(Math.abs((live-target)-(photoOuter+liveCentre-photoCentre))<1e-14);
  else assert.equal(target,thickness);
  if(x===0)assert.ok(Math.abs(target-thickness)<1e-14);
  assert.ok(Math.abs(observedUpperShapeThickness(thickness,photoInner,photoCentre,photoInner-photoCentre)-thickness)<1e-14);
 }
 assert.throws(()=>observedUpperShapeThickness(.1,NaN,0,0));
});
test('inner shape knots reproduce every measured pose and stay C1 across width and opening transitions',()=>{
 const sample=(o,w,i)=>observedUpperInnerKnots(shapeProfile,o,w,1)[2*i];
 for(const [wi,w]of [-1,0,1].entries())for(const [oi,o]of [0,.5,1].entries())for(let i=0;i<33;i++)assert.ok(Math.abs(sample(o,w,i)-shapeProfile.upperInnerOffsetIOD[wi][oi][i])<1e-8);
 for(const o of [0,.23,.5,.73,1])for(const w of [-1,-.3,0,.4,1]){
  const knots=observedUpperInnerKnots(shapeProfile,o,w,1.3);assert.equal(knots[32],0);assert.equal(knots[1],0);assert.equal(knots[65],0);
  for(let i=0;i<32;i++)for(const t of [0,.25,.5,.75,1]){
   const a=knots[2*i],b=knots[2*i+2],h=.025,v=(2*t**3-3*t*t+1)*a+(t**3-2*t*t+t)*h*knots[2*i+1]+(-2*t**3+3*t*t)*b+(t**3-t*t)*h*knots[2*i+3];
   assert.ok(v>=Math.min(a,b)-1e-8&&v<=Math.max(a,b)+1e-8);
  }
 }
 const h=.001;for(const i of [3,11,23,30]){
  assert.ok(Math.abs((sample(.5,0,i)-sample(.5-h,0,i))/h-(sample(.5+h,0,i)-sample(.5,0,i))/h)<.001);
  assert.ok(Math.abs((sample(.73,0,i)-sample(.73,-h,i))/h-(sample(.73,h,i)-sample(.73,0,i))/h)<.001);
 }
});
test('v4 rejects absent, unbound or uncentred inner contours and leaves old profile contracts unchanged',()=>{
 const bank={referenceRgbSha256:data.referenceRgbSha256,observedOralCalibration:{sourceBindings:[]}};assert.doesNotThrow(()=>validateObservedLipThickness(shapeProfile,bank));
 for(const mutate of [d=>delete d.upperInnerOffsetIOD,d=>d.upperInnerOffsetIOD[0].pop(),d=>d.upperInnerOffsetIOD[0][0].pop(),d=>d.upperInnerOffsetIOD[0][0][16]=.001,d=>d.upperInnerOffsetIOD[0][0][3]=NaN,d=>d.upperInnerOffsetIOD[0][0][3]=.401,d=>d.sourceBindings=[{}]]){const d=structuredClone(shapeProfile);mutate(d);assert.throws(()=>validateObservedLipThickness(d,bank));}
 for(const old of [data,profile]){assert.doesNotThrow(()=>validateObservedLipThickness(old,bank));assert.throws(()=>observedUpperInnerKnots(old,.5,0,1));}
 const v3={...shapeProfile,kind:OBSERVED_LIP_CONTOUR_KIND};delete v3.upperInnerOffsetIOD;assert.doesNotThrow(()=>validateObservedLipThickness(v3,bank));
 for(const o of [0,.5,.73,1])for(const w of [-1,0,.4,1])for(const x of OBSERVED_LIP_CONTOUR_X)assert.deepEqual(observedLipThicknessAt(shapeProfile,o,w,x),observedLipThicknessAt(v3,o,w,x));
});

test('a narrow lateral band survives incompatible cavity curvature without a subject-specific minimum',()=>{
 for(const scale of [.5,1,2]){
  const measured=.04*scale,live=-.1*scale,centre=-.12*scale,photoOffset=.06*scale;
  const legacyTarget=measured+(live-centre)-photoOffset;
  assert.ok(Math.abs(legacyTarget)<1e-15);
  assert.equal(observedUpperShapeThickness(measured,live,centre,photoOffset),measured);
 }
});

import {OBSERVED_LIP_REGISTERED_SHAPE_KIND,isObservedLipShape} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
test('registered upper shape carries authenticated v5 measurements through interpolation while v4 remains readable',()=>{
 const registered={...shapeProfile,kind:OBSERVED_LIP_REGISTERED_SHAPE_KIND},bank={referenceRgbSha256:data.referenceRgbSha256,observedOralCalibration:{sourceBindings:[]}};
 assert.doesNotThrow(()=>validateObservedLipThickness(registered,bank));assert.equal(isObservedLipShape(registered),true);assert.equal(isObservedLipShape(shapeProfile),true);
 for(const [o,w]of [[0,0],[.5,-1],[.73,.2],[1,1]]){
  assert.deepEqual(observedLipProfileKnots(registered,o,w,1.2),observedLipProfileKnots(shapeProfile,o,w,1.2));
  assert.deepEqual(observedUpperInnerKnots(registered,o,w,1.2),observedUpperInnerKnots(shapeProfile,o,w,1.2));
 }
 const invalid=structuredClone(registered);invalid.upperInnerOffsetIOD[0][0][16]=.1;assert.throws(()=>validateObservedLipThickness(invalid,bank));
});
