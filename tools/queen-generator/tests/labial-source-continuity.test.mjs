import test from 'node:test';
import assert from 'node:assert/strict';
import {assertLabialSourceContinuity} from '../lib/portrait-build/labial-source-continuity.mjs';
function atlas(){const p=new Uint8Array(256*256*4);for(let y=0;y<128;y++)for(let x=30;x<225;x++)p[(y*256+x)*4+3]=255;return p;}
test('exterior margins and real fractional edge coverage remain valid',()=>{
 const p=atlas();for(let y=0;y<64;y++)p[(y*256+30)*4+3]=1;assert.equal(assertLabialSourceContinuity(p),true);
});
test('an interior vertical cut stops archive generation without mutating pixels',()=>{
 const p=atlas();for(let y=0;y<64;y++)p[(y*256+110)*4+3]=0;const before=p.slice();
 assert.throws(()=>assertLabialSourceContinuity(p,'mouth-11'),/mouth-11: internal alpha gaps in upper lip columns 110/);assert.deepEqual(p,before);
});
test('a disconnected flank and a fully absent lip are both rejected',()=>{
 const p=atlas();for(let y=64;y<128;y++)for(let x=50;x<70;x++)p[(y*256+x)*4+3]=0;
 assert.throws(()=>assertLabialSourceContinuity(p),/internal alpha gaps in lower/);
 p.fill(0);assert.throws(()=>assertLabialSourceContinuity(p),/missing upper photographed lip band/);
});
