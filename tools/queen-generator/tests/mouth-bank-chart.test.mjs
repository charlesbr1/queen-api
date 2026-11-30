import test from 'node:test';
import assert from 'node:assert/strict';
import {mouthBankChartKnots} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-chart.mjs';

const reference=[[-.5,0],[-.2,.02],[0,.03],[.2,.02],[.5,0],[.2,.04],[0,.05],[-.2,.04]];
const flatten=points=>Float32Array.from(points.flat());
function inverseX(x,knots){
  const segments=Array.from({length:4},(_,i)=>Array.from(knots.slice(i*2,i*2+4)));
  const [ax,ay,bx,by]=segments.find(([, ,bx])=>x<=bx)??segments.at(-1);
  return ay+(by-ay)*(x-ax)/(bx-ax);
}

test('mouth texture addresses survive translated and foreshortened geometry',()=>{
  for(const scale of [.55,.9,1,1.4])for(const offset of [-.3,0,.25]){
    const projected=reference.map(([x,y])=>[x*scale+offset,y]);
    const knots=mouthBankChartKnots(reference,flatten(projected));
    // Include the outer vermilion beyond the two oral corners: the terminal
    // segment must extrapolate continuously, without pinning all pixels there.
    for(let i=0;i<=130;i++){
      const x=-.65+i*.01;
      assert.ok(Math.abs(inverseX(x*scale+offset,knots)-x)<2e-7);
    }
  }
});

test('opposite upper and lower lip shear leaves the shared cavity address fixed',()=>{
  const projected=reference.map(p=>[...p]);
  for(const [upper,lower] of [[1,7],[2,6],[3,5]]){
    projected[upper][0]-=.035;projected[lower][0]+=.035;
  }
  const knots=mouthBankChartKnots(reference,flatten(projected));
  for(const x of [-.5,-.35,-.2,0,.2,.35,.5]){
    assert.ok(Math.abs(inverseX(x,knots)-x)<1e-7);
  }
});

test('strong asymmetric perspective retains continuous increasing chart addresses',()=>{
  const native=[[-.5,0],[-.330573,-.0327],[-.208284,-.0303],[.075959,-.0371],
    [.5,0],[.081305,-.0227],[-.195016,-.0194],[-.311386,-.0292]];
  const knots=mouthBankChartKnots(reference,flatten(native));
  let previous=-Infinity;
  for(let i=0;i<=1300;i++){
    const x=-.65+i*.001,value=inverseX(x,knots);
    assert.ok(Number.isFinite(value)&&value>previous);previous=value;
  }
  for(let i=1;i<4;i++){
    const x=knots[i*2];
    assert.ok(Math.abs(inverseX(x-1e-7,knots)-inverseX(x+1e-7,knots))<1e-6);
  }
});

test('a folded, collapsed or nonfinite mouth chart fails before GPU sampling',()=>{
  for(const value of [-.6,-.5,NaN,Infinity]){
    const projected=reference.map(p=>[...p]);
    projected[1][0]=value;projected[7][0]=value;
    assert.throws(()=>mouthBankChartKnots(reference,flatten(projected)),RangeError);
  }
  const foldedReference=reference.map(p=>[...p]);
  foldedReference[1][0]=foldedReference[7][0]=-.6;
  assert.throws(()=>mouthBankChartKnots(foldedReference,flatten(reference)),RangeError);
});

test('the chart can reuse a preallocated uniform buffer and validates its sizes',()=>{
  const out=new Float32Array(10);
  assert.equal(mouthBankChartKnots(reference,flatten(reference),out),out);
  assert.throws(()=>mouthBankChartKnots(reference.slice(1),flatten(reference)),RangeError);
  assert.throws(()=>mouthBankChartKnots(reference,new Float32Array(15)),RangeError);
  assert.throws(()=>mouthBankChartKnots(reference,flatten(reference),new Float32Array(9)),RangeError);
});
