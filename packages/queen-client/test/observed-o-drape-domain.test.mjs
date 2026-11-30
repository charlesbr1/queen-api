import test from 'node:test';
import assert from 'node:assert/strict';
import {observedODrapeKnots} from '../src/head/stable-appearance/observed-oral-calibration.mjs';
import {innerBoundsPchip} from '../src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {pchipSample,pchipSlopes} from '../src/head/stable-appearance/mouth-bank-lower-lip.mjs';
import {ORIGINAL_MOUTH_BANK_FRAGMENT_SOURCE} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
const xs=[0,.1,.2,.3,.4,.45,.5];
const data={oUpperContours:[0,.5,1].map(opening=>({opening,x:xs,upperHalfIOD:xs.map(x=>.03*(1-x/.5))}))};
const knots=()=>{const y=[0,.01,.02,.015,.008,.003,0],m=pchipSlopes(xs,y,0,0);return Float32Array.from(xs.flatMap((x,i)=>[x,y[i],m[i]]));};
const live=Float32Array.from([-.5358014106750488,.023217184469103813,-.17565755546092987,.06523151695728302,.0461408868432045,.09749264270067215,.23522205650806427,.07570028305053711,.4736476540565491,.024434687569737434,.23522202670574188,.07570033520460129,.0461408905684948,.09749270975589752,-.17565754055976868,.0652315691113472]);
function sample(k,x){const a=[],v=[],m=[];for(let i=0;i<7;i++){a.push(k[3*i]);v.push(k[3*i+1]);m.push(k[3*i+2]);}return pchipSample(a,v,m,Math.abs(x));}
test('temporal49 rejects the former nominal query, but material knots remain inside both observed sides',()=>{
 assert.throws(()=>innerBoundsPchip(live,.5),/Unobservable inner mouth contour/);
 const before=Array.from(live),k=observedODrapeKnots(knots(),data,.0004025920754046064,-.8618222265216793,1.372,live,.00004486619176624629);
 assert.equal(k[18],live[8]);assert.equal(k[19],0);assert.equal(k[20],0);
 assert.ok(Array.from(k).every(Number.isFinite));
 for(let i=0;i<6;i++){assert.doesNotThrow(()=>innerBoundsPchip(live,k[3*i]));assert.doesNotThrow(()=>innerBoundsPchip(live,-k[3*i]));}
 assert.deepEqual(Array.from(live),before);
});
test('the supported drape reaches zero with zero derivative at the actual commissure, without extrapolation',()=>{
 const k=observedODrapeKnots(knots(),data,.5,-1,1,live,.5),r=k[18];
 for(const x of [r,r+1e-8,.5,.6])assert.equal(sample(k,x),0);
 const h=1e-7;assert.ok(sample(k,r-h)/h<1e-5);
 assert.match(ORIGINAL_MOUTH_BANK_FRAGMENT_SOURCE,/x>=upperLipBendKnots\[6\]\.x/);
});
test('material support varies continuously when O gain becomes zero',()=>{
 const a=observedODrapeKnots(knots(),data,.5,0,1,live,.5),b=observedODrapeKnots(knots(),data,.5,-1e-8,1,live,.5);
 for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<1e-12);
 const closed=observedODrapeKnots(Float32Array.from(xs.flatMap(x=>[x,0,0])),data,0,-1,1,live,0);
 for(let i=0;i<7;i++){assert.equal(closed[3*i+1],0);assert.equal(closed[3*i+2],0);}
});
