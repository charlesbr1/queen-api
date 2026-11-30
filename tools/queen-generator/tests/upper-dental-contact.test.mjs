import test from'node:test';import assert from'node:assert/strict';
import {continueObservedContacts}from'../lib/portrait-build/upper-observed-contacts.mjs';
const k=(x,y)=>(y*256+x)*4;
function fixture(){
 const observed=new Uint8Array(256*256*4),prepared=observed.slice();
 for(const x of[89,90,94,95])for(let y=164;y<174;y++)observed.set([175,160,140,255],k(x,y));
 for(let x=91;x<=93;x++)for(let y=165;y<169;y++)observed.set([105+x%3,90,75,255],k(x,y));
 prepared.set(observed);for(const x of[89,90,94,95])for(let y=150;y<164;y++)prepared.set([175,160,140,255],k(x,y));
 return {observed,prepared,bank:{oralOrigin:-.25,oralDepth:.65,anchors:[{oralPartition:{splitY:.11}}]}};
}
test('An observed short dark enamel contact is continued with its own shade, only above photographed crown bodies',()=>{
 const {observed,prepared,bank}=fixture(),o=observed.slice(),p=prepared.slice(),r=continueObservedContacts(bank,observed,prepared,[89,95]);
 assert.equal(r.contacts.length,1);assert.ok(r.contacts[0].applied);assert.ok(r.contacts[0].changedPixels>0);assert.deepEqual(observed,o);assert.deepEqual(prepared,p);
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){
  const a=prepared.subarray(k(x,y),k(x,y)+4),b=r.pixels.subarray(k(x,y),k(x,y)+4);
  if(x<91||x>93||y>=164||y<147)assert.deepEqual(a,b);
  if(y>=152&&y<164&&x>=91&&x<=93)assert.deepEqual([...b],[105+x%3,90,75,255]);
  assert.ok(b[3]>=a[3]);assert.ok(Math.max(...b.slice(0,3))<=b[3]);
 }
});
test('True cavities, isolated bright texels and intervals with no shared vertical evidence are not filled',()=>{
 for(const kind of['cavity','speck','disjoint']){
  const {observed,prepared,bank}=fixture();
  for(let x=91;x<=93;x++)for(let y=164;y<174;y++)observed.set([14,8,6,255],k(x,y));
  if(kind==='speck')for(let x=91;x<=93;x++)observed.set([190,180,160,255],k(x,166));
  if(kind==='disjoint'){for(let x=94;x<=95;x++)for(let y=164;y<174;y++)observed.fill(0,k(x,y),k(x,y)+4);for(let x=94;x<=95;x++)for(let y=190;y<200;y++)observed.set([175,160,140,255],k(x,y));}
  const r=continueObservedContacts(bank,observed,prepared,[89,95]);assert.deepEqual(r.pixels,prepared,kind);
 }
});
test('Already opaque texture remains byte exact and invalid inputs reject before mutation',()=>{
 const {observed,prepared,bank}=fixture();for(let x=91;x<=93;x++)for(let y=147;y<164;y++)prepared.set([20,15,11,255],k(x,y));
 assert.deepEqual(continueObservedContacts(bank,observed,prepared,[89,95]).pixels,prepared);
 assert.throws(()=>continueObservedContacts(bank,observed,prepared,[95,89]),/Invalid/);assert.throws(()=>continueObservedContacts(bank,[],prepared,[89,95]),/Expected/);
});

import {completeUpperLaterals} from '../../../packages/queen-client/src/head/stable-appearance/upper-dentition.mjs';
import {observedUpperTissueBoundary} from '../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
import {shadeUpperTongueRemnant} from '../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';
test('Posterior contacts preserve notches and carry an independently measured tissue boundary',()=>{
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,anchors:[{nodes:[{width:0,opening:0},{width:0,opening:1}],oralPartition:{splitY:.11}}]},banks=[new Uint8Array(256*256*4),new Uint8Array(256*256*4)];
 for(let x=75;x<=185;x++)for(let y=164;y<=190;y++)banks[1].set([185+x%12,175+x%12,155+x%12,255],(y*256+x)*4);
 const copies=banks.map(b=>b.slice()),r=completeUpperLaterals(bank,banks,{extraPosteriorTooth:true,observedBanks:banks}),observed=observedUpperTissueBoundary(bank,banks[1]);
 assert.deepEqual(banks,copies);assert.deepEqual(r.tissueBoundary.slice(75,186),observed.slice(75,186));assert.equal(r.posteriorWidths.length,3);
 for(const side of[-1,1]){let offset=0;const edge=r.span[side<0?0:1];for(const [tooth,width]of r.posteriorWidths.entries()){
  for(const step of[1,width]){const x=edge+side*(offset+step),body=(172*256+x)*4,corner=((190-tooth*2)*256+x)*4;
   if(tooth!==2||step!==width)assert.equal(r.banks[1][body+3],255);else assert.ok(r.banks[1][body+3]<255);
   assert.ok(r.banks[1][corner+3]>0&&r.banks[1][corner+3]<255);assert.equal(r.tissueBoundary[x],190-tooth*2);
  }offset+=width;
 }}
 const boundary=r.tissueBoundary.slice();r.banks[1].fill(0);assert.deepEqual(r.tissueBoundary,boundary,'Final alpha cannot change source measurement');
});
test('Tissue shading requires explicit valid measured boundaries',()=>{
 const bank={oralOrigin:-.25,anchors:[{oralPartition:{splitY:.11}}]},source=new Uint8Array(256*256*4);
 assert.throws(()=>shadeUpperTongueRemnant(bank,source),/Measured/);assert.throws(()=>shadeUpperTongueRemnant(bank,source,new Int16Array(256).fill(300)),/Measured/);
 const boundary=observedUpperTissueBoundary(bank,source);assert.deepEqual(boundary,new Int16Array(256).fill(-1));assert.deepEqual(shadeUpperTongueRemnant(bank,source,boundary).pixels,source);
});
