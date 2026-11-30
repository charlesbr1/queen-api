import test from 'node:test';import assert from 'node:assert/strict';
import {mandibularCurveKnots} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-oral-curve.mjs';
import {mouthBankHeadChart} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {fromFeaturePoint} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
const frame=[384,500,120,4];
test('A dental row keeps its source coordinates through affine head scale, shear and roll',()=>{
 for(const project of [p=>p,p=>[.8*p[0]+.2*p[1]+24,-.15*p[0]+.9*p[1]-12]]){
  const chart=mouthBankHeadChart(frame,project),knots=mandibularCurveKnots(frame,project,chart);
  for(let i=0;i<9;i++)assert.ok(Math.abs(knots[2*i]-knots[2*i+1])<1e-6);
 }
});
test('The shared lower arch has different near/far widths, with an ordered inverse lookup',()=>{
 const f=[384,500,120,0],project=([x,y])=>[x+24*((x-384)/120)**2,y],chart=mouthBankHeadChart(f,project),knots=mandibularCurveKnots(f,project,chart);
 const left=knots[8]-knots[2],right=knots[14]-knots[8];assert.ok(right>left*1.2);
 for(let i=0;i<9;i++){
  const q=project(fromFeaturePoint([knots[i*2+1],0],f)),x=chart.x[0]*q[0]+chart.x[1]*q[1]+chart.x[2];assert.ok(Math.abs(x-knots[i*2])<1e-6);
  if(i)assert.ok(knots[i*2]>knots[(i-1)*2]);
 }
});
test('An invalid or folded dental projection is rejected before shader upload',()=>{
 const chart={x:[1,0,0]};
 assert.throws(()=>mandibularCurveKnots(frame,()=>[0,0],chart),/Folded/);
 assert.throws(()=>mandibularCurveKnots(frame,()=>[NaN,0],chart),/Folded/);
 assert.throws(()=>mandibularCurveKnots(frame,p=>p,chart,new Float32Array(16)),/Nine/);
});
