import test from 'node:test';import assert from 'node:assert/strict';
import {canthalOralChart} from '../src/head/stable-appearance/canthal-oral-chart.mjs';
import {fromFeaturePoint,toFeaturePoint} from '../src/head/nodal2d/local-features.mjs';

test('one canthal similarity carries every rigid oral point and preserves the exact frontal chart',()=>{
 const referenceFrame=[380,520,120,2],referenceCanthalFrame=[380,340,160,3],currentCanthalFrame=[370,345,140,12],baseline={x:[1/120,0,-380/120],y:[0,1/120,-520/120]},args={referenceFrame,referenceCanthalFrame,currentCanthalFrame,baseline};
 assert.equal(canthalOralChart({...args,angularMass:0}).chart,baseline);
 const {chart}=canthalOralChart({...args,angularMass:1}),apply=p=>[chart.x,chart.y].map(row=>row[0]*p[0]+row[1]*p[1]+row[2]),points=[[-.4,-.1],[.3,.12],[0,.4]];
 for(const p of points){const screen=fromFeaturePoint(toFeaturePoint(fromFeaturePoint(p,referenceFrame),referenceCanthalFrame),currentCanthalFrame);assert.ok(Math.hypot(...apply(screen).map((v,i)=>v-p[i]))<1e-12);}
 const before=structuredClone(args),half=canthalOralChart({...args,angularMass:.5}).chart;assert.deepEqual(args,before);
 for(const key of ['x','y'])half[key].forEach((v,i)=>assert.equal(v,baseline[key][i]+.5*(chart[key][i]-baseline[key][i])));
 for(const angularMass of [-.01,1.01,NaN])assert.throws(()=>canthalOralChart({...args,angularMass}));
});
