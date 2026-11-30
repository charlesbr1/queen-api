#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {performance} from 'node:perf_hooks';
import {readJson,fileRecord,freshJson,noLinks} from '../lib/photo-pipeline/lib/files.mjs';
import {loadNativeLabialBoundaryCatalog} from '../lib/portrait-build/native-labial-boundaries.mjs';
import {compileNativeLabialShape} from '../lib/portrait-build/native-labial-shape.mjs';
import {compileObservedMobileLabialDescriptor} from '../lib/portrait-build/observed-mobile-labial.mjs';

const {values}=parseArgs({options:{input:{type:'string'},'output-dir':{type:'string'}},strict:true});
if(!values.input||!values['output-dir'])throw Error('Expected --input INPUT.json --output-dir NEW_DIRECTORY');
const output=path.resolve(values['output-dir']);await noLinks(output,{missing:true});await fs.mkdir(output,{mode:0o700});
const started=performance.now(),startedAt=new Date().toISOString();
try{
 const input=await readJson(path.resolve(values.input)),v=input.value;
 if(v.kind!=='queen.native-mobile-labial-authoring.v1'||Object.keys(v).sort().join(',')!=='catalog,kind,measurements,referenceFrame,referenceMeasurement'||!Array.isArray(v.measurements)||v.measurements.length<1||v.measurements.length>5)throw Error('Unknown native mobile labial authoring input');
 const reference=await readJson(v.referenceMeasurement?.path,{expected:v.referenceMeasurement});
 const references=reference.value.rows?.filter(r=>r.reference===true);if(references?.length!==1)throw Error('One approved native reference row required');
 const rows=[],seen=new Set();
 for(const m of v.measurements){
  if(Object.keys(m).sort().join(',')!=='file,view'||!Number.isInteger(m.view)||m.view<0||m.view>4||seen.has(m.view))throw Error('Unique measured native views required');seen.add(m.view);
  const source=await readJson(m.file?.path,{expected:m.file});if(!Array.isArray(source.value.rows))throw Error('Native measurement rows missing');rows.push(...source.value.rows.map(r=>({...r,view:m.view})));
 }
 await fileRecord(v.catalog?.path,{expected:v.catalog});
 const measured=await loadNativeLabialBoundaryCatalog(v.catalog.path,rows,{referenceRow:references[0],referenceMeasurement:v.referenceMeasurement,referenceFrame:v.referenceFrame});
 const shapes=measured.observations.map(o=>compileNativeLabialShape(o,measured));
 const mobile=measured.coverage.completeAngular?compileObservedMobileLabialDescriptor(measured):null;
 const code=await Promise.all([import.meta.filename,path.resolve(import.meta.dirname,'../lib/portrait-build/native-labial-boundaries.mjs'),path.resolve(import.meta.dirname,'../lib/portrait-build/native-labial-shape.mjs'),path.resolve(import.meta.dirname,'../lib/portrait-build/observed-mobile-labial.mjs'),path.resolve(import.meta.dirname,'../../../packages/queen-client/src/head/stable-appearance/observed-mobile-labial.mjs'),path.resolve(import.meta.dirname,'../../../packages/queen-client/src/head/stable-appearance/aperture-ribbon.mjs')].map(p=>fileRecord(p)));
 for(const r of [input.record,v.referenceMeasurement,...v.measurements.map(m=>m.file),...measured.records,...code])await fileRecord(r.path,{expected:r});
 const result={kind:'queen.native-mobile-labial-authoring-result.v1',input:input.record,code,measured,shapes,startedAt,finishedAt:new Date().toISOString(),timing:{category:'native-boundary-measurement-and-shape-development',seconds:(performance.now()-started)/1000,netEndToEndProductionSeconds:null},runtimeActivated:false,visualAccepted:false,productionAccepted:false};
 const p=path.join(output,'measurements.json');await freshJson(p,result);
 if(mobile)await freshJson(path.join(output,'runtime-descriptor.json'),mobile.descriptor);
 console.log(JSON.stringify({output:await fileRecord(p),observations:shapes.length,coverage:measured.coverage,maximumSampledFitErrorNativePx:Math.max(...shapes.map(s=>s.audit.maximumErrorNativePx))}));
}catch(error){await freshJson(path.join(output,'failure.json'),{kind:'queen.native-mobile-labial-authoring-failure.v1',startedAt,finishedAt:new Date().toISOString(),error:error.message,visualAccepted:false,productionAccepted:false});throw error;}
