import test from 'node:test';import assert from 'node:assert/strict';
import {clearTongueBackdrop,shadeUpperTongueRemnant} from '../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';
import {observedUpperTissueBoundary} from '../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
const bank={oralOrigin:-.25,anchors:[{oralPartition:{splitY:.106}}]};
test('Upper pink remnant recedes below crowns without tinting enamel, lips, alpha or source',()=>{
 const source=new Uint8Array(256*256*4);
 for(let x=55;x<200;x++)for(let y=170;y<205;y++){
  const tooth=y>=178&&y<=190+(x%5===0?1:0);
  source.set(tooth?[164,150,136,255]:[116,51,52,255],(y*256+x)*4);
 }
 source.set([182,84,92,255],(77*256+130)*4);const copy=source.slice();
 const {pixels,changedPixels}=shadeUpperTongueRemnant(bank,source,observedUpperTissueBoundary(bank,source));
 assert.ok(changedPixels>300);assert.deepEqual(source,copy);
 for(let x=0;x<256;x++)for(let y=0;y<256;y++){
  const k=(y*256+x)*4;assert.equal(pixels[k+3],source[k+3]);
  if(y<178||y>201||source[k+1]>65)assert.deepEqual(pixels.slice(k,k+4),source.slice(k,k+4));
 }
 const center=(196*256+128)*4;assert.ok(pixels[center]<source[center]*.3);
 assert.equal(shadeUpperTongueRemnant({},source).pixels,source);
});
test('Lower gap follows uneven crowns without leaving an opaque black ramp or erasing enamel',()=>{
 const source=new Uint8Array(256*256*4);const edge=x=>189+Math.floor((x-70)/12)%4;
 for(let x=70;x<190;x++)for(let y=180;y<210;y++)source.set(y<edge(x)?[28,14,13,255]:[148,138,126,255],(y*256+x)*4);
 const {pixels}=clearTongueBackdrop(source);
 for(let x=85;x<170;x++){
  assert.equal(pixels[((edge(x)-1)*256+x)*4+3],0);
  for(let y=edge(x);y<210;y++)assert.deepEqual(pixels.slice((y*256+x)*4,(y*256+x)*4+4),source.slice((y*256+x)*4,(y*256+x)*4+4));
 }
});
