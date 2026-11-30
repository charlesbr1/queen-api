import test from 'node:test';
import assert from 'node:assert/strict';
import {observedHeadPosePlan} from '../lib/portrait-build/observed-head-pose-plan.mjs';

const quadrant=(yawSign,pitchSign,yawFull,pitchFull)=>({support:{kind:'quadrant-c1-saturated-product-v1',yawSign,pitchSign,yawFull,pitchFull}});
test('keeps every original pose in the original order, without duplicates',()=>{
 const expected=[];
 for(let y=-4;y<=4;y++)for(let p=-4;p<=4;p++)for(const opening of [-.16,.5,1])for(const width of [-1,0,1])for(const roll of [-1,0,1])
  expected.push({yaw:y/4,pitch:p/4,opening,width,roll,brow:roll*.6});
 const plan=observedHeadPosePlan();
 assert.equal(plan.poses.length,2187);
 assert.equal(plan.additionalPoses,0);
 assert.deepEqual(plan.poses.map(({reasons,...pose})=>pose),expected);
 assert.equal(new Set(plan.poses.map(({reasons,...pose})=>JSON.stringify(pose))).size,2187);
});
test('includes the acquired non-grid055 support in all articulation and roll states',()=>{
 const plan=observedHeadPosePlan({nodes:[quadrant(1,1,.97,.6)]});
 const anchor=plan.poses.filter(p=>p.yaw===.97&&p.pitch===.6);
 assert.equal(anchor.length,27);
 for(const roll of [-1,0,1])assert.ok(anchor.some(p=>p.opening===.5&&p.width===1&&p.roll===roll));
 assert.ok(plan.poses.some(p=>p.yaw===.485&&p.pitch===.3));
 assert.deepEqual(plan.poses.slice(0,2187).map(({reasons,...pose})=>pose),observedHeadPosePlan().poses.map(({reasons,...pose})=>pose));
 assert.equal(plan.requiredRetainedBaselineArea,.5);
 assert.equal(plan.continuousDomainCertified,false);
});
test('covers axial anchor and both bridge halves without duplicating the regular grid',()=>{
 const plan=observedHeadPosePlan({nodes:[quadrant(-1,-1,.75,.6),quadrant(-1,1,1,.9),
  {support:{kind:'yaw-axis-c1-bridge-v1',yawSign:-1,yawFull:.71875,pitchNegativeFull:.6,pitchPositiveFull:.9}}]});
 for(const yaw of [-.71875,-.359375])for(const pitch of [-.6,-.3,0,.45,.9])
  assert.equal(plan.poses.filter(p=>p.yaw===yaw&&p.pitch===pitch).length,27);
 assert.equal(new Set(plan.poses.map(({reasons,...pose})=>JSON.stringify(pose))).size,plan.poses.length);
 assert.throws(()=>observedHeadPosePlan({nodes:[{support:{kind:'yaw-axis-c1-bridge-v1',yawSign:-1,yawFull:.7,pitchNegativeFull:.6,pitchPositiveFull:.9}}]}),/two quadrant bounds/);
});
test('probes the actual fold neighbourhood without subject-specific control values',()=>{
 const plan=observedHeadPosePlan({nodes:[quadrant(1,1,.97,.6)]});
 for(const yaw of [.94,.955,.965,.97,.975,.985,1])for(const pitch of [.28,.29,.3,.31,.32,.57,.585,.595,.6,.605,.615,.63])
  assert.equal(plan.poses.filter(p=>p.yaw===yaw&&p.pitch===pitch).length,27);
 const mirrored=observedHeadPosePlan({nodes:[quadrant(-1,-1,.97,.6)]});
 const positive=new Set(plan.poses.map(p=>JSON.stringify([p.yaw,p.pitch,p.opening,p.width,p.roll])));
 for(const p of mirrored.poses)assert.ok(positive.has(JSON.stringify([-p.yaw,-p.pitch,p.opening,p.width,p.roll])));
});
test('omits out-of-domain probes and preserves the exact nearby engine boundary',()=>{
 const plan=observedHeadPosePlan({nodes:[quadrant(-1,1,.99,.99)]});
 assert.ok(plan.poses.every(p=>Math.abs(p.yaw)<=1&&Math.abs(p.pitch)<=1));
 assert.equal(plan.poses.filter(p=>p.yaw===-1&&p.pitch===.995).length,27);
 assert.equal(plan.poses.filter(p=>p.yaw===-.99&&p.pitch===1).length,27);
 assert.equal(new Set(plan.poses.map(({reasons,...pose})=>JSON.stringify(pose))).size,plan.poses.length);
});
test('retains unrounded acquired controls when neighbourhood keys coincide',()=>{
 const yaw=.970123456789123,pitch=.612345678912345;
 const plan=observedHeadPosePlan({nodes:[quadrant(1,1,yaw,pitch)]});
 assert.equal(plan.poses.filter(p=>p.yaw===yaw&&p.pitch===pitch).length,27);
 assert.equal(plan.poses.filter(p=>p.yaw===yaw/2&&p.pitch===pitch/2).length,27);
 const nearGrid=observedHeadPosePlan({nodes:[quadrant(1,1,.25000000000001,.50000000000001)]});
 assert.equal(nearGrid.poses.filter(p=>p.yaw===.25000000000001&&p.pitch===.50000000000001).length,27);
});

test('measured and residual sites retain every legacy probe and add true site halves and neighbourhoods',()=>{
 const q=[quadrant(1,-1,.65,.7),quadrant(1,1,.97,.6)];
 const site={kind:'yaw-axis-c1-bridge-v1',yawSign:1,yawFull:1,pitchNegativeFull:.7,pitchPositiveFull:.6};
 const old=observedHeadPosePlan({nodes:[...q,{support:site}]}),key=p=>JSON.stringify([p.yaw,p.pitch,p.opening,p.width,p.roll]);
 for(const kind of['yaw-bridge-c1-site-v1','yaw-residual-c1-site-v1','yaw-local-c1-site-v1']){
  const plan=observedHeadPosePlan({nodes:[...q,{support:{...site,kind,pitchCenter:-.25}}]}),keys=new Set(plan.poses.map(key));
  for(const p of old.poses)assert.ok(keys.has(key(p)));
  for(const pitch of[-.475,-.25,.175])for(const yaw of[.5,1])assert.equal(plan.poses.filter(p=>p.yaw===yaw&&p.pitch===pitch).length,27);
  for(const pitch of[-.28,-.265,-.255,-.25,-.245,-.235,-.22])assert.equal(plan.poses.filter(p=>p.yaw===1&&p.pitch===pitch).length,27);
  assert.equal(plan.requiredRetainedBaselineArea,.5);
 }
});
