import test from 'node:test';
import assert from 'node:assert/strict';
import {measureMouthBankUpperVisibility,mouthBankUpperVisibility} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-visibility.mjs';

function fixture(){
 const tiles=Array.from({length:9},()=>new Uint8Array(256*256*4));
 const anchor={index:0,oralPartition:{splitY:.10,lowerY:.22},oralFallbackRgb:[.05,.05,.05],nodes:[-1,0,1].flatMap(width=>[0,.5,1].map(opening=>({width,opening})))};
 for(let y=150;y<190;y++)for(let x=95;x<160;x++){
  const i=(y*256+x)*4;
  tiles[5].set([200,200,200,255],i);
  tiles[2].set([60,60,60,255],i);
  tiles[8].set([240,240,240,255],i);
 }
 return{bank:{version:2,oralOrigin:-.25,oralDepth:.65,anchors:[anchor]},tiles};
}
test('Observed dark pursing attenuates fixed teeth while the neutral is exact and wide never whitens',()=>{
 const f=fixture(),[r]=measureMouthBankUpperVisibility(f.bank,f.tiles);
 assert.ok(r.samples>100);assert.equal(r.factors[1],1);assert.equal(r.factors[2],1);
 assert.ok(Math.abs(r.factors[0]-(60/255-.05)/(200/255-.05))<1e-12);
 const before=f.tiles.map(t=>t.slice());measureMouthBankUpperVisibility(f.bank,f.tiles);assert.deepEqual(f.tiles,before);
});
test('Invisible oral pixels contribute only the dark cavity, regardless of RGB outside coverage',()=>{
 const f=fixture();f.tiles[2].fill(0);const [r]=measureMouthBankUpperVisibility(f.bank,f.tiles);assert.equal(r.factors[0],0);
 assert.equal(r.factors[1],1);
});
test('Widening cannot turn fixed enamel into cavity color when the wide lip photograph shifts',()=>{
 const f=fixture();f.tiles[8].fill(0);
 const [r]=measureMouthBankUpperVisibility(f.bank,f.tiles);
 assert.ok(r.samples>100);assert.equal(r.factors[2],1);
 for(const width of [0,.25,.5,.8,1])assert.equal(mouthBankUpperVisibility(r.factors,width),1);
 assert.ok(r.factors[0]<.5,'Observed narrow pursing remains independently attenuated');
});
test('Legacy, unpartitioned or unobservable banks do not invent a visibility correction',()=>{
 const f=fixture();assert.deepEqual(measureMouthBankUpperVisibility({...f.bank,version:1},f.tiles)[0].factors,[1,1,1]);
 delete f.bank.anchors[0].oralPartition;assert.deepEqual(measureMouthBankUpperVisibility(f.bank,f.tiles)[0].factors,[1,1,1]);
 const g=fixture();g.tiles[5].fill(0);assert.deepEqual(measureMouthBankUpperVisibility(g.bank,g.tiles)[0].factors,[1,1,1]);
});
test('Width visibility is bounded, continuous, and reaches the measured endpoints',()=>{
 const factors=[.12,1,.92];for(const [w,expected]of[[-2,.12],[-1,.12],[-.5,.56],[0,1],[.5,.96],[1,.92],[2,.92]])assert.ok(Math.abs(mouthBankUpperVisibility(factors,w)-expected)<1e-12);
 assert.ok(Math.abs(mouthBankUpperVisibility(factors,-1e-8)-mouthBankUpperVisibility(factors,1e-8))<1e-8);
 assert.throws(()=>mouthBankUpperVisibility(factors,NaN));assert.throws(()=>mouthBankUpperVisibility([0,2,1],0));
});
