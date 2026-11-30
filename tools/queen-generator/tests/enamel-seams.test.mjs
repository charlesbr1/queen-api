import test from 'node:test';import assert from 'node:assert/strict';
import{completeUpperEnamel}from '../lib/portrait-build/upper-enamel.mjs';
function fixture(shadow=true){
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,anchors:[{nodes:[{width:0,opening:0},{width:0,opening:1}],oralPartition:{splitY:.11}}]};
 const banks=[new Uint8Array(256*256*4),new Uint8Array(256*256*4)];
 for(let x=90;x<160;x++)for(let y=172;y<=193;y++){
  if(x===124||x===125)continue;
  const rgb=shadow&&y<=175?[145,135,120]:x<125?[185,175,160]:[195,180,160];
  banks[1].set([...rgb,255],(y*256+x)*4);
 }
 banks[1].set([230,220,210,255],(174*256+110)*4);
 banks[1].set([130,60,55,255],(50*256+100)*4);banks[1].set([80,25,22,255],(210*256+100)*4);
 return {bank,banks};
}
const pixel=(b,x,y)=>Array.from(b.slice((y*256+x)*4,(y*256+x)*4+4));
test('Residual source-contact valleys are filled with local enamel rather than a uniform white band',()=>{
 const {bank,banks}=fixture(),before=banks.map(b=>b.slice());
 const old=completeUpperEnamel(bank,banks).banks[1],now=completeUpperEnamel(bank,banks,{removeContactSeam:true}).banks[1];
 assert.ok(pixel(now,100,174)[1]>pixel(old,100,174)[1]+15);
 assert.deepEqual(pixel(now,100,174),[185,175,160,255]);
 assert.deepEqual(pixel(now,145,174),[195,180,160,255]);
 assert.deepEqual(banks,before);
});
test('Seam removal preserves highlights, gaps, native crown edges, continued tops, lips and alpha',()=>{
 const {bank,banks}=fixture(),old=completeUpperEnamel(bank,banks).banks[1],result=completeUpperEnamel(bank,banks,{removeContactSeam:true}),now=result.banks[1];
 assert.deepEqual(pixel(now,110,174),pixel(old,110,174));
 for(let x=0;x<256;x++)for(let y=0;y<256;y++){
  const k=(y*256+x)*4;
  assert.equal(now[k+3],old[k+3]);assert.ok(Math.max(now[k],now[k+1],now[k+2])<=now[k+3]);
  if(y<=170||y>=179||x===124||x===125)assert.deepEqual(pixel(now,x,y),pixel(old,x,y));
 }
 let n=0;for(let k=0;k<now.length;k+=4)if([0,1,2,3].some(c=>now[k+c]!==banks[1][k+c]))n++;
 assert.equal(result.changedPixels,n);assert.equal(result.banks[0],banks[0]);
});
test('An enamel column without a contact valley is not recoloured',()=>{
 const {bank,banks}=fixture(false);banks[1].set([185,175,160,255],(174*256+110)*4);
 assert.deepEqual(completeUpperEnamel(bank,banks,{removeContactSeam:true}).banks,completeUpperEnamel(bank,banks).banks);
 assert.deepEqual(completeUpperEnamel({...bank,version:1},banks,{removeContactSeam:true}),{banks,changedPixels:0});
});
