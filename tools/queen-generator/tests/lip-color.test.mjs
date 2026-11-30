import test from 'node:test';import assert from 'node:assert/strict';
import{calibrateLipColors}from'../lib/portrait-build/lip-color.mjs';
const bank={version:2,anchors:[{nodes:[{opening:0,width:0},{opening:1,width:0}]}]};
function tile(upper,lower){const p=new Uint8Array(256*256*4);for(let y=0;y<256;y++)for(let x=0;x<256;x++){const i=(y*256+x)*4,c=y<64?upper:y<128?lower:[32,18,14],detail=(x+y)%2?1:-1;p.set([...c.map(v=>v+detail),255],i);}return p;}
test('Lip colour returns neutral unchanged and aligns open lip tint without changing oral pixels or input textures',()=>{
 const a=tile([134,79,71],[167,96,94]),b=tile([153,94,84],[176,99,99]),original=b.slice(),r=calibrateLipColors(bank,[a,b]);
 assert.equal(r.banks[0],a);assert.deepEqual(b,original);assert.deepEqual(r.banks[1].subarray(128*256*4),b.subarray(128*256*4));
 for(const [y,expected]of[[32,[134,79,71]],[96,[167,96,94]]])for(let c=0;c<3;c++){
  const left=r.banks[1][(y*256+100)*4+c],right=r.banks[1][(y*256+101)*4+c];
  assert.ok(Math.abs((left+right)/2-expected[c])<=.5);assert.ok(left!==right,'fine photographic contrast remains');
 }
 for(let i=3;i<b.length;i+=4)assert.equal(r.banks[1][i],b[i]);
});
test('Lip correction stays bounded and preserves premultiplied transparent edges',()=>{
 const a=tile([130,80,75],[170,95,95]),b=tile([20,20,20],[240,240,240]);b.set([20,10,5,24],0);
 const r=calibrateLipColors(bank,[a,b]);
 assert.ok(r.diagnostics.records[1].gains.flat().every(v=>v>=.7&&v<=1.3));
 for(let i=0;i<r.banks[1].length;i+=4)for(let c=0;c<3;c++)assert.ok(r.banks[1][i+c]<=r.banks[1][i+3]);
 assert.equal(r.banks[1][3],24);
});
test('Legacy banks remain unchanged and missing colour support fails explicitly',()=>{
 const a=[new Uint8Array(10)];assert.equal(calibrateLipColors({version:1},a).banks,a);
 assert.throws(()=>calibrateLipColors(bank,a),/bank/);
 assert.throws(()=>calibrateLipColors(bank,[new Uint8Array(256*256*4)]),/samples/);
});
