import test from 'node:test';import assert from 'node:assert/strict';
import {materialProfileInfluence,materialProfileCorrection,compileLipMaterialProfileFrame,validateLipMaterialProfileFrame,projectedMaterialTailSlopes} from '../src/head/stable-appearance/observed-lip-material-profile.mjs';
import {compileMaterialCage} from '../src/head/stable-appearance/mouth-material-cage.mjs';
import {observedLipPhotoY} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
import {mouthBankFragmentSource} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {pchipSample,pchipSlopes} from '../src/head/stable-appearance/mouth-bank-lower-lip.mjs';
const close=(a,b,t=1e-12)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const contour=(xs,ys,gap=0)=>[...xs.map((x,i)=>[x,ys[i]-(i&&i<4?gap/2:0)]),...[3,2,1].map(i=>[xs[i],ys[i]+gap/2])].flat();
const source=contour([-.5,-.25,0,.25,.5],[.01,.02,.03,.025,.005]);
const profile={kind:'observed-lip-material-profile-v6',materialCoordinates:{upperX:Array.from({length:11},(_,i)=>-.51+i*.103),lowerX:[-.51,-.43,-.34,-.23,-.13,-.01,.08,.19,.30,.41,.52]}};
test('separate measured supports return the correction with C1 tails, without changing its central samples',()=>{
 for(const support of [[-.51,.52],[-.57,.49]]){
  for(const x of [-.4,0,.4])assert.equal(materialProfileInfluence(x,[-.4,.4],support),1);
  for(const x of [support[0]-1,support[0],support[1],support[1]+1])assert.equal(materialProfileInfluence(x,[-.4,.4],support),0);
  for(const x of [support[0],-.4,.4,support[1]]){const h=1e-7;assert.ok(Math.abs((materialProfileInfluence(x+h,[-.4,.4],support)-materialProfileInfluence(x-h,[-.4,.4],support))/(2*h))<4e-5);}
 }
 assert.notEqual(materialProfileInfluence(.47,[-.4,.4],[-.51,.52]),materialProfileInfluence(.47,[-.4,.4],[-.57,.49]));
 assert.throws(()=>materialProfileInfluence(.5,[-.4,.4],[-.4,.5]));
});
test('profile centre resolves upper material zero after an asymmetric F, rather than geometric zero',()=>{
 const target=contour([-.43,-.19,.04,.27,.53],[.05,.06,.07,.065,.04],.2),cage=compileMaterialCage({sourceContact:source,targetContact:target});
 const xs=profile.materialCoordinates.upperX.map((x,i)=>Math.fround(x+.025+.015*Math.sin(i*.3))),outer=Float32Array.from([...xs.map((x,i)=>[x,-.05+i*.001]),...xs.slice(1,10).toReversed().map(x=>[x,.1])].flat());
 for(const smoothContour of [true,false]){
  const frame=compileLipMaterialProfileFrame(profile,cage,outer,{smoothContour}),sx=cage.inverseX(frame.targetCentreX),ys=profile.materialCoordinates.upperX.map(Math.fround),ms=pchipSlopes(xs,ys);
  let value;if(smoothContour)value=pchipSample(xs,ys,ms,sx);else{let i=0;while(i<9&&sx>xs[i+1])i++;value=ys[i]+(ys[i+1]-ys[i])*(sx-xs[i])/(xs[i+1]-xs[i]);}
  close(value,0,1e-7);assert.ok(Math.abs(frame.targetCentreX)>.025);assert.deepEqual(frame.support,[-.51,.52,-.51,.52].map(Math.fround));
 }
});
const request={live:[.08,.23],outer:[-.02,.36],displacement:.03,centreSourceY:.01,upperX:-.3,lowerX:.45,upperTarget:.09,lowerTarget:.12,photoInnerOffset:.02,blend:1,noseFloor:-.6,support:[-.51,.52,-.57,.49]};
test('a projected terminal turn leaves the central material datum intact without moving the contour',()=>{
 const xs=[-.5113244057,-.4438965023,-.3593897521,-.2234544456,-.0249571558,.1346744895,.2891017795,.4079178572,.4654752314,.4844088554,.4843679070];
 const ys=[-.5120275617,-.4642549455,-.4004474580,-.3078666031,-.1606301069,-.0146504352,.1372762173,.2841060162,.3812902272,.4445667863,.4914821386];
 const lowerXs=[-.4667072,-.38991547,-.22343221,-.07958689,.06086901,.20362738,.31814128,.38155070,.43583161];
 const data={...profile,materialCoordinates:{...profile.materialCoordinates,upperX:ys}},outer=Float32Array.from([...xs.map(x=>[x,-.1]),...lowerXs.toReversed().map(x=>[x,.1])].flat()),before=outer.slice(),cage=compileMaterialCage({sourceContact:source,targetContact:source});
 const straight=outer.slice();straight[20]=.50;
 for(const smoothContour of[true,false]){
  const actual=compileLipMaterialProfileFrame(data,cage,outer,{smoothContour}),expected=compileLipMaterialProfileFrame(data,cage,straight,{smoothContour});
  close(actual.sourceCentreX,expected.sourceCentreX);assert.deepEqual(actual.support,expected.support);assert.deepEqual(outer,before);
  const folded=outer.slice();folded[12]=folded[10]-.01;assert.throws(()=>compileLipMaterialProfileFrame(data,cage,folded,{smoothContour}),/outside its observed branch/);
  const isolated=outer.slice();isolated[8]=isolated[10]+.01;isolated[14]=isolated[12]-.01;assert.throws(()=>compileLipMaterialProfileFrame(data,cage,isolated,{smoothContour}),/outside its observed branch/);
  const exactZero=structuredClone(data);exactZero.materialCoordinates.upperX[5]=0;
  assert.throws(()=>compileLipMaterialProfileFrame(exactZero,cage,folded,{smoothContour}),/outside its observed branch/);
 }
});
test('variable vertical material transport leaves the request covariant while absolute clamps stay explicit',()=>{
 const a=materialProfileCorrection(request),d=.017,d0=-.008;
 const b=materialProfileCorrection({...request,live:request.live.map(y=>y+d),outer:request.outer.map(y=>y+d),displacement:request.displacement+d,centreSourceY:(request.centreSourceY+d0)-d0});
 a.wanted.forEach((v,i)=>close(v,b.wanted[i]));a.delta.forEach((v,i)=>close(v,b.delta[i]));
 // Near the absolute nose bound covariance applies to the requested offset,
 // not to a physically impossible final displacement through that bound.
 const near={...request,outer:[-.49,.36],upperTarget:1};
 const n=materialProfileCorrection(near),m=materialProfileCorrection({...near,live:near.live.map(y=>y+.1),outer:near.outer.map(y=>y+.1),displacement:near.displacement+.1});
 close(n.wanted[0],m.wanted[0]);assert.notEqual(n.delta[0],m.delta[0]);
});
test('the two material branches use their own address and do not change the aperture',()=>{
 const input=structuredClone(request),r=materialProfileCorrection(input);assert.deepEqual(input,request);
 close(r.weight[0],1);assert.ok(r.weight[1]>0&&r.weight[1]<1);
 const corners=materialProfileCorrection({...request,upperX:-.51,lowerX:.49});assert.deepEqual(corners.weight,[0,0]);assert.ok(corners.delta.every(v=>v===0));
});
test('profile inverse and F inverse restore all four band edges and interiors, without a second material map',()=>{
 const cage=compileMaterialCage({sourceContact:source,targetContact:contour([-.43,-.2,.02,.26,.53],[.05,.06,.07,.06,.04],.2)}),x=.13,r=materialProfileCorrection(request),next=request.outer.map((y,i)=>y+r.delta[i]);
 const points=[...request.outer,...request.live,(request.outer[0]+request.live[0])/2,(request.live[1]+request.outer[1])/2],inverse=y=>observedLipPhotoY(y,request.live,request.outer,r.delta,request.noseFloor);
 const forward=y=>{let lo=request.noseFloor+.1,hi=.72;for(let k=0;k<60;k++){const m=(lo+hi)/2;if(inverse(m)<y)lo=m;else hi=m;}return(lo+hi)/2;};
 close(forward(request.outer[0]),next[0]);close(forward(request.outer[1]),next[1]);
 for(const y of points){const p=cage.inverse([x,y]),f=cage.forward(p),back=cage.inverse([f[0],inverse(forward(f[1]))]);p.forEach((v,i)=>close(v,back[i]));}
});
test('v6 shader reads both material branches and replays the same G at its upper datum',()=>{
 const bank={preparedMaterials:{kind:'photographic-oral-scene-v2'},observedClosedContact:{}};
 const old=mouthBankFragmentSource(bank),s=mouthBankFragmentSource({...bank,observedLipThickness:profile});
 assert.ok(!old.includes('lipProfileMaterialSupport'));assert.ok(s.includes('float lowerChartX=outerChartX(x,false)'));
 assert.ok(s.includes('observedLipTarget(lowerChartX).y'));assert.ok(s.includes('live.x-displacement-sourceUpperCentre-observedUpperInnerOffset(upperChartX)'));
 const centre=s.slice(s.indexOf('float materialProfileUpperAfterG'),s.indexOf('float materialProfileUpperSourceCentre'));
 for(const f of ['lowerLipDelta','lowerThicknessDelta','upperLipDelta','upperLiftDelta','speechContactDeltas'])assert.ok(centre.includes(f));
 assert.ok(s.includes('float measuredUpperCentre=observedLipBlend>0.?materialProfileUpperSourceCentre(aa):0.;'));assert.ok(s.includes('if(!physicalDomain)interior=0.'));
 assert.equal((s.match(/vec2 q=materialCageInverse/g)??[]).length,1);
});

test('a near-vertical upper terminal keeps a finite continuous midpoint tangent',()=>{
 const coordinates={"kind":"reference-outer-lip-charts-v1","referenceFrame":[367.546875,528.9375,112.59375,-4.40625],"upperX":[-0.5120275642896266,-0.46425494015794055,-0.4004474463682564,-0.3078665990991405,-0.1606301065023064,-0.01465043543056171,0.13727622434104186,0.2841060155427979,0.38129024084300867,0.44456678112139697,0.49148215175722165],"lowerX":[-0.5120275642896266,-0.4637358963205251,-0.4016447482541244,-0.3071501131793356,-0.17994287868865774,-0.03285008127328699,0.12431475933464525,0.2604957298704322,0.3665940990750748,0.43864999679844385,0.49148215175722165],"closedContactBindings":[{"width":-1,"sourceRgbSha256":"2d68c4814e17a3818cbff9248f924c721f996798cf2920a6d2c3be0267e52a9e","nativeSha256":"ad1f2cda8e450b9673fd1f34605601053527c1510e7ffbd08d2b0be728083ce8","evidenceSha256":"c78b719f5a2e2aa0f6231796b10a634c37a170b93db49ad5d3fd6fb56baa4860","reviewSha256":"8cabe365a0d5377a0331af00baa670a581f7345b2b432ed09537db7a48bd6d92"},{"width":0,"sourceRgbSha256":"62a751d50565e7f77fc98235a88a7fefebc49228f3a3076e06d3d30ecdc1c163","nativeSha256":"7a2dd972764daa441286780753b7ac822e08387d47f72cb0ce9440e825a71ea5","evidenceSha256":"61a15f77b67934ce2da3bad70984def8ead77e1567f6d84e88d0b0f8867354dd","reviewSha256":"a195eac0b59a6f77654f61b1ca046b52796794c7944401ad83d8dd6519adff9e"},{"width":1,"sourceRgbSha256":"f136b442c0d526c0604870e5e7533446517b4eb64bce8d35f6b668735595e87d","nativeSha256":"d631af725890e4c6c03e7ee3d6704323659abe185ffaaf44ea8fe052e7a15235","evidenceSha256":"428dd2976eb1e99f37502c85a6a97a85998eaa02aa3769413458e01d7998e5dd","reviewSha256":"cfb013a36405090d3f4dec9f0d062b821bd48f2e953c8bc314622e615ed9be9d"}]},outer=[-0.511324405670166,-0.01885128580033779,-0.44389650225639343,-0.05982664227485657,-0.3593897521495819,-0.10805673152208328,-0.22345444560050964,-0.17486730217933655,-0.02495715580880642,-0.22480253875255585,0.13467448949813843,-0.17909422516822815,0.289101779460907,-0.21352845430374146,0.407917857170105,-0.16762788593769073,0.4654752314090729,-0.10608866810798645,0.4844088554382324,-0.040823716670274734,0.48436790704727173,0.025891415774822235,0.43583160638809204,0.11273309588432312,0.38155069947242737,0.2114357352256775,0.31814128160476685,0.3633619248867035,0.20362737774848938,0.4892410635948181,0.0608690120279789,0.5083670616149902,-0.07958689332008362,0.47838294506073,-0.22343221306800842,0.3597015142440796,-0.38991546630859375,0.16472744941711426,-0.4667071998119354,0.06517670303583145];
 for(const smoothContour of[true,false]){
  const slopes=projectedMaterialTailSlopes(coordinates,outer,{smoothContour});assert.ok(slopes.every(Number.isFinite));assert.ok(Math.abs(slopes[1])<1);
  const before=outer.slice(),after=outer.slice();before[20]=outer[18]-1e-8;after[20]=outer[18]+1e-8;
  close(projectedMaterialTailSlopes(coordinates,before,{smoothContour})[1],projectedMaterialTailSlopes(coordinates,after,{smoothContour})[1],1e-5);
 }
 const reversed=outer.map((v,i)=>i%2?v:-v);assert.throws(()=>projectedMaterialTailSlopes(coordinates,reversed),/midpoint tangent must remain forward/);
});

test('inactive native external profiles retain geometry gates without inverting the unused centre',()=>{
 const cage=compileMaterialCage({sourceContact:source,targetContact:source});
 const xs=profile.materialCoordinates.upperX,outer=Float32Array.from([...xs.map(x=>[x,-.1]),...xs.slice(1,10).toReversed().map(x=>[x,.1])].flat());
 const inactive={...cage,forwardX(){assert.fail('Inactive profile must not invert the centre');}};
 validateLipMaterialProfileFrame(profile,inactive,outer);
 // External native material owns the correspondence. Its geometric gate must
 // be usable without compiling an unrelated inactive legacy cage.
 assert.deepEqual(validateLipMaterialProfileFrame(profile,null,outer),validateLipMaterialProfileFrame(profile,inactive,outer));
 assert.throws(()=>compileLipMaterialProfileFrame(profile,null,outer),/Bound material profile cage/);
 const folded=outer.slice();folded[12]=folded[10]-.01;
 const nativeFold=outer.slice();nativeFold[12]=nativeFold[10]-.01;
 assert.throws(()=>validateLipMaterialProfileFrame(profile,null,nativeFold),/outside its observed branch/);
 for(const validate of [validateLipMaterialProfileFrame,compileLipMaterialProfileFrame]){
  assert.throws(()=>validate(profile,cage,folded),/outside its observed branch/);
  assert.throws(()=>validate(profile,cage,outer.map(v=>NaN)),/Bound material profile frame/);
 }
});
