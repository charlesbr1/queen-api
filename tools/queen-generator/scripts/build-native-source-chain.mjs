#!/usr/bin/env node
import {parseArgs} from 'node:util';
import path from 'node:path';
import {auditNativeSourceChain,buildNativeSourceChain} from '../lib/portrait-build/native-source-chain.mjs';
import {loadLocalManifest} from '../lib/photo-pipeline/lib/manifest.mjs';
const {values:v}=parseArgs({options:{input:{type:'string'},audit:{type:'boolean'},manifest:{type:'string'},'output-dir':{type:'string'}},strict:true});
if(!v.input)throw Error('Missing --input');
if(v.audit){const {report}=await auditNativeSourceChain(path.resolve(v.input));console.log(JSON.stringify(report,null,2));if(!report.ready)process.exitCode=2;}
else{
 if(!v.manifest||!v['output-dir'])throw Error('Build requires --manifest and --output-dir; --audit is read-only');
 const {runtime}=await loadLocalManifest(path.resolve(v.manifest));
 const receipt=await buildNativeSourceChain({input:path.resolve(v.input),outputDir:path.resolve(v['output-dir']),runtime,onProgress:e=>process.stderr.write(JSON.stringify(e)+'\n')});
 console.log(JSON.stringify(receipt,null,2));
}
