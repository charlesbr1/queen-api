import test from 'node:test';import assert from 'node:assert/strict';
import {portraitAssemblyPolicy} from '../lib/portrait-build/assembly-policy.mjs';
test('the complete separated route retains measured lip support and bounded jaw repair for every subject',()=>{
 const expected={kind:'measured-separated-assembly-v1',measuredLipProfiles:true,jawBoundaryRepair:true};
 for(const subject of ['first','unseen',''])assert.deepEqual(portraitAssemblyPolicy({oralStrategy:'separate-oral-materials-v1',subject}),expected);
 const policy=portraitAssemblyPolicy({oralStrategy:'separate-oral-materials-v1'});assert.ok(Object.isFrozen(policy));
 assert.throws(()=>{policy.measuredLipProfiles=false;},TypeError);
});
test('legacy generation keeps its assembly and an unknown strategy cannot silently select defaults',()=>{
 const legacy={kind:'legacy-assembly-v1',measuredLipProfiles:false,jawBoundaryRepair:false};
 assert.deepEqual(portraitAssemblyPolicy(),legacy);assert.deepEqual(portraitAssemblyPolicy({oralStrategy:'joint-native-materials-v1'}),legacy);
 assert.throws(()=>portraitAssemblyPolicy({oralStrategy:'unknown'}),/Unknown/);
});
