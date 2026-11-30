import test from 'node:test';import assert from 'node:assert/strict';
import{splitHairStrands}from'../../../packages/queen-client/src/head/stable-appearance/hair-strands.mjs';
const W=19,H=17,pixels=new Uint8Array(W*H*4),rim=new Uint8Array(W*H);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){
 const i=y*W+x,a=Math.max(0,Math.min(255,Math.round((6-Math.abs(x-9))*(y%3===0?55:75))));pixels.set([Math.round(a*.18),Math.round(a*.13),Math.round(a*.10),a],i*4);rim[i]=y<9?255:0;
}
test('Photographic strand splitting preserves input and recomposes premultiplied source colour and alpha',()=>{
 const original=pixels.slice(),r=splitHairStrands(pixels,rim,W,H);assert.deepEqual(pixels,original);assert.ok(r.diagnostics.changedPixels>0);
 for(let i=0;i<W*H;i++)for(let c=0;c<4;c++)assert.ok(Math.abs(r.strands[i*4+c]+r.body[i*4+c]*(1-r.strands[i*4+3]/255)-pixels[i*4+c])<=1.5);
});
test('Strands cannot invent opaque pixels outside observed hairs or alter unsupported material',()=>{
 const r=splitHairStrands(pixels,rim,W,H);
 for(let i=0;i<W*H;i++){
  if(!pixels[i*4+3]||!rim[i]){assert.deepEqual(r.body.slice(i*4,i*4+4),pixels.slice(i*4,i*4+4));assert.ok(r.strands.slice(i*4,i*4+4).every(x=>x===0));}
  for(const layer of[r.body,r.strands])for(let c=0;c<3;c++)assert.ok(layer[i*4+c]<=layer[i*4+3]);
 }
});
test('Layered opacity keeps the original continuous fade at the frontal crossing',()=>{
 const {body,strands}=splitHairStrands(pixels,rim,W,H);
 for(const opacity of[0,.00001,.01,.1,.5,.9,1])for(let i=0;i<W*H;i++){
  const b=body[i*4+3]/255,factor=(1-b)/Math.max(.00001,1-b*opacity),s=strands[i*4+3]/255*opacity*factor;
  assert.ok(s>=0&&s<=1);
  for(let c=0;c<4;c++){const out=strands[i*4+c]*opacity*factor+body[i*4+c]*opacity*(1-s);assert.ok(Math.abs(out-pixels[i*4+c]*opacity)<=1.5);}
 }
});
test('An opaque interior remains intact while only its photographed boundary separates',()=>{
 const p=new Uint8Array(15*15*4),m=new Uint8Array(15*15).fill(255);
 for(let y=2;y<13;y++)for(let x=2;x<13;x++)p.set([32,26,23,255],(y*15+x)*4);
 const r=splitHairStrands(p,m,15,15),i=(7*15+7)*4;assert.deepEqual(r.body.slice(i,i+4),p.slice(i,i+4));assert.ok(r.strands.slice(i,i+4).every(v=>v===0));
 assert.throws(()=>splitHairStrands(p,m,14,15),RangeError);assert.throws(()=>splitHairStrands(p,m,-1,15),RangeError);
});
