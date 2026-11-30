import test from 'node:test';
import assert from 'node:assert/strict';
import {validateMediaRegions} from '../../../packages/queen-client/src/head/nodal2d/media-regions.mjs';

const valid=()=>({size:[120,220],regions:[{source:[0,0,117,105],destination:[239,328]},{source:[0,109,119,107],destination:[385,327]}]});
test('regional storage keeps integer native sampling and copies validated metadata',()=>{
 const a=valid(),r=validateMediaRegions(a.size,a.regions,[768,768]);assert.deepEqual(r,a);
 a.regions[0].destination[0]=1;assert.equal(r.regions[0].destination[0],239);
});
test('regional storage rejects resampling, escaped rectangles and ambiguous overlap',()=>{
 const bad=[a=>a.size[0]=769,a=>a.regions[0].source[2]=121,a=>a.regions[0].destination[0]=700,
  a=>a.regions[0].destination[0]=.5,a=>a.regions[0].source[3]=0,a=>a.regions[0].scale=2,
  a=>a.regions[1].source[1]=10,a=>a.regions[1].destination=[239,328],a=>a.regions.push(...a.regions,...a.regions)];
 for(const mutate of bad){const a=valid();mutate(a);assert.throws(()=>validateMediaRegions(a.size,a.regions,[768,768]),RangeError);}
});
