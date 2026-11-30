import test from 'node:test';
import assert from 'node:assert/strict';
import {observedAperture,observedBasisOpening,observedCentre,validateObservedOralCalibration} from '../src/head/stable-appearance/observed-oral-calibration.mjs';
import {SPEECH_APERTURE_SOURCE_SHA256,speechApertureIncrease,speechApertureOpeningDerivative} from '../src/head/stable-appearance/speech-aperture.mjs';
import {speechApertureCentreResidual} from '../src/head/stable-appearance/speech-aperture-centre.mjs';
import {localC1Sample} from '../src/head/stable-appearance/local-c1.mjs';
import {speechRoundingWeight} from '../src/head/stable-appearance/speech-rounding.mjs';
function fixture(){
 const reference='a'.repeat(64),bindings=[];
 for(const width of[-1,0,1])for(const opening of[0,.5,1])bindings.push({width,opening,sourceRgbSha256:(bindings.length+1).toString(16).repeat(64)});
 const bank={referenceRgbSha256:reference,anchors:[{nodes:structuredClone(bindings)}]};
 const data={kind:'observed-oral-calibration-v1',referenceRgbSha256:reference,sourceBindings:bindings,increasesIOD:[[0,.02,.04],[0,.04,.08],[0,.05,.10]],centresIOD:[[0,.002,.004],[0,.004,.008],[0,.005,.010]],oUpperContours:[0,.5,1].map(opening=>({opening,sourceRgbSha256:bindings.find(x=>x.width===-1&&x.opening===opening).sourceRgbSha256,x:[0,.1,.2,.3,.4,.45,.5],upperHalfIOD:[.01,.01,.009,.008,.005,.002,0]}))};return{bank,data};
}
test('Absent calibration preserves historical aperture and basis controls exactly',()=>{
 for(let k=0;k<=100;k++)for(const width of[-1,-.4,0,.4,1]){const opening=-.16+1.16*k/100;assert.equal(observedAperture(undefined,opening,width),speechApertureIncrease(opening,width));assert.equal(observedBasisOpening(undefined,opening,width),opening);assert.equal(observedCentre(undefined,opening,width),undefined);}
});

test('Canonical opening derivative follows the local width interpolation analytically',()=>{
 const h=1e-7;
 for(const o of [-.08,0,.02,.04,.1,.2,.3,.5,.8])for(const w of [-1,-.97,-.92,-.5,-.08,-.035,0,.04,.5,.95,1]){
  const finite=(speechApertureIncrease(o+h,w)-speechApertureIncrease(o-h,w))/(2*h);
  assert.ok(Math.abs(speechApertureOpeningDerivative(o,w)-finite)<2e-6,`derivative ${o}/${w}`);
 }
});

test('Narrow rest join preserves velocity, monotonicity, anchors and every pose outside its local band',()=>{
 const{data}=fixture();data.kind='observed-narrow-oral-calibration-v2';
 const grids=[[[0,.023,.085],[0,.057,.094],[0,.064,.132]],[[0,0,.085],[0,0,.094],[0,0,.132]],[[0,0,.085],[0,.002,.094],[0,.064,.132]]];
 const h=1e-7;
 for(const grid of grids){
  data.increasesIOD=grid;
  for(let j=0;j<=100;j++){
   const w=-1+j/100,f=o=>observedAperture(data,o,w);
   for(const o of [0,.04])assert.ok(Math.abs((f(o+h)-f(o))/h-(f(o)-f(o-h))/h)<2e-5,`C1 ${o}/${w}`);
   let last=f(0);
   for(let i=1;i<=400;i++){const value=f(i/10000);assert.ok(value>=last-1e-13,`rebound ${i}/${w}`);last=value;}
   assert.equal(f(0),speechApertureIncrease(0,w));assert.equal(f(1),speechApertureIncrease(1,w));
   for(const o of [.04,.07,.2,.5,.85]){
    const native=localC1Sample([-1,0,1],grid.map(row=>localC1Sample([0,.5,1],row,o,.04,true)),w,.08);
    const end=localC1Sample([-1,0,1],grid.map(row=>row[2]),w,.08),g=speechRoundingWeight(w),rest=speechApertureIncrease(0,w);
    const before=speechApertureIncrease(o,w)*(1-g)+(rest+(speechApertureIncrease(1,w)-rest)*native/end)*g;
    assert.ok(Math.abs(f(o)-before)<1e-15,`outside band ${o}/${w}`);
   }
  }
  for(const o of [.001,.02,.039,.04]){const f=w=>observedAperture(data,o,w);assert.ok(Math.abs((f(h)-f(0))/h-(f(0)-f(-h))/h)<2e-6,`width join ${o}`);}
 }
});

test('Canonical oral centre rounds its width joins without moving observed nodes or remote poses',()=>{
 const h=1e-7,f=speechApertureCentreResidual;
 for(const o of [-.16,0,.02,.2,.5,.8,1]){
  for(const w of [-.92,-.08,0,.08,.92])assert.ok(Math.abs((f(o,w+h)-f(o,w))/h-(f(o,w)-f(o,w-h))/h)<2e-6,`centre C1 ${o}/${w}`);
  for(const w of [-.9,-.5,-.1,.1,.5,.9]){
   const a=w<0?-1:0,b=a+1,t=w-a,legacy=f(o,a)*(1-t)+f(o,b)*t;
   assert.ok(Math.abs(f(o,w)-legacy)<1e-15);
  }
 }
 assert.equal(f(.5,-1),.014882823587656469);
 assert.equal(f(.5,0),.024949017873755763);
 assert.equal(f(.5,1),.021999355535990944);
});
test('Archive-local calibration requires the exact photographs and complete source grid',()=>{const{bank,data}=fixture();assert.doesNotThrow(()=>validateObservedOralCalibration(data,bank));for(const mutate of[d=>d.sourceBindings[0].sourceRgbSha256='0'.repeat(64),d=>d.sourceBindings[1]=d.sourceBindings[0],d=>d.oUpperContours[1].sourceRgbSha256='0'.repeat(64),d=>d.referenceRgbSha256='0'.repeat(64),d=>d.extra=true,d=>d.increasesIOD[1][2]=-.1]){const changed=structuredClone(data);mutate(changed);assert.throws(()=>validateObservedOralCalibration(changed,bank));}});
test('Observed aperture is continuous at sample and width boundaries and inversion reproduces it',()=>{const{data}=fixture();for(const width of[-1,-.4,0,.4,1])for(const opening of[.1,.3,.5,.7,1]){const desired=observedAperture(data,opening,width);assert.ok(Math.abs(speechApertureIncrease(observedBasisOpening(data,opening,width),width)-desired)<1e-12);}for(const opening of[.3,.5,1])assert.ok(Math.abs(observedAperture(data,opening,-1e-9)-observedAperture(data,opening,1e-9))<1e-9);});

test('Measured calibration keeps nodes, monotonicity and C1 joins with local changes only',()=>{
 const{data}=fixture();data.increasesIOD=[[0,.023,.085],[0,.057,.094],[0,.064,.132]];
 for(const kind of ['observed-oral-calibration-v1','observed-narrow-oral-calibration-v2']){
  data.kind=kind;
  for(const width of [-1,-.75,-.08,-.001,0,.08,.4,1]){
   let last=0;
   for(let i=0;i<=2000;i++){const value=observedAperture(data,i/2000,width);assert.ok(value>=last-1e-12);last=value;}
   if(kind==='observed-oral-calibration-v1'||width<0){
    const h=1e-6,f=x=>observedAperture(data,x,width);
    for(const x of [.04,.46,.5,.54,.96])assert.ok(Math.abs((f(x+h)-f(x))/h-(f(x)-f(x-h))/h)<1e-4);
   }
  }
  for(const opening of [.2,.5,.7,1]){
   const h=1e-6,f=x=>observedAperture(data,opening,x);
   assert.ok(Math.abs((f(h)-f(0))/h-(f(0)-f(-h))/h)<1e-4);
  }
  for(const opening of [0,.5,1])for(const [j,width] of [-1,0,1].entries()){
   const actual=observedAperture(data,opening,width);
   if(kind==='observed-oral-calibration-v1')assert.equal(actual,data.increasesIOD[j][opening*2]);
   if(kind==='observed-narrow-oral-calibration-v2'&&(opening===0||opening===1))assert.equal(actual,speechApertureIncrease(opening,width));
  }
 }
 data.kind='observed-oral-calibration-v1';
 for(const o of [.1,.2,.3,.4,.6,.7,.8,.9])for(const w of [-.8,-.4,.2,.6]){
  const row=data.increasesIOD.map(r=>o<.5?r[1]*o*2:r[1]+(r[2]-r[1])*(o-.5)*2),k=w<0?0:1,t=w<0?w+1:w;
  assert.ok(Math.abs(observedAperture(data,o,w)-(row[k]*(1-t)+row[k+1]*t))<1e-15);
 }
});

import {READER_ORAL_CALIBRATION,observedPhotoOpening} from '../src/head/stable-appearance/observed-oral-calibration.mjs';
test('Coverage observations cannot enlarge the reader aperture or distort its body command',()=>{
 const {data,bank}=fixture();data.kind=READER_ORAL_CALIBRATION;data.readerApertureSourceSha256=SPEECH_APERTURE_SOURCE_SHA256;
 // Two differently overshot sets must produce the same speech trajectory.
 for(const grid of [[[0,.16,.32],[0,.13,.38],[0,.17,.33]],[[0,.17,.36],[0,.18,.39],[0,.19,.37]]]){
  data.increasesIOD=grid;const before=JSON.stringify(data);validateObservedOralCalibration(data,bank);
  for(const width of [-1,-.95,-.5,-.05,0,.05,.5,.95,1]){
   let last=0;
   for(let i=0;i<=100;i++){
    const o=i/100,photo=observedPhotoOpening(data,o,width);
    assert.equal(observedAperture(data,o,width),speechApertureIncrease(o,width));
    assert.equal(observedBasisOpening(data,o,width),o);assert.ok(photo>=last-1e-12&&photo<=1);last=photo;
    const source=observedAperture({increasesIOD:grid},photo,width);
    assert.ok(Math.abs(source-(speechApertureIncrease(o,width)-speechApertureIncrease(0,width)))<1e-12);
   }
  }
  assert.equal(JSON.stringify(data),before);
 }
 const changed=structuredClone(data);changed.increasesIOD[1]=[0,.04,.08];assert.throws(()=>validateObservedOralCalibration(changed,bank),/coverage/);
 changed.increasesIOD=data.increasesIOD;changed.readerApertureSourceSha256='0'.repeat(64);assert.throws(()=>validateObservedOralCalibration(changed,bank),/lineage/);
 assert.throws(()=>observedPhotoOpening(data,NaN,0));
});
test('A bound upper-range response still requires coverage for every reachable width',()=>{
 const {data,bank}=fixture();
 data.kind=READER_ORAL_CALIBRATION;
 data.readerApertureSourceSha256=SPEECH_APERTURE_SOURCE_SHA256;
 data.increasesIOD=[[0,.08,.30],[0,.11,.246],[0,.11,.242]];
 const response={kind:'upper-range-opening-response-v1',unchangedThrough:.75,maximum:.91};
 assert.throws(()=>validateObservedOralCalibration(data,bank),/coverage/);
 assert.doesNotThrow(()=>validateObservedOralCalibration(data,bank,response));
 data.increasesIOD[2]=[0,.1,.18];
 assert.throws(()=>validateObservedOralCalibration(data,bank,response),/coverage/);
});

test('Reader-registered source interpolation is C1 through material and width joins',()=>{
 const {data}=fixture();data.kind=READER_ORAL_CALIBRATION;data.increasesIOD=[[0,.16,.32],[0,.13,.38],[0,.17,.33]];
 const h=1e-6;
 for(const o of [.01,.1,.2,.35,.5,.75,.95])for(const w of [-.92,-.08,0,.08,.92]){
  const f=x=>observedPhotoOpening(data,o,x);assert.ok(Math.abs((f(w+h)-f(w))/h-(f(w)-f(w-h))/h)<1e-4);
 }
 for(const w of [-1,-.5,0,.5,1])for(const o of [.04,.1,.2,.35,.5,.75]){
  const f=x=>observedPhotoOpening(data,x,w);assert.ok(Math.abs((f(o+h)-f(o))/h-(f(o)-f(o-h))/h)<1e-3);
 }
});

import {CANTHAL_READER_ORAL_CALIBRATION,usesPoseRelativeOralCentre} from '../src/head/stable-appearance/observed-oral-calibration.mjs';
test('canthal centre grid is bound to the bank frame and nine source observations',()=>{
 const {bank,data}=fixture();delete data.centresIOD;
 data.kind=CANTHAL_READER_ORAL_CALIBRATION;data.readerApertureSourceSha256=SPEECH_APERTURE_SOURCE_SHA256;
 data.increasesIOD=[[0,.2,.39],[0,.2,.39],[0,.2,.39]];
 bank.anchors[0].reference={frame:[380,510,120,2]};
 data.centreRegistration={kind:'canthal-pose-relative-oral-centres-v1',coordinateFrameKind:'canthi-registered-mouth-chart-v1',referenceFrame:[380,510,120,2],centresHeadY:[[.01,.05,.08],[.02,.06,.1],[.03,.07,.11]]};
 assert.equal(usesPoseRelativeOralCentre(data),true);assert.equal(observedCentre(data,.5,0),undefined);validateObservedOralCalibration(data,bank);
 for(const mutate of [d=>d.centreRegistration.referenceFrame[1]++,d=>d.centreRegistration.centresHeadY[1][0]='0',d=>delete d.centreRegistration.centresHeadY[1][0],d=>d.centreRegistration.irisFrame=[0,0,120,0],d=>d.sourceBindings=[],d=>d.sourceBindings[0].sourceRgbSha256='f'.repeat(64),d=>d.centresIOD=[[0,0,0],[0,0,0],[0,0,0]]]){const broken=structuredClone(data);mutate(broken);assert.throws(()=>validateObservedOralCalibration(broken,bank));}
});
