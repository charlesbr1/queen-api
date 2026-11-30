import test from 'node:test';import assert from 'node:assert/strict';
import {clearTongueBackdrop,oralTonguePlacement,prepareOralTongue} from '../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';
const bank={version:2,oralOrigin:-.25,anchors:[{oralPartition:{cavityBand:[.11,.20]}}]};
function fixture(){
 const banks=Array.from({length:9},()=>new Uint8Array(256*256*4));
 for(let y=128;y<256;y++)for(let x=0;x<256;x++){
  const sy=-.25+(y-128)/127*.65;
  if(sy>.135&&sy<.199&&x>78&&x<180){const k=(y*256+x)*4;const gap=(x+3*y)%11===0;banks[4].set(gap?[0,0,0,0]:[110+(x%12),60+(y%7),58+(y%5),255],k);}
 }
 banks[4].set([240,230,215,255],(207*256+120)*4);
 banks[4].set([250,250,250,255],(208*256+121)*4);
 banks[4].set([175,88,90,255],(77*256+130)*4);
 return banks;
}
test('Tongue material fills the fragmented source without modifying input, lips or dental banks',()=>{
 const source=fixture(),before=source.map(x=>x.slice()),out=prepareOralTongue(bank,source);
 assert.deepEqual(source,before);assert.ok(out.diagnostics.sourcePixels>24);assert.ok(out.diagnostics.changedPixels>1000);
 assert.equal(out.banks.length,source.length);
 for(let i=0;i<9;i++)if(i!==4)assert.equal(out.banks[i],source[i]);
 assert.deepEqual(out.banks[4].slice(0,128*256*4),source[4].slice(0,128*256*4));
 const b=out.banks[4];for(let k=0;k<b.length;k+=4)assert.ok(Math.max(b[k],b[k+1],b[k+2])<=b[k+3]);
 for(let y=201;y<=213;y++)for(let x=84;x<=170;x++){const k=(y*256+x)*4;assert.equal(b[k+3],255);assert.ok(b[k]>90&&b[k]<160);assert.ok(b[k+1]<90,'no white enamel imported');}
});
test('The reconstructed material has no jumps across source holes and uses a restrained native tone',()=>{
 const {banks,diagnostics}=prepareOralTongue(bank,fixture()),tile=banks[4];assert.ok(diagnostics.tone[0]<140);assert.ok(diagnostics.tone[1]<90);
 let delta=0;for(let y=201;y<=213;y++)for(let x=85;x<=170;x++)for(let c=0;c<3;c++)delta=Math.max(delta,Math.abs(tile[(y*256+x)*4+c]-tile[(y*256+x-1)*4+c]));assert.ok(delta<=3,'lateral step '+delta);
});
test('Unsupported or missing tongue observations fall back without copying or recolouring any bank',()=>{
 for(const descriptor of[{version:1}, {...bank,anchors:[]},{...bank,anchors:[{oralPartition:{cavityBand:[.2,.1]}}]}]){
  const source=fixture(),result=prepareOralTongue(descriptor,source);assert.equal(result.banks,source);assert.equal(result.diagnostics,null);
 }
 const source=Array.from({length:9},()=>new Uint8Array(256*256*4));assert.equal(prepareOralTongue(bank,source).banks,source);
});
test('Neutral tongue height is bounded, continuous and deterministic',()=>{
 const copy=structuredClone(bank);let last;
 for(let i=0;i<=1200;i++){const opening=-.2+i/1000,p=oralTonguePlacement(bank,opening);assert.ok(p.height>=.100&&p.height<=.135);if(last)assert.ok(Math.abs(p.height-last)<.00008);last=p.height;assert.deepEqual(p,oralTonguePlacement(bank,opening));}
 assert.deepEqual(bank,copy);assert.equal(oralTonguePlacement(bank,-10).height,.100);assert.equal(oralTonguePlacement(bank,10).height,.135);assert.throws(()=>oralTonguePlacement(bank,NaN),/Finite/);
});

test('The lower backdrop clears only empty photographed space, preserving every crown and lip pixel',()=>{
 const source=new Uint8Array(256*256*4);
 for(let x=70;x<190;x++)for(let y=180;y<204;y++)source.set(y<190?[30,15,14,255]:[160+x%10,150,140,255],(y*256+x)*4);
 source.set([170,80,85,255],(80*256+130)*4);const copy=source.slice();
 const {pixels,changedPixels}=clearTongueBackdrop(source);assert.ok(changedPixels>0);assert.deepEqual(source,copy);
 assert.equal(pixels[(184*256+128)*4+3],0);
 for(let x=0;x<256;x++)for(let y=0;y<256;y++){
  const k=(y*256+x)*4;
  if(y<128||y>=190)assert.deepEqual(pixels.slice(k,k+4),source.slice(k,k+4));
  assert.ok(Math.max(...pixels.slice(k,k+3))<=pixels[k+3]);
 }
});

test('Explicit photographic donor retains supported tissue detail without enamel or lip transfer',()=>{
 const source=fixture(),before=source.map(v=>v.slice());
 const photographic=prepareOralTongue(bank,source,undefined,{photographicTissue:true}),legacy=prepareOralTongue(bank,source);
 assert.equal(photographic.diagnostics.surfaceDetail,'photographic-tissue-detail-v1');
 assert.deepEqual(source,before);assert.deepEqual(photographic.banks[4].slice(0,128*256*4),source[4].slice(0,128*256*4));
 let preserved=0,distinctFromLegacy=0;
 for(let y=206;y<=214;y++)for(let x=90;x<170;x++){
  const k=(y*256+x)*4;if(source[4][k+3]!==255||source[4][k]>=190)continue;
  assert.deepEqual(photographic.banks[4].slice(k,k+4),source[4].slice(k,k+4));preserved++;
  if(legacy.banks[4][k]!==source[4][k])distinctFromLegacy++;
 }
 assert.ok(preserved>300);assert.ok(distinctFromLegacy>100);
 for(const [x,y] of [[120,207],[121,208]])assert.ok(photographic.banks[4][(y*256+x)*4]<190,'white enamel excluded');
});
