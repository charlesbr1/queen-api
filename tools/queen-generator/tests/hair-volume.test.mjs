import test from'node:test';import assert from'node:assert/strict';
import{validateHairVolume}from'../../../packages/queen-client/src/head/stable-appearance/schema.mjs';
import{hairLateralRelief,hairVolumePose,hairRimStrength}from'../../../packages/queen-client/src/head/stable-appearance/hair-volume.mjs';
const hash='a'.repeat(64),m={version:5,vertices:4,motionRig:{surfaceDepth:{}},sources:[{rgbSha256:hash}]};
const fixture=()=>({kind:'layered-hair-volume-v1',referenceRgbSha256:hash,evidenceSha256:'b'.repeat(64),fadeYawDegrees:1.6,depthOffsets:[0,.10,.18,0],views:[1,3].map(index=>({index,imageSha256:'c'.repeat(64)}))});
test('Rear hair binds exactly two materials and one bounded depth per head vertex',()=>{
 assert.equal(validateHairVolume(fixture(),m),2);
 for(const change of[{version:4},{motionRig:{}},{vertices:5},{sources:[{rgbSha256:'d'.repeat(64)}]}])assert.throws(()=>validateHairVolume(fixture(),{...m,...change}));
 for(const depthOffsets of[[],[0,0,0,0],[0,-.01,.2,0],[0,.36,.2,0],[0,NaN,.2,0],[0,Infinity,.2,0]])assert.throws(()=>validateHairVolume({...fixture(),depthOffsets},m),/depth field/);
 for(const fadeYawDegrees of[0,.1,8.01,NaN])assert.throws(()=>validateHairVolume({...fixture(),fadeYawDegrees},m),/fade/);
 assert.throws(()=>validateHairVolume({...fixture(),views:fixture().views.toReversed()},m),/material/);
 assert.throws(()=>validateHairVolume({...fixture(),url:'remote'},m),/Unknown/);
});
test('A measured right rear scale changes only the right turn projection',()=>{
 const volume={...fixture(),leftLateralScale:.12,rightLateralScale:.28};
 assert.equal(validateHairVolume(volume,m),2);
 assert.equal(hairLateralRelief(volume,-16),.12);
 assert.equal(hairLateralRelief(volume,0),1);
 assert.equal(hairLateralRelief(volume,16),.28);
 assert.equal(hairLateralRelief(fixture(),16),1);
 for(const rightLateralScale of [-.1,1.1,NaN,null])assert.throws(()=>validateHairVolume({...volume,rightLateralScale},m),/right rear hair scale/);
});
test('Optional hair rim mask requires lineage and a reveal after rear visibility',()=>{
 const rimBlend={kind:'outer-hair-rim-v1',imageSha256:hash,gain:.98,fullYawDegrees:8};
 assert.equal(validateHairVolume({...fixture(),rimBlend},m),2);
 for(const change of[{kind:'skin'},{imageSha256:'bad'},{gain:0},{gain:1.1},{gain:NaN},{fullYawDegrees:1},{fullYawDegrees:25},{url:'external'}])assert.throws(()=>validateHairVolume({...fixture(),rimBlend:{...rimBlend,...change}},m));
 assert.throws(()=>validateHairVolume({...fixture(),rimBlend:null},m));
});
test('Outer hair rim stays intact without rear coverage and eases symmetrically through yaw',()=>{
 const r={gain:.98,fullYawDegrees:8};assert.equal(hairRimStrength(16,0,r),0);assert.equal(hairRimStrength(0,1,r),0);assert.equal(hairRimStrength(8,1,r),.98);
 let last=0;for(let y=0;y<=16;y+=.125){const v=hairRimStrength(y,1,r);assert(v>=last&&v<=r.gain);assert.equal(v,hairRimStrength(-y,1,r));last=v;}
 assert(hairRimStrength(.0001,1,r)<1e-9);assert(.98-hairRimStrength(7.9999,1,r)<1e-9);
 for(const [yaw,opacity,settings]of[[NaN,1,r],[25,1,r],[0,-.1,r],[0,1.1,r],[0,1,{...r,gain:2}],[0,1,{...r,fullYawDegrees:0}]])assert.throws(()=>hairRimStrength(yaw,opacity,settings),RangeError);
});
test('Rear hair has symmetric yaw parallax, coupled pitch/roll, and continuous frontal visibility',()=>{
 const a=hairVolumePose(16,0,0,1.6),b=hairVolumePose(-16,0,0,1.6);
 assert.equal(a.projection[0],-b.projection[0]);assert.equal(a.projection[2],b.projection[2]);assert.equal(a.opacity,1);
 for(const pitch of[-9,0,9])assert.equal(hairVolumePose(0,pitch,0,1.6).opacity,0);
 const near=hairVolumePose(.0001,0,0,1.6);assert(near.opacity<2e-8);assert(Math.abs(near.projection[0])<2e-6);
 const tilted=hairVolumePose(8,4.5,0,1.6),rolled=hairVolumePose(8,4.5,6,1.6);assert(tilted.projection[1]<0);assert(Math.abs(Math.hypot(...tilted.projection)-1)<1e-12);assert(Math.abs(Math.hypot(...rolled.projection)-1)<1e-12);assert.equal(tilted.projection[2],rolled.projection[2]);
 for(const args of[[25,0,0,1.6],[0,0,7,1.6],[NaN,0,0,1.6],[0,0,0,0]])assert.throws(()=>hairVolumePose(...args),RangeError);
});
test('Current-angle fiber registration binds a confidence mask and continuous inverse fields',()=>{
 const fiberRegistration={kind:'projected-fiber-registration-v1',imageSha256:hash,fieldSha256:hash,gain:.82};
 assert.equal(validateHairVolume({...fixture(),fiberRegistration},m),2);
 for(const change of [{kind:'unregistered'},{imageSha256:'bad'},{fieldSha256:'bad'},{gain:0},{gain:1.01},{gain:NaN},{url:'external'}])assert.throws(()=>validateHairVolume({...fixture(),fiberRegistration:{...fiberRegistration,...change}},m));
});
test('A rear hinge supports one or both turn directions and uses the registered hair mask',()=>{
 const rearHinge={side:-1,yawSign:-1,pivot:[.247,.295],span:[.075,.385],falloff:[.61,.72],angleDegrees:8};
 const fiberRegistration={kind:'projected-fiber-registration-v1',imageSha256:hash,fieldSha256:hash,gain:.82};
 assert.equal(validateHairVolume({...fixture(),fiberRegistration,rearHinge},m),2);
 assert.equal(validateHairVolume({...fixture(),fiberRegistration,rearHinge:{...rearHinge,yawSign:0}},m),2);
 assert.throws(()=>validateHairVolume({...fixture(),rearHinge},m),/rear hair hinge/);
 for(const change of [{side:0},{yawSign:2},{angleDegrees:16},{pivot:[.1,.3]},{span:[.25,.35]},{falloff:[.70,.64]}]){
  assert.throws(()=>validateHairVolume({...fixture(),fiberRegistration,rearHinge:{...rearHinge,...change}},m),/rear hair hinge/);
 }
});
