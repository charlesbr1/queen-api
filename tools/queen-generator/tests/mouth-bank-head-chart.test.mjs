import test from 'node:test';
import assert from 'node:assert/strict';
import {mouthBankHeadChart,innerBoundsPchip,liveLowerHeadPoint} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {fromFeaturePoint} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';

const apply=(chart,[x,y])=>[chart.x[0]*x+chart.x[1]*y+chart.x[2],chart.y[0]*x+chart.y[1]*y+chart.y[2]];
const close=(a,b,tolerance=1e-10)=>a.forEach((value,i)=>assert.ok(Math.abs(value-b[i])<tolerance,`${value} != ${b[i]}`));
const affine=([a,b,c,d,tx,ty])=>([x,y])=>[a*x+b*y+tx,c*x+d*y+ty];

test('The fixed oral chart inverts affine head motion across the whole rectangular band',()=>{
 const angle=.31,transforms=[[1,0,0,1,0,0],[1,0,0,1,37,-51],[.55,.17,-.08,1.15,150,-12],[Math.cos(angle),-Math.sin(angle),Math.sin(angle),Math.cos(angle),80,-95]];
 for(const frame of [[379,536,120,-2.3],[306,495,104,-7.1]])for(const matrix of transforms){
  const project=affine(matrix),chart=mouthBankHeadChart(frame,project);
  for(let i=0;i<=13;i++)for(let j=0;j<=13;j++){
   const local=[-.65+i*.1,-.25+j*.05];close(apply(chart,project(fromFeaturePoint(local,frame))),local);
  }
 }
});

test('A straight maxillary edge remains straight under shear, roll and foreshortening',()=>{
 const frame=[380,530,118,11],project=affine([.7,.24,-.12,1.06,52,-18]),chart=mouthBankHeadChart(frame,project);
 const line=Array.from({length:21},(_,i)=>[-.5+i*.05,-.08]);
 const result=line.map(p=>apply(chart,project(fromFeaturePoint(p,frame))));
 result.forEach((p,i)=>close(p,line[i]));
 for(let i=1;i<result.length-1;i++)assert.ok(Math.abs(result[i-1][1]-2*result[i][1]+result[i+1][1])<1e-12);
});

test('Collapsed, reversed, nonfinite or unobservable maxillary planes fail before rendering',()=>{
 const frame=[380,530,120,0];
 for(const project of [()=>[0,0],affine([-1,0,0,1,0,0]),affine([.01,0,0,.01,0,0]),()=>[NaN,10],()=>[Infinity,10]])assert.throws(()=>mouthBankHeadChart(frame,project),/Unobservable/);
 assert.throws(()=>mouthBankHeadChart([380,530,NaN,0],p=>p),/Unobservable/);
});

const contour=[[-.5,0],[-.32,-.04],[-.08,-.09],[.24,-.05],[.5,0],[.26,.11],[-.11,.15],[-.34,.08]];

test('The mandibular attachment uses the shader PCHIP centre, including the measured centre shift',()=>{
 // Analytic Hermite values at the non-landmark centre of this asymmetric ring.
 close(innerBoundsPchip(contour,0),[-.08603947368421051,.14570096810051114],1e-13);
 close(innerBoundsPchip(contour.flat(),0),innerBoundsPchip(contour,0));
 const frame=[380,530,120,-7],chart=mouthBankHeadChart(frame,p=>p),shift=.025;
 const result=liveLowerHeadPoint({targetFrame:frame,liveContour:contour,centreShift:shift,headChart:chart});
 close(result.head,[0,.17070096810051114]);
 close(result.screen,fromFeaturePoint([0,.17070096810051114],frame));
 assert.equal(result.unstretchedY,result.localY);
});

test('Stretch attitudes attach the lower plane to the actual rendered centre without tooth curvature',()=>{
 const frame=[380,530,120,-7],chart=mouthBankHeadChart(frame,p=>p);
 const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
 for(const stretch of [-1,-.75,-.25,.25,.75,1])for(const shift of [-.02,0,.1,.24]){
  const r=liveLowerHeadPoint({targetFrame:frame,liveContour:contour,centreShift:shift,headChart:chart,mouthStretch:stretch});
  const shaderY=.03+(r.localY-.03)/(1+.20*stretch*(1-smooth(.12,.45,Math.abs(r.localY-.03))));
  assert.ok(Math.abs(shaderY-r.unstretchedY)<1e-12);
  close(r.head,[0,r.localY]);
  // Every lower tooth receives one translation: second differences of its
  // source edge cannot change even for a naturally curved photographed edge.
  const edge=[.10,.12,.13,.12,.10],translated=edge.map(y=>y+r.head[1]-.15);
  for(let i=1;i<edge.length-1;i++)assert.ok(Math.abs((translated[i-1]-2*translated[i]+translated[i+1])-(edge[i-1]-2*edge[i]+edge[i+1]))<1e-12);
 }
});

test('The lower centre uses the current speech frame and the independently projected head chart',()=>{
 const neutral=[380,530,120,-7],speech=[381,545,118,-5];
 for(const matrix of [[1,0,0,1,35,-21],[.7,.14,-.08,1.04,120,9]]){
  const project=affine(matrix),chart=mouthBankHeadChart(neutral,project);
  const r=liveLowerHeadPoint({targetFrame:speech,liveContour:contour,centreShift:.02,headChart:chart});
  close(r.head,apply(chart,fromFeaturePoint([0,.16570096810051114],speech)));
 }
});

test('Invalid mandibular centres fail before being uploaded as uniforms',()=>{
 const base={targetFrame:[380,530,120,0],liveContour:contour,centreShift:0,headChart:{x:[1/120,0,-380/120],y:[0,1/120,-530/120]}};
 for(const change of [{centreShift:NaN},{mouthStretch:1.01},{targetFrame:[0,0,0,0]},{headChart:{x:[0,0,0],y:[0,Infinity,0]}},{liveContour:Array.from({length:8},()=>[0,0])}])assert.throws(()=>liveLowerHeadPoint({...base,...change}),/Invalid|Unobservable/);
 assert.throws(()=>innerBoundsPchip(contour,NaN),/finite/);
 assert.throws(()=>innerBoundsPchip([],0),/Eight/);
});
