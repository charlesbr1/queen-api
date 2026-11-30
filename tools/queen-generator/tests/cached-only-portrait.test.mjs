import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePortrait} from '../lib/portrait-build/generate.mjs';
import {materialAcquisitionSchedule} from '../lib/portrait-authoring/acquire-materials.mjs';

test('cache-only portrait refuses incomplete inputs before entering any stage',async()=>{
 const base={cachedOnly:true,runtime:{recipe:{oralStrategy:'separate-oral-materials-v1'}}};
 for(const options of [{},{nativeJob:'native'},{nativeJob:'native',observationCache:'oral'}])
  await assert.rejects(generatePortrait({...base,...options}),e=>e.code==='CONFIG'&&/Cache-only/.test(e.message));
});
test('cache-only material acquisition has no inference fallback after rejected photos',()=>{
 const entries=[{origin:'cache',generation:{path:'retained-photo-receipt'}}],sources=[{},{}];
 assert.deepEqual(materialAcquisitionSchedule(entries,sources,true),entries);
 assert.throws(()=>materialAcquisitionSchedule([],sources,true),e=>e.code==='ORAL_MATERIAL_CACHE_MISS');
 const normal=materialAcquisitionSchedule(entries,sources);
 assert.equal(normal.length,5);assert.deepEqual(normal.slice(1).map(r=>r.seed),[86,86,42,42]);
 assert.ok(normal.slice(1).every(r=>r.origin==='generated'));
});
