import test from 'node:test';
import assert from 'node:assert/strict';
import {reconstructDentalContacts} from '../lib/portrait-build/dental-contact-reconstruction.mjs';
const policy={kind:'measured-dental-contacts-v1'};
function fixture(gap=2){
 const nodes=[];for(const width of [-1,0,1])for(const opening of [0,.5,1])nodes.push({width,opening});
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,mandibularPlane:{splitY:.14,lowerY:.23},anchors:[{oralPartition:{splitY:.04},nodes}]};
 const pixels=Array.from({length:9},()=>{const p=new Uint8Array(256*256*4);for(let k=0;k<p.length;k+=4)p.set([12,11,10,255],k);return p;});
 for(const [layer,top,bottom]of [[5,164,181],[8,206,219]])for(let x=102;x<154;x++)for(let y=top;y<=bottom;y++){
  if(x>=128&&x<128+gap)continue;pixels[layer].set([210,192,177,255],(y*256+x)*4);
 }
 return {bank,pixels};
}
test('bounded contacts preserve acquired enamel, alpha, lips and other layers',()=>{
 const {bank,pixels}=fixture(),before=pixels.map(p=>p.slice()),result=reconstructDentalContacts(bank,pixels,policy,pixels);
 assert.ok(result.diagnostics.rows.every(r=>r.changedPixels>0));
 assert.equal(result.diagnostics.fullToothReconstruction,false);
 for(let i=0;i<pixels.length;i++){
  assert.deepEqual(pixels[i],before[i]);
  for(let k=0;k<pixels[i].length;k+=4){
   assert.equal(result.banks[i][k+3],pixels[i][k+3]);
   if(![5,8].includes(i)||k<128*256*4||pixels[i][k]===210)assert.deepEqual(result.banks[i].slice(k,k+4),pixels[i].slice(k,k+4));
  }
 }
});
test('a complete row and a broad missing section are not reconstructed',()=>{
 for(const gap of [0,20]){
  const {bank,pixels}=fixture(gap),result=reconstructDentalContacts(bank,pixels,policy,pixels);
  assert.equal(result.diagnostics.changedPixels,0);assert.deepEqual(result.banks,pixels);
 }
});
test('gum tissue and unsupported transparent gaps remain untouched',()=>{
 for(const value of [[190,80,90,255],[0,0,0,0]]){
  const {bank,pixels}=fixture();
  for(const i of [5,8])for(let y=128;y<256;y++)for(let x=128;x<130;x++)pixels[i].set(value,(y*256+x)*4);
  assert.equal(reconstructDentalContacts(bank,pixels,policy,pixels).diagnostics.changedPixels,0);
 }
});
test('an explicit policy is required and cannot contain subject adjustments',()=>{
 const {bank,pixels}=fixture();assert.equal(reconstructDentalContacts(bank,pixels).banks,pixels);
 assert.throws(()=>reconstructDentalContacts(bank,pixels,{...policy,offset:1}));
 assert.throws(()=>reconstructDentalContacts({...bank,oralDepth:0},pixels,policy));
});


test('crown template is explicit, photo-coloured and confined to measured oral carriers',()=>{
 const {bank,pixels}=fixture(),before=pixels.map(p=>p.slice());
 const result=reconstructDentalContacts(bank,pixels,{kind:'measured-crown-shapes-v1'},pixels);
 assert.ok(result.diagnostics.changedPixels>0);
 for(const row of result.diagnostics.rows){assert.equal(row.templateCrowns,8);assert.equal(row.individualToothShapeObserved,false);}
 for(let i=0;i<pixels.length;i++){
  assert.deepEqual(pixels[i],before[i]);
  if(![5,8].includes(i))assert.deepEqual(result.banks[i],pixels[i]);
  for(let k=0;k<pixels[i].length;k+=4){
   if(i!==8)assert.equal(result.banks[i][k+3],pixels[i][k+3]);
   const x=(k/4)%256,y=Math.floor(k/4/256);
   if(y<128||x<102||x>=154)assert.deepEqual(result.banks[i].slice(k,k+4),pixels[i].slice(k,k+4));
  }
 }
 assert.equal(result.diagnostics.visualAccepted,false);
});

test('lower reconstructed crowns close segmented alpha holes without extending the measured band',()=>{
 const {bank,pixels}=fixture();
 for(let x=128;x<130;x++)for(let y=206;y<=219;y++)pixels[8].fill(0,(y*256+x)*4,(y*256+x)*4+4);
 const result=reconstructDentalContacts(bank,pixels,{kind:'measured-crown-shapes-v1'},pixels);
 assert.ok(result.banks[8][(212*256+128)*4+3]>200);
 const diagnostic=result.diagnostics.rows.find(r=>r.arch==='lower');assert.equal(diagnostic.alphaPreserved,false);
 for(let y=0;y<256;y++)if(y<diagnostic.rows[0]||y>diagnostic.rows[1]){
  assert.deepEqual(result.banks[8].slice(y*1024,(y+1)*1024),pixels[8].slice(y*1024,(y+1)*1024));
 }
});

test('crown faces retain photographed enamel variation instead of one flat colour',()=>{
 const {bank,pixels}=fixture();
 for(let x=102;x<154;x++)for(let y=164;y<=181;y++){
  const k=(y*256+x)*4;if(pixels[5][k]!==210)continue;
  const gain=y%3===0?.8:1;pixels[5].set([210,192,177].map(c=>Math.round(c*gain)),k);
 }
 const result=reconstructDentalContacts(bank,pixels,{kind:'measured-crown-shapes-v1'},pixels);
 assert.equal(result.diagnostics.rows[0].photographedEnamelDetail,true);
 assert.ok(Math.abs(result.banks[5][(171*256+112)*4]-result.banks[5][(172*256+112)*4])>15);
});

// Synthetic completion can be wider and brighter than the true photograph.
// Such pixels must never enlarge the next reconstruction's measured support.
test('synthetic lateral enamel is not used as photographed support or repainted',()=>{
 const {bank,pixels}=fixture(),prepared=pixels.map(p=>p.slice());
 for(const i of [5,8])for(let x=60;x<102;x++)for(let y=164;y<=219;y++)prepared[i].set([240,235,220,255],(y*256+x)*4);
 const result=reconstructDentalContacts(bank,prepared,{kind:'measured-crown-shapes-v1'},pixels);
 for(const row of result.diagnostics.rows){
  assert.deepEqual(row.observedSpan,[102,153]);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++)if(x<102+row.terminalMargin||x>153-row.terminalMargin){
   const k=(y*256+x)*4;assert.deepEqual(result.banks[row.layer].slice(k,k+4),prepared[row.layer].slice(k,k+4));
  }
 }
});
test('enabled reconstruction requires an explicit independent observation bank',()=>{
 const {bank,pixels}=fixture();
 assert.throws(()=>reconstructDentalContacts(bank,pixels,{kind:'measured-crown-shapes-v1'}),/Independent photographed/);
});
