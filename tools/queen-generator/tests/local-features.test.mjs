import test from 'node:test';
import assert from 'node:assert/strict';
import {featureFrame,toFeaturePoint,fromFeaturePoint,featureBounds,mapFeatureY} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';

const close=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
test('Native iris coordinates preserve angles and aspect ratio through a rotated eye frame',()=>{
 const source=featureFrame([[210,140],[270,160]],0,1),target=featureFrame([[312,219],[392,209]],0,1);
 const centre=[240,147],radius=9,transformed=[];
 for(const point of [[centre[0]+radius,centre[1]],[centre[0],centre[1]+radius],[centre[0]-radius,centre[1]]])transformed.push(fromFeaturePoint(toFeaturePoint(point,source),target));
 const c=fromFeaturePoint(toFeaturePoint(centre,source),target),lengths=transformed.map(p=>Math.hypot(p[0]-c[0],p[1]-c[1]));
 close(lengths[0],lengths[1]);close(lengths[1],lengths[2]);
 close((transformed[0][0]-c[0])*(transformed[1][0]-c[0])+(transformed[0][1]-c[1])*(transformed[1][1]-c[1]),0);
});
test('Eyelid tissue mapping stays monotone and continuous at both aperture boundaries',()=>{
 const live=[-.03,.04],source=[-.21,.08];let prior=-Infinity;
 for(let i=0;i<=1000;i++){const y=-.52+i*1.04/1000,mapped=mapFeatureY(y,live,source,-.52,.52);assert.ok(mapped>=prior);assert.ok(mapped>=-.52-1e-10&&mapped<=.52+1e-10);prior=mapped;}
 close(mapFeatureY(live[0],live,source,-.52,.52),source[0]);close(mapFeatureY(live[1],live,source,-.52,.52),source[1]);
 for(const boundary of live)close(mapFeatureY(boundary-1e-8,live,source,-.52,.52),mapFeatureY(boundary+1e-8,live,source,-.52,.52));
});
test('Eye visibility follows both lid edges rather than scaling the entire photograph',()=>{
 const eye=[[-.5,0],[-.25,-.2],[.25,-.2],[.5,0],[.25,.07],[-.25,.07]];
 assert.deepEqual(featureBounds(eye,0),[-.2,.07]);assert.deepEqual(featureBounds(eye,.7),[0,0]);
 const closed=eye.map(([x,y])=>[x,y*.05]);const half=eye.map(([x,y],i)=>[x,(y+closed[i][1])/2]);
 const a=featureBounds(eye,0),b=featureBounds(half,0),c=featureBounds(closed,0);assert.ok(a[1]-a[0]>b[1]-b[0]&&b[1]-b[0]>c[1]-c[0]);
});
test('Unobservable corners and inverted support intervals are rejected',()=>{
 assert.throws(()=>featureFrame([[1,1],[1,1]],0,1),/observable/);
 assert.throws(()=>mapFeatureY(0,[.1,-.1],[-.2,.2],-.5,.5),/Ordered/);
 assert.throws(()=>mapFeatureY(0,[-.2,.2],[-.6,.2],-.5,.5),/Ordered/);
});

import {readFile} from 'node:fs/promises';
import {compileLocalFeatures} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {validateExpressionManifest,compileExpressionTracks} from '../../../packages/queen-client/src/head/nodal2d/expression-tracks.mjs';
const manifest=JSON.parse(await readFile(new URL('./fixtures/expression-v3-manifest.json',import.meta.url),'utf8'));
test('V3 covers simultaneous expressions continuously through the entire observed head fan',()=>{
 const plan=compileLocalFeatures({manifest});assert.equal(plan.routes.size,10);assert.ok(plan.certificate.minimumEyeMouthGap>28);
 for(let i=0;i<=100;i++){
  const yaw=.6*Math.sin(i*.13),pitch=.35*Math.cos(i*.19),jawOpen=(1+Math.sin(i*.4))/2,blink=(1+Math.cos(i*.7))/2;
  const selected=plan.select({yaw,pitch,jawOpen,blink});assert.ok(selected.count>=1&&selected.count<=3);let sum=0;
  for(let k=0;k<selected.count;k++){sum+=selected.weights[k];for(const channel of ['jawOpen','blink'])assert.ok(plan.routes.has(selected.fields[k]+':'+channel));}
  close(sum,1);
 }
 assert.throws(()=>plan.select({yaw:.8,pitch:.8,jawOpen:.5,blink:.5}));
 assert.throws(()=>plan.select({yaw:0,pitch:0,jawOpen:.5,blink:NaN}));
 assert.throws(()=>plan.select({yaw:0,pitch:0,jawOpen:.5,blink:.5,gaze:0}));
});
test('V3 cannot silently fall back to the old anchored expression contract',()=>{
 assert.equal(validateExpressionManifest(manifest).chunkCount,17);
 assert.throws(()=>compileExpressionTracks(manifest),/independent channel routing/);
 const partial=structuredClone(manifest);partial.tracks.pop();assert.throws(()=>validateExpressionManifest(partial));
 const bad=structuredClone(manifest);bad.features[0].polygons[0].from[0][0]=16385;assert.throws(()=>validateExpressionManifest(bad),/Q14/);
 const mixed=structuredClone(manifest);mixed.meshes=[];assert.throws(()=>validateExpressionManifest(mixed),/Unknown or missing/);
});
test('Independent channels are refused when a malformed avatar makes the mouth overlap the eyes',()=>{
 const m=structuredClone(manifest);
 for(let i=0;i<m.tracks.length;i++)if(m.tracks[i].channel==='jawOpen')for(const p of m.features[i].polygons)for(const end of ['from','to'])for(const v of p[end])v[1]-=3000;
 assert.throws(()=>compileLocalFeatures({manifest:m}),/supports overlap/);
});
