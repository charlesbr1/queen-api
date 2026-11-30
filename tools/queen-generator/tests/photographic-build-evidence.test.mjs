import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readPhotographicLipSupport} from '../lib/portrait-build/photographic-oral-evidence.mjs';
import {CALIBRATION_MODULES,calibrationIdentity,reusableCalibration,sealCalibration} from '../lib/portrait-build/job-state.mjs';

async function fixture(t){
 const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'photo-lip-evidence-')));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const reference='a'.repeat(64),evidence='b'.repeat(64),hash=i=>i.toString(16).padStart(64,'0');
 const nodes=Array.from({length:9},(_,i)=>({sourceRgbSha256:i===3?reference:hash(i)}));
 const metadata={anchors:[{referenceRgbSha256:reference,evidenceSha256:evidence,nodes}]};
 const value={schema:'queen.photographic-outer-lip-support.v1',referenceRgbSha256:reference,evidenceSha256:evidence,
  outerLipSupport:nodes.filter(n=>n.sourceRgbSha256!==reference).map(n=>({...n,upper:{},lower:{}}))};
 const write=async v=>fs.writeFile(path.join(directory,'lip-support.json'),JSON.stringify(v));
 await write(value);return {directory,metadata,value,write};
}

test('the build consumes its compact bound lip sidecar while raw evidence stays external',async t=>{
 const f=await fixture(t);
 await fs.writeFile(path.join(f.directory,'measurements.json'),'raw evidence can exceed the read boundary: '+'.'.repeat(6*1024*1024));
 assert.deepEqual(await readPhotographicLipSupport(f.directory,f.metadata),f.value.outerLipSupport);
});

test('lip support rejects another preparation, missing sources and duplicate rows',async t=>{
 const f=await fixture(t);
 for(const mutate of [v=>v.referenceRgbSha256='f'.repeat(64),v=>v.evidenceSha256='f'.repeat(64),v=>v.schema='unknown',
  v=>v.outerLipSupport.pop(),v=>v.outerLipSupport[0].sourceRgbSha256='f'.repeat(64),v=>v.outerLipSupport[0]=v.outerLipSupport[1],v=>v.extra=true]){
  const value=structuredClone(f.value);mutate(value);await f.write(value);
  await assert.rejects(readPhotographicLipSupport(f.directory,f.metadata),{code:'CONTRACT'});
 }
});

test('lip support retains the existing 2 MiB JSON bound',async t=>{
 const f=await fixture(t);f.value.outerLipSupport[0].upper.raw='.'.repeat(2*1024*1024);await f.write(f.value);
 await assert.rejects(readPhotographicLipSupport(f.directory,f.metadata),{code:'FILE_LIMIT'});
});

test('photographic calibration and extraction changes invalidate their sealed checkpoint',async t=>{
 const f=await fixture(t),python=path.join(f.directory,'python'),authoring=path.join(f.directory,'authoring');
 await fs.mkdir(python);await fs.mkdir(authoring);
 for(const name of CALIBRATION_MODULES)await fs.writeFile(path.join(python,name),'# synthetic module '+name);
 for(const name of ['photographic_calibration.py','photographic_oral_materials.py'])assert.ok(CALIBRATION_MODULES.includes(name));
 const input=path.join(f.directory,'input.json');await fs.writeFile(input,'{"fresh":true}');
 await fs.writeFile(path.join(authoring,'inputs.json'),'synthetic output');
 const args={input,pythonDirectory:python,executable:process.execPath},identity=await calibrationIdentity(args);
 await sealCalibration(authoring,identity);assert.equal(await reusableCalibration(authoring,identity),true);
 for(const name of ['photographic_calibration.py','photographic_oral_materials.py']){
  const file=path.join(python,name),original=await fs.readFile(file);await fs.appendFile(file,'\n# changed');
  assert.equal(await reusableCalibration(authoring,await calibrationIdentity(args)),false);
  await fs.writeFile(file,original);
 }
 assert.equal(await reusableCalibration(authoring,await calibrationIdentity(args)),true);
});
