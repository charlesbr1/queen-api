import {observedUpperCrownRuns} from '../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import{completeUpperEnamel}from '../lib/portrait-build/upper-enamel.mjs';
function fixture(){
 const bank={version:2,oralOrigin:-.25,oralDepth:.65,anchors:[{nodes:[{width:0,opening:0},{width:0,opening:1}],oralPartition:{splitY:.11}}]};
 const banks=[new Uint8Array(256*256*4),new Uint8Array(256*256*4)];
 for(let x=99;x<=112;x++)for(let y=172;y<=191;y++){
  const rgb=x<105?[180,166,145]:x>106?[200,186,166]:[15,10,8];
  banks[1].set([...rgb,255],(y*256+x)*4);
 }
 banks[1].set([130,60,55,255],(50*256+100)*4);banks[1].set([80,25,22,255],(210*256+100)*4);
 return {bank,banks};
}
test('Crown continuation fills above enamel with each tooth’s native colour, preserving their separation',()=>{
 const {bank,banks}=fixture(),before=banks.map(b=>b.slice()),r=completeUpperEnamel(bank,banks),at=(x,y)=>Array.from(r.banks[1].slice((y*256+x)*4,(y*256+x)*4+4));
 assert.ok(r.changedPixels>0);assert.deepEqual(at(100,168),[180,166,145,255]);assert.deepEqual(at(110,168),[200,186,166,255]);
 assert.deepEqual(at(105,168),[0,0,0,0]);assert.deepEqual(at(106,168),[0,0,0,0]);
 for(const y of[50,180,191,195,210])for(let x=0;x<256;x++)assert.deepEqual(at(x,y),Array.from(banks[1].slice((y*256+x)*4,(y*256+x)*4+4)));
 assert.deepEqual(banks,before);assert.equal(r.banks[0],banks[0]);
});
test('Continuation is bounded above the crown and keeps partial-coverage RGB premultiplied',()=>{
 const {bank,banks}=fixture(),r=completeUpperEnamel(bank,banks);
 assert.deepEqual(r.banks[1].slice(128*256*4,150*256*4),banks[1].slice(128*256*4,150*256*4));
 let partial=0;for(const b of r.banks)for(let i=0;i<b.length;i+=4){assert.ok(Math.max(b[i],b[i+1],b[i+2])<=b[i+3]);if(b[i+3]>0&&b[i+3]<255)partial++;}assert.ok(partial>0);
 assert.equal(completeUpperEnamel({...bank,version:1},banks).banks,banks);
});
test('Red tissue and isolated highlights cannot turn into a tooth crown',()=>{
 const {bank,banks}=fixture();banks[1].fill(0);
 for(let x=80;x<90;x++)for(let y=170;y<190;y++)banks[1].set([170,65,62,255],(y*256+x)*4);
 for(let y=172;y<185;y++)banks[1].set([200,190,170,255],(y*256+110)*4);
 const r=completeUpperEnamel(bank,banks);assert.equal(r.changedPixels,0);assert.deepEqual(r.banks,banks);
});

test('A short posterior highlight is not extruded into a false crown',()=>{
 const {bank,banks}=fixture();
 for(let x=63;x<=66;x++)for(let y=172;y<=174;y++)banks[1].set([90,83,70,255],(y*256+x)*4);
 const before=banks[1].slice(),result=completeUpperEnamel(bank,banks,{removeContactSeam:true});
 for(let x=60;x<=70;x++)for(let y=128;y<=198;y++){
  const k=(y*256+x)*4;assert.deepEqual(result.banks[1].slice(k,k+4),before.slice(k,k+4));
 }
 assert.ok(result.changedPixels>0,'Supported central crowns still continue');
});

test('Photographed crown support needs six contiguous pixels before any completion',()=>{
 const src=new Uint8Array(256*256*4);
 for(const [x,run]of[[80,5],[81,6]])for(let y=160;y<160+run;y++)src.set([185,175,155,255],(y*256+x)*4);
 // Six total pixels split into two highlights do not form a crown.
 for(const y of[160,161,162,164,165,166])src.set([185,175,155,255],(y*256+82)*4);
 const {roots,runs}=observedUpperCrownRuns(src,190);assert.equal(roots[80],-1);assert.equal(roots[81],160);assert.equal(runs[81],6);assert.equal(roots[82],-1);
 for(const end of[NaN,Infinity,127,256,180.5])assert.throws(()=>observedUpperCrownRuns(src,end),/Invalid/);
});
