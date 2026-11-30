import test from 'node:test';
import assert from 'node:assert/strict';
import {projectMobileLabialAperture} from '../src/head/stable-appearance/mobile-labial-projection.mjs';
import {apertureRibbonAt} from '../src/head/stable-appearance/aperture-ribbon.mjs';

const mobile={referenceFrame:[380,520,120,0],referenceCanthalFrame:[380,340,160,0],knots:[-.5,-.25,0,.25,.5],maximumNativePixelsPerLocalUnit:200,openingPhase:({desiredCanthalGap})=>({phase:desiredCanthalGap,desiredCanthalGap,sourceCanthalGap:desiredCanthalGap}),sample({view,width,opening,u}){
 return {frame:[0,opening*.01*(view-2),1+opening*.02*width,0],mean:.03*u*u+opening*.02*(1-u*u*4),gap:opening*(1-u*u*4)*(1+.1*width)};
}};
function request(opening=.5){
 const closed=new Float32Array(16),contour=new Float32Array(16);
 for(let k=0;k<5;k++){const u=-.5+k/4,mean=.03*u*u,gap=opening*(1-u*u*4);closed.set([u,mean],k*2);contour.set([u,mean-gap/2],k*2);if(k>0&&k<4){closed.set([u,mean],(8-k)*2);contour.set([u,mean+gap/2],(8-k)*2);}}
 return {physicalContact:{closedContour:closed,contour,contact:opening===0,quantizedContact:opening>0&&contour[5]===contour[13],centreShift:opening*.01},opening,width:1,phase:opening,fields:[0,1],weights:[.4,.6],count:2,target:[380,520,120,0],currentCanthalFrame:[380,340,160,0],positiveGap:opening,desiredCanthalGap:opening};
}

test('angular full-width aperture preserves physical amplitude, contact limit and strict positive tiny gaps',()=>{
 for(const opening of [1e-24,1e-12,.01,.5,1])for(const width of [-1,0,1]){
  const r=request(opening);r.width=width;const before=JSON.stringify(r),q=projectMobileLabialAperture(mobile,r);
  assert.equal(JSON.stringify(r),before);assert.ok(q.diagnostic.maximumAdditionalSampledErrorNativePx<=.25);
  assert.ok(Math.abs(apertureRibbonAt(q.ribbon,0).gap-opening)<=opening*2e-7);
  for(let i=0;i<=256;i++){const x=q.ribbon.x[0]+(q.ribbon.x.at(-1)-q.ribbon.x[0])*i/256,p=apertureRibbonAt(q.ribbon,x,{float32:true});assert.ok(p.inside&&p.gap>=0&&p.upper<=p.lower);}
  assert.equal(apertureRibbonAt(q.ribbon,q.ribbon.x[0]).gap,0);assert.equal(apertureRibbonAt(q.ribbon,q.ribbon.x.at(-1)).gap,0);
 }
 assert.equal(projectMobileLabialAperture(mobile,request(0)),null);
 const frontal={...request(.5),fields:[0],weights:[1],count:1};assert.equal(projectMobileLabialAperture(mobile,frontal),null);
 assert.throws(()=>projectMobileLabialAperture(mobile,{...frontal,physicalContact:{...frontal.physicalContact,quantizedContact:true}}),/unresolved/);
 const tiny={...request(1e-24),fields:[0],weights:[1],count:1,positiveLimitContour:request(.1).physicalContact.contour};tiny.physicalContact={...tiny.physicalContact,contour:tiny.physicalContact.closedContour,quantizedContact:true};const limit=projectMobileLabialAperture(mobile,tiny);
 assert.equal(limit.diagnostic.oldPositiveEdgesResolved,false);assert.equal(limit.contact,false);assert.ok(Math.abs(limit.diagnostic.centralGap-1e-24)<1e-31);
});

test('canthal similarity and another measured shape stay finite without changing the head or source data',()=>{
 const r={...request(.7),target:[380,520,100,12],currentCanthalFrame:[370,345,137,16]};
 const q=projectMobileLabialAperture(mobile,r),other={...mobile,sample:args=>{const v=mobile.sample(args);return {...v,mean:v.mean+args.opening*.01*(1-args.u*args.u*4),gap:v.gap*(1+.2*args.u)};}};
 const p=projectMobileLabialAperture(other,r);assert.notDeepEqual(p.ribbon.meanBezier,q.ribbon.meanBezier);assert.equal(p.diagnostic.centralGap,q.diagnostic.centralGap);
 for(const mutate of [v=>v.positiveGap=0,v=>v.phase=0,v=>v.weights[0]=-1]){const v=structuredClone(r);mutate(v);assert.throws(()=>projectMobileLabialAperture(mobile,v));}
});

test('an acquired angular commissure displacement is applied once from contact, with continuous frontal blending',()=>{
 const still={...mobile,sample:({opening,u})=>({frame:[0,0,1,0],mean:0,gap:opening*(1-4*u*u)})};
 for(const mass of [1e-6,.25,.75,1]){
  const r=request(.5);r.fields=[0,4];r.weights=[1-mass,mass];r.width=-.6;
  // Deliberately narrow V1's open X while retaining the real contact width.
  for(let i=0;i<16;i+=2)r.physicalContact.contour[i]*=.7;
  const q=projectMobileLabialAperture(still,r),old=r.physicalContact.contour;
  assert.equal(q.ribbon.x[0],Math.fround(old[0]+mass*(-.5-old[0])));
  assert.equal(q.ribbon.x.at(-1),Math.fround(old[8]+mass*(.5-old[8])));
  assert.ok(Math.abs(apertureRibbonAt(q.ribbon,0).gap-.5)<1e-7);
 }
 const moving={...still,sample:({opening,u})=>({frame:[opening*.04,0,1-opening*.1,0],mean:0,gap:opening*(1-4*u*u)})};
 const r=request(.5);r.fields=[4];r.weights=[1];r.count=1;
 for(let i=0;i<16;i+=2)r.physicalContact.contour[i]*=.7;
 const q=projectMobileLabialAperture(moving,r);
 // Asymmetric observed motion survives; it is not centred or a shapeGain0.
 assert.equal(q.ribbon.x[0],Math.fround(-.5+.02+.025));
 assert.equal(q.ribbon.x.at(-1),Math.fround(.5+.02-.025));
});

test('explicit frontal observations replace the ellipse shape while retaining physical amplitude and the exact closed bypass',()=>{
 const observed={...mobile,hasFrontalObservations:true,sample:({opening,u})=>({frame:[0,opening*.01,1-opening*.04,0],mean:opening*.03*(1-4*u*u),gap:opening*(1-4*u*u)})};
 for(const opening of [1e-24,1e-12,.05,.5,1]){
  const r=request(opening);r.width=-1;r.fields=[0];r.weights=[1];r.count=1;
  for(let i=0;i<16;i+=2)r.physicalContact.contour[i]*=.7;
  const q=projectMobileLabialAperture(observed,r);assert.ok(q);assert.equal(q.diagnostic.angularMass,0);assert.equal(q.diagnostic.observedMass,1);assert.equal(q.diagnostic.hasFrontalObservations,true);
  assert.equal(q.contour[0],Math.fround(-.5+opening*.02));assert.equal(q.contour[8],Math.fround(.5-opening*.02));
  assert.ok(Math.abs(apertureRibbonAt(q.ribbon,0).gap-opening)<=opening*2e-7);
  for(let i=0;i<=256;i++){const x=q.ribbon.x[0]+(q.ribbon.x.at(-1)-q.ribbon.x[0])*i/256,p=apertureRibbonAt(q.ribbon,x,{float32:true});assert.ok(p.inside&&p.gap>=0&&p.upper<=p.lower);}
 }
 assert.equal(projectMobileLabialAperture(observed,request(0)),null);
});
test('bounded renderer cache retains exact transitions, invalidation and independently mutable results',async()=>{
 const {createMobileLabialProjector}=await import('../src/head/stable-appearance/mobile-labial-cache.mjs');
 const cached=createMobileLabialProjector(mobile);
 for(const opening of [.5,.5,.2,.5,.2,.7,0,.5]){
  const r=request(opening),expected=projectMobileLabialAperture(mobile,r),actual=cached(r);assert.deepEqual(actual,expected);
  if(actual){actual.contour.fill(99);actual.sourcePhases.fill(99);actual.opticalWeights.fill(99);actual.diagnostic.commissureComposition.closed.fill(99);assert.deepEqual(cached(r),expected);}
 }
 const r=request(.3);cached(r);r.physicalContact.closedContour[3]+=.001;assert.deepEqual(cached(r),projectMobileLabialAperture(mobile,r));
 for(const change of [{width:NaN},{opening:1.01},{positiveGap:-1}])assert.throws(()=>cached({...r,...change}));
});
test('material grids compose the native closed-frame deformation with the posed closed datum',()=>{
 const observed={...mobile,hasFrontalObservations:true,relativeClosedFrame:true,sample:({opening,u})=>({frame:[opening*.03,opening*.02,.8-opening*.4,0],mean:0,gap:opening*(1-4*u*u)})};
 for(const opening of [1e-12,.15,.5,1]){
  const r=request(opening);r.fields=[0];r.weights=[1];r.count=1;
  for(let i=0;i<16;i+=2){r.physicalContact.closedContour[i]*=.7;r.physicalContact.contour[i]*=.7;}
  const before=structuredClone(r),q=projectMobileLabialAperture(observed,r),a=r.physicalContact.closedContour[0],b=r.physicalContact.closedContour[8],scale=(b-a)/.8;
  assert.equal(q.contour[0],Math.fround(a+opening*(.03+.2)*scale));
  assert.equal(q.contour[8],Math.fround(b+opening*(.03-.2)*scale));
  assert.equal(q.diagnostic.commissureComposition.kind,'posed-closed-frame-relative-opening-v1');
  assert.ok(Math.abs(q.diagnostic.centralGap-opening)<opening*2e-7);assert.deepEqual(r,before);
 }
 const r=request(.5);r.fields=[0];r.weights=[1];r.count=1;
 const identity={...observed,sample:({opening,u})=>({frame:[.1,.02,.8,.05],mean:0,gap:opening*(1-4*u*u)})},q=projectMobileLabialAperture(identity,r);
 assert.equal(q.contour[0],r.physicalContact.closedContour[0]);assert.equal(q.contour[8],r.physicalContact.closedContour[8]);
});

test('external v3 geometry uses each view neutral datum at closed width and opening, without changing physical contact',async()=>{
 const {createMobileLabialProjector}=await import('../src/head/stable-appearance/mobile-labial-cache.mjs');
 const model={...mobile,hasFrontalObservations:true,relativeClosedFrame:true,hasExternalMaterial:true,prepareSample(args){
  const sample=u=>this.sample({...args,u});sample.frame=sample(0).frame;
  sample.into=(u,out)=>{const q=sample(u);out[0]=q.mean;out[1]=q.gap;return out;};
  sample.outer=Array.from({length:20},(_,k)=>{const a=k*Math.PI/10;return[-.5*Math.cos(a)+args.width*.05+args.opening*.02,.2*Math.sin(a)+args.opening*.03];});return sample;
 }};
 const cached=createMobileLabialProjector(model);
 for(const opening of [-.16,0,.000001,.2,.5])for(const width of [-1,0,1]){
  const r=request(Math.max(0,opening));r.opening=opening;r.width=width;r.physicalContact.neutralClosedContour=r.physicalContact.closedContour.slice();const original=r.physicalContact.contour.slice(),q=cached(r);
  for(let k=0;k<20;k++){assert.ok(Math.abs(q.outerDisplacement[2*k]-(width*.05+Math.max(0,opening)*.02))<1e-7);assert.ok(Math.abs(q.outerDisplacement[2*k+1]-Math.max(0,opening)*.03)<1e-7);}
  if(opening<=0){assert.equal(q.contact,true);assert.equal(q.ribbon.positive,false);assert.equal(q.ribbon.gapBound,0);for(const u of [-.5,-.25,0,.25,.5])assert.ok(Math.abs(apertureRibbonAt(q.ribbon,u).mean-.03*u*u)<.002);}
  const before=q.outerDisplacement.slice();q.outerDisplacement.fill(99);assert.deepEqual(cached(r).outerDisplacement,before);
 }
});

test('native width and opening share the neutral datum at contact and invalidate its cache independently',async()=>{
 const {createMobileLabialProjector}=await import('../src/head/stable-appearance/mobile-labial-cache.mjs');
 const model={...mobile,hasFrontalObservations:true,relativeClosedFrame:true,hasExternalMaterial:true,
 sample:({width,opening,u})=>({frame:[width*.1,width*.03,1+width*.2+opening*.04,0],mean:0,gap:opening*(1-4*u*u)}),
 prepareSample(args){const f=u=>this.sample({...args,u});f.frame=f(0).frame;f.into=(u,out)=>{const p=f(u);out[0]=p.mean;out[1]=p.gap;return out;};f.outer=Array.from({length:20},(_,k)=>{const a=k*Math.PI/10;return[args.width*.1-.6*f.frame[2]*Math.cos(a),args.width*.03+.2*Math.sin(a)];});return f;}};
 const project=createMobileLabialProjector(model);
 for(const width of [-1,0,1])for(const opening of [0,1e-10,.01,.1]){
  const r=request(opening);r.width=width;r.physicalContact.neutralClosedContour=r.physicalContact.closedContour.slice();
  // A different frontal-width seam must not be mixed into the angular native
  // material's neutral-to-width displacement a second time.
  for(let k=0;k<8;k++)r.physicalContact.closedContour[k*2]*=.9;
  const q=project(r),expectedLeft=-.5+width*.1-.5*(width*.2+opening*.04),expectedRight=.5+width*.1+.5*(width*.2+opening*.04);
  assert.ok(Math.abs(q.contour[0]-expectedLeft)<1e-7);assert.ok(Math.abs(q.contour[8]-expectedRight)<1e-7);
  if(opening===0)for(let k=1;k<4;k++)assert.equal(q.contour[k*2+1],q.contour[(8-k)*2+1]);
  else assert.ok(Math.abs(apertureRibbonAt(q.ribbon,0).gap-opening)<opening*2e-7);
  const before=q.contour.slice();for(let k=0;k<8;k++)r.physicalContact.neutralClosedContour[2*k+1]+=.01;
  const changed=project(r);assert.notDeepEqual(changed.contour,before);for(let k=0;k<8;k++)assert.ok(Math.abs(changed.contour[2*k+1]-before[2*k+1]-.01)<1e-6);
 }
});

test('explicit coupled exterior retains current anatomy independently of a different neutral margin',async()=>{
 const {coupledMobileExterior}=await import('../src/head/stable-appearance/mobile-labial-projection.mjs');
 const {compileApertureRibbon}=await import('../src/head/stable-appearance/aperture-ribbon.mjs');
 const identity=(x,y,out)=>{out[0]=x;out[1]=y;return out;};
 // Current LEFT counterexample from a rendered mixed narrow pose: the native
 // current outer and inner corners coincide, although its neutral exterior
 // extends .06254 chart units past the inner corner. That neutral margin is
 // not part of the current anatomy and must not invert this relationship.
 const frame=[0,.30864176411107963,1.0571123652928312,0];
 const outer=Array.from({length:20},(_,k)=>[-frame[2]*.5*Math.cos(k*Math.PI/10),frame[1]-.2*Math.sin(k*Math.PI/10)]);
 outer[0]=[-.528603495277064,.30864079400825795];
 const ribbon=compileApertureRibbon({x:[-.5197699069976807,0,.27396413683891296],mean:[.15241645276546478,.15,.15930905938148499],gap:[0,1,0],apertureScale:.01});
 const before=structuredClone(outer),actual=coupledMobileExterior([{weight:1,frame,outer}],identity,ribbon);
 assert.ok(actual[0]<ribbon.x[0]);assert.ok(ribbon.x[0]-actual[0]<.0001);
 assert.deepEqual(outer,before);assert.equal(ribbon.apertureScale,Math.fround(.01));
 // Identity and equivariance under a rotated/translated destination are
 // anatomical correspondences, not an arbitrary enlargement of the envelope.
 const same=compileApertureRibbon({x:[-frame[2]/2,0,frame[2]/2],mean:[frame[1],frame[1],frame[1]],gap:[0,0,0]});
 const unchanged=coupledMobileExterior([{weight:1,frame,outer}],identity,same);
 for(let k=0;k<40;k++)assert.ok(Math.abs(unchanged[k]-outer.flat()[k])<1e-7);
});

test('coupled native exterior preserves aperture exactly and stays continuous through tiny opening and width handover',async()=>{
 const {createMobileLabialProjector}=await import('../src/head/stable-appearance/mobile-labial-cache.mjs');
 const legacy={...mobile,hasFrontalObservations:true,hasExternalMaterial:true,
  sample:({view,width,opening,u})=>({frame:[width*.1,width*.03,1+width*.2+opening*.04,0],mean:0,gap:opening*(1-4*u*u)}),
  prepareSample(args){const f=u=>this.sample({...args,u});f.frame=f(0).frame;f.into=(u,out)=>{const p=f(u);out[0]=p.mean;out[1]=p.gap;return out;};f.outer=Array.from({length:20},(_,k)=>{const a=k*Math.PI/10;return[f.frame[0]-.6*f.frame[2]*Math.cos(a),f.frame[1]-.2*Math.sin(a)];});return f;}};
 const next={...legacy,exteriorTransport:'constant-boundary-displacement-v1'},cached=createMobileLabialProjector(next);
 for(const width of [-1,-1e-8,0,1e-8,1]){
  let closed;
  for(const opening of [0,1e-12,1e-8,.01,.1,1]){
   const r=request(opening);r.width=width;r.physicalContact.neutralClosedContour=r.physicalContact.closedContour.slice();
   const old=projectMobileLabialAperture(legacy,r),q=cached(r);
   assert.deepEqual(q.contour,old.contour);assert.deepEqual(q.ribbon,old.ribbon);
   assert.equal(q.outerDisplacement,undefined);assert.equal(q.outerContour.length,40);
   if(opening===0)closed=q.outerContour.slice();
   if(opening<=1e-8)assert.ok(Math.max(...q.outerContour.map((v,k)=>Math.abs(v-closed[k])))<1e-7);
   const before=q.outerContour.slice();q.outerContour.fill(99);assert.deepEqual(cached(r).outerContour,before);
  }
 }
});
