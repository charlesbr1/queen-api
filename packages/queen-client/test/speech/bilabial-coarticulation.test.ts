import test from 'node:test';
import assert from 'node:assert/strict';
import {speechSampleTime as at} from '@cercle/queen-commons/internal/buddy/speech/speech-sample-time';
import {assertQueensBilabialClosureTrack,assertQueensVisemeCueTrack,sampleQueensBilabialClosure,sampleQueensVisemeCueInto} from '../../src/buddy/speech/viseme-cue-track.ts';
const packed=1048561;
const gestures=(gap:number)=>new Uint32Array([0,1440,2000,2960,packed,2000+gap-1440,2000+gap,2250+gap,3450+gap,packed]);
const closure=(track:Uint32Array,sample:number)=>sampleQueensBilabialClosure(track,at(sample));

test('overlapping gestures keep both complete contacts and permit partial reopening',()=>{
 const t=gestures(1600);assertQueensBilabialClosureTrack(t,at(0),at(6000));
 assert.throws(()=>assertQueensVisemeCueTrack(t,at(0),at(6000)),'external corrective cues remain disjoint');
 for(const[start,end]of [[1440,2000],[3600,3850]])for(let n=start!;n<=end!;n++)assert.equal(closure(t,n),1);
 let minimum=1;for(let n=2000;n<=3600;n++)minimum=Math.min(minimum,closure(t,n));assert(minimum>0&&minimum<.5);
});
test('finite overlapping release and attack stay bounded, continuous and sampling-order independent',()=>{
 for(const gap of [320,640,960,1600,2400,3200]){
  const t=gestures(gap);let previous=closure(t,0);
  for(let n=1;n<=3450+gap;n++){const value=closure(t,n);assert(value>=0&&value<=1);assert(Math.abs(value-previous)*16000<=25+1e-9);previous=value;}
  for(let i=0;i<t.length;i++)if(i%5!==4&&t[i]!>0){const n=t[i]!;const left=(closure(t,n)-closure(t,n-1))*16000,right=(closure(t,n+1)-closure(t,n))*16000;assert(Math.abs(left-right)<.25,'C1 boundary at one16kHz sample precision');}
  for(const n of [2800,1500,2600,2000,2800])assert.equal(closure(t,n),closure(t,n));
 }
});
test('increasing contact separation restores opening continuously without a fixed gap switch',()=>{
 let previous=1;for(let gap=320;gap<=3200;gap+=16){const t=gestures(gap);let minimum=1;for(let n=2000;n<=2000+gap;n++)minimum=Math.min(minimum,closure(t,n));assert(minimum<=previous+1e-8);assert(Math.abs(minimum-previous)<.04);previous=minimum;}assert.equal(previous,0);
});
test('disjoint authoritative gestures retain the corrective sampler exact envelope and metadata arithmetic',()=>{
 for(const metadata of [packed,1|(173<<4)|(219<<12)]){const t=new Uint32Array([100,1540,2000,2960,metadata]);const output={classId:0 as const,envelope:0,strength:0,confidence:0};for(let n=0;n<3200;n++){const cue=sampleQueensVisemeCueInto(t,at(n),output);assert.equal(closure(t,n),cue?cue.envelope*cue.strength*cue.confidence:0);}}
});
test('overlap never relaxes buffer ownership, time bounds, ordering or bilabial class',()=>{
 for(const t of [new Uint32Array([0,10,20,30,2]),new Uint32Array([0,10,20,7000,packed]),new Uint32Array([0,20,10,30,packed]),new Uint32Array([100,120,140,180,packed,50,60,70,80,packed]),new Uint32Array(6).subarray(1)])assert.throws(()=>assertQueensBilabialClosureTrack(t,at(0),at(6000)));
});
