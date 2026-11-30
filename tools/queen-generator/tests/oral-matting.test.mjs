import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanUpperOralRims} from '../lib/portrait-build/oral-clean.mjs';
function fixture(){
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,anchors:[{nodes:[{width:0,opening:0},{width:0,opening:1}],oralPartition:{splitY:.11}}]};
 const banks=[new Uint8Array(256*256*4),new Uint8Array(256*256*4)];
 const put=(x,y,p)=>banks[1].set(p,(y*256+x)*4);
 // A red photographed rim, a partly covered edge, then opaque warm enamel.
 put(100,170,[60,24,22,128]);put(100,171,[120,48,44,255]);
 put(100,172,[210,195,174,255]);put(100,173,[110,42,39,255]);
 // Same pigment in a rendered lip band and below the upper dental partition.
 put(100,40,[120,48,44,255]);put(100,220,[120,48,44,255]);
 // Dark cavity ends the edge run; tissue behind it must stay intact.
 put(101,170,[8,4,3,255]);put(101,171,[120,48,44,255]);
 return {bank,banks};
}
test('Upper oral cleanup removes the duplicated rim without changing enamel or deeper tissue',()=>{
 const {bank,banks}=fixture(),saved=banks.map(b=>b.slice()),r=cleanUpperOralRims(bank,banks);
 const at=(x,y)=>Array.from(r.banks[1].slice((y*256+x)*4,(y*256+x)*4+4));
 assert.equal(r.changedPixels,2);assert.deepEqual(at(100,170),[0,0,0,0]);assert.deepEqual(at(100,171),[0,0,0,0]);
 for(const [x,y]of[[100,172],[100,173],[100,40],[100,220],[101,170],[101,171]])assert.deepEqual(at(x,y),Array.from(banks[1].slice((y*256+x)*4,(y*256+x)*4+4)));
 assert.deepEqual(banks,saved);assert.equal(r.banks[0],banks[0]);
});
test('Upper oral cleanup keeps premultiplied partial coverage and leaves unsupported archives intact',()=>{
 const {bank,banks}=fixture();banks[1].set([58,45,41,128],(170*256+102)*4);
 const r=cleanUpperOralRims(bank,banks),k=(170*256+102)*4;
 assert.ok(r.banks[1][k+3]>0&&r.banks[1][k+3]<128);
 for(const b of r.banks)for(let i=0;i<b.length;i+=4)assert.ok(Math.max(b[i],b[i+1],b[i+2])<=b[i+3]);
 assert.equal(cleanUpperOralRims({...bank,version:1},banks).banks,banks);
 const noPartition={...bank,anchors:[{nodes:bank.anchors[0].nodes}]};assert.deepEqual(cleanUpperOralRims(noPartition,banks).banks,banks);
});
