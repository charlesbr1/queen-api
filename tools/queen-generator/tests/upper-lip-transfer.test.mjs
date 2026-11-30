import test from 'node:test';
import assert from 'node:assert/strict';
import {measureUpperLipTransfer} from '../lib/portrait-build/calibrate-rig.mjs';

// A known 10px vermilion band, with a separate 100px mouth / 160px eye scale.
// Source photographs may be translated, rolled or resized independently.
function fixture({scale=1,angle=0,dx=0,dy=0}={}){
  const map=([x,y])=>[dx+scale*(x*Math.cos(angle)-y*Math.sin(angle)),dy+scale*(x*Math.sin(angle)+y*Math.cos(angle))];
  const outer=[[-50,0],...Array.from({length:9},(_,i)=>[-40+i*10,-20]),[50,0],...Array.from({length:9},(_,i)=>[40-i*10,20])];
  const vision={outerLips:Array.from({length:14},()=>[0,0]),innerLips:[[-25,-10],[0,-10],[25,-10],[25,10],[0,10],[-25,10]]};
  vision.outerLips[13]=[-50,0];vision.outerLips[7]=[50,0];
  const landmarks=Array.from({length:478},()=>[0,0,0]);
  for(const [index,point] of [[33,[-100,-100]],[133,[-60,-100]],[362,[60,-100]],[263,[100,-100]],[468,[-80,-100]],[473,[80,-100]]])landmarks[index]=[...map(point).map(v=>v/768),0];
  const rows=[0,.5,1].map(opening=>({id:'opening-'+opening,opening,width:0,reference:opening===0,rgb:{sha256:'a'.repeat(64)},landmarks,
    vision:{regions:Object.fromEntries(Object.entries(vision).map(([key,points])=>[key,points.map(map)]))},mouth:{outer20:{points:outer.map(map)}}}));
  // The projected band is 3px too thin halfway, 6px too thick at full opening.
  const sample=({opening})=>({iod:160,length:100,contourDomain:[-.5,.5],bounds:()=>[-.1+(opening===.5?-.03:opening===1?.06:0),.1],
    projectOutline:()=>outer.map(p=>p.map(v=>v/100)),nativeApertureSupport:{saturated:opening===1,requiredIncreaseIOD:opening===1?.25:.1,availableIncreaseIOD:.2}});
  return {rows,sample};
}

test('transfer diagnosis retains opposite half/full errors and directs only resolved aperture deficits to acquisition',()=>{
  const {rows,sample}=fixture(),report=measureUpperLipTransfer(rows,sample);
  const [rest,half,full]=report.rows.map(row=>({...row,centre:row.samples.find(p=>p.x===0)}));
  assert.equal(rest.requiresVisualReview,false);
  assert.ok(Math.abs(half.centre.observedPixels-10)<1e-10);
  assert.ok(Math.abs(half.centre.differencePixels+3)<1e-10);
  assert.ok(Math.abs(full.centre.differencePixels-6)<1e-10);
  assert.equal(half.nextAction,'inspect-lip-measurement-and-transfer');
  assert.equal(full.nextAction,'acquire-larger-native-mouth-opening');
  assert.equal(report.finalRenderMeasured,false);assert.equal(report.visualAccepted,false);
});

test('source frame changes preserve anatomical transfer measurements and do not alter input evidence',()=>{
  const base=fixture(),reference=measureUpperLipTransfer(base.rows,base.sample);
  for(const transform of [{scale:1,angle:.2,dx:440,dy:500},{scale:1.6,angle:-.15,dx:370,dy:480}]){
    const {rows,sample}=fixture(transform),before=JSON.stringify(rows),result=measureUpperLipTransfer(rows,sample);
    for(let i=0;i<result.rows.length;i++)for(let j=0;j<result.rows[i].samples.length;j++){
      for(const key of ['observedPixels','projectedInSourcePixels','differencePixels'])
        // V1 feature frames deliberately store Float32 coordinates.
        assert.ok(Math.abs(result.rows[i].samples[j][key]/transform.scale-reference.rows[i].samples[j][key])<2**-14);
    }
    assert.equal(JSON.stringify(rows),before);
  }
});

test('missing or unusable source scales cannot produce a reassuring transfer report',()=>{
  const {rows,sample}=fixture();
  assert.throws(()=>measureUpperLipTransfer(rows.slice(1),sample),/neutral lip reference/);
  for(const id of [33,133,263,362])rows[1].landmarks[id]=[.5,.5,0];
  assert.throws(()=>measureUpperLipTransfer(rows,sample),/observable|canthal|Feature corners/i);
});

test('moving the irises cannot change lip transfer or acquisition evidence',()=>{
  const {rows,sample}=fixture(),before=measureUpperLipTransfer(rows,sample);
  for(const row of rows){row.landmarks[468][0]-=.04;row.landmarks[473][0]+=.02;row.landmarks[468][1]+=.02;}
  assert.deepEqual(measureUpperLipTransfer(rows,sample),before);
});


test('Q14-sized saturation and unresolved two-pixel differences do not prescribe another photograph',()=>{
  const {rows,sample}=fixture();
  for(const deficit of [0,.004,1.999,2]){
    const report=measureUpperLipTransfer(rows,pose=>({...sample(pose),nativeApertureSupport:{
      saturated:true,requiredIncreaseIOD:.2+deficit/160,availableIncreaseIOD:.2}}));
    const full=report.rows.at(-1);
    assert.equal(full.nativeApertureSupport.saturated,true,'Raw clamp evidence stays intact');
    assert.equal(full.acquisitionEvidence.acquisitionRequired,false);
    assert.equal(full.acquisitionEvidence.admissionChanged,false);
    assert.equal(full.nextAction,'inspect-lip-measurement-and-transfer');
    assert.equal(full.requiresVisualReview,true,'A non-acquisition diagnosis is not visual acceptance');
  }
  const report=measureUpperLipTransfer(rows,pose=>({...sample(pose),nativeApertureSupport:{
    saturated:true,requiredIncreaseIOD:.2+2.001/160,availableIncreaseIOD:.2}}));
  assert.equal(report.rows.at(-1).nextAction,'acquire-larger-native-mouth-opening');
});

test('unbound or nonfinite aperture support cannot suppress an acquisition diagnosis',()=>{
  const {rows,sample}=fixture();
  for(const support of [{saturated:true},{requiredIncreaseIOD:NaN,availableIncreaseIOD:.2},{requiredIncreaseIOD:.2,availableIncreaseIOD:0}])
    assert.throws(()=>measureUpperLipTransfer(rows,pose=>({...sample(pose),nativeApertureSupport:support})),/Unmeasurable native aperture support/);
});

test('narrow physical domain reports unavailable samples without extrapolation or acceptance',()=>{
  const {rows,sample}=fixture(),queries=[];
  const result=measureUpperLipTransfer(rows,pose=>({...sample(pose),contourDomain:[-.296,.37],bounds:x=>{
    assert.ok(x>=-.296&&x<=.37);queries.push(x);return sample(pose).bounds(x);
  }}));
  for(const row of result.rows){
    assert.deepEqual(row.unobservedAbscissae,[-.3]);
    assert.equal(row.samples.length,6);
    assert.equal(row.requiresVisualReview,true);
    assert.ok(row.samples.some(s=>s.x===0));
  }
  assert.equal(queries.length,18);
  assert.equal(result.visualAccepted,false);
});

test('invalid domains and failures inside the observed domain remain fatal',()=>{
  const {rows,sample}=fixture();
  for(const domain of [undefined,[.1,.2],[-.2,NaN]])assert.throws(()=>measureUpperLipTransfer(rows,p=>({...sample(p),contourDomain:domain})),/transfer domain/);
  assert.throws(()=>measureUpperLipTransfer(rows,p=>({...sample(p),bounds:()=>{throw Error('folded branch');}})),/folded branch/);
});
