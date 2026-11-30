#!/usr/bin/env node
/** Read-only mapping/board assembly. Never renders or represents reused PNGs
 * as newly captured poses. Full image decoding is checked by the pinned Python. */
import fs from 'node:fs/promises';import path from 'node:path';
import {parseArgs,isDeepStrictEqual,promisify} from 'node:util';import {execFile} from 'node:child_process';
import {fileRecord,readJson,freshJson,noLinks,within,canonical} from '../lib/photo-pipeline/lib/files.mjs';
import {currentSourceClient} from '../lib/portrait-review/reference-client.mjs';
import {validateRenderReport} from '../lib/portrait-review/plan.mjs';
import {loadHistoricalNativePoseCapture,validateNativePosePlan} from '../lib/portrait-review/native-pose-capture.mjs';
import {resolvedHeadState} from '../lib/portrait-review/resolved-head-state.mjs';
import {completeRawHeadInput,requireNativeHeadImageReuse} from '../lib/portrait-review/head-image-reuse.mjs';
import {archiveArticulationResponse} from '../lib/portrait-review/archive-articulation.mjs';
const need=(v,m)=>{if(!v)throw Error(m);};
const {values:o}=parseArgs({options:{...Object.fromEntries(['reference-root','review-run','head-capture','head-plan','python','output-dir','expected-reused','expected-new'].map(k=>[k,{type:'string'}])),help:{type:'boolean'}},strict:true});
if(o.help){console.log('reconstruct-native-head-review --reference-root REPO --review-run FINAL_FULL/run.json --head-capture FINAL_EXTRA32_DIR --head-plan LOGICAL41.json --python PINNED_PYTHON --output-dir NEW --expected-reused 9 --expected-new 32');process.exit(0);}
for(const k of['reference-root','review-run','head-capture','head-plan','python','output-dir','expected-reused','expected-new'])need(o[k],'Missing --'+k);
const root=path.resolve(o['reference-root']),out=path.resolve(o['output-dir']),capture=path.resolve(o['head-capture']);
need(within(root,out)&&within(root,capture),'Head review must remain in the declared project');await noLinks(out,{missing:true});
const expectedReused=Number(o['expected-reused']),expectedNew=Number(o['expected-new']);need(Number.isInteger(expectedReused)&&expectedReused>0&&Number.isInteger(expectedNew)&&expectedNew>0,'Explicit positive expected mapping counts required');
const local=async(p,options)=>{need(within(root,path.resolve(p)),'Head review source escaped project');return readJson(path.resolve(p),{limit:16*1024*1024,...options});};
const checked=async(r,packOutput=false)=>{need(r&&within(root,r.path),'Head review record escaped project');return fileRecord(r.path,{expected:r,packOutput});};
const run=await local(o['review-run']),s=run.value;need(s.schema==='queen.autonomy-review-run.v1'&&s.finished===true&&!s.error&&s.tasks?.length===1&&s.captureScope==='complete-review','A complete single-candidate static review required');
const task=s.tasks[0],result=s.results?.find(r=>r.key===task.key);need(task.reader==='candidate'&&result?.technicalRenderPassed===true,'Completed candidate static render evidence required');
const b=await local(path.join(capture,'binding.json'));need(b.value.currentSource===true&&b.value.sourceClientBinding,'Final native captures require a declared current source binding');
const proof=await currentSourceClient({referenceRoot:root,sourceBinding:b.value.sourceClientBinding.path,clientPath:b.value.client.path});
need(s.candidateBinding?.currentSource===true&&s.candidateBinding.sourceBinding?.sha256===proof.sourceBinding.sha256&&task.clientSha256===proof.client.sha256,'Static and native captures must share the final source reader binding');
await checked(s.candidateBinding.client);await checked(s.bundle);await checked(b.value.sourceClientBinding);
need(s.evaluatedResult?.archive?.sha256===task.sha256&&b.value.archive.sha256===task.sha256,'Static and native captures use different archives');await checked(s.evaluatedResult.archive,true);
need(s.evaluatedResult?.proofs?.build?.sha256===b.value.sourceBuild?.sha256,'Static and native captures must share the completed build receipt');
await checked(s.evaluatedResult.proofs.build);
const plan=await local(s.reviewPlan.path,{expected:s.reviewPlan}),report=await local(path.join(path.dirname(run.record.path),task.key+'.json'));
need(report.value.runtimeInputPolicy==='complete-public-api-v1'&&report.value.staticFramePolicy==='all-native-plan-v1'&&report.value.resolvedHeadStatePolicy==='public-diagnostics-v1','Current complete inputs/full PNG/resolved head policies required');
const articulationResponse=await archiveArticulationResponse(s.evaluatedResult.archive.path,task.sha256);
validateRenderReport(report.value,task,plan.value,{articulationResponse});
const head=await local(o['head-plan']),jobs=validateNativePosePlan(head.value);need(jobs.length===expectedReused+expectedNew,'Logical head plan count differs');
await loadHistoricalNativePoseCapture(root,b.record.path,path.join(capture,'result.json'),b.value.sourcePlan.path);
const native=await local(path.join(capture,'result.json')),byNative=new Map(native.value.captures.map(c=>[c.job.id,c]));need(byNative.size===expectedNew,'Native extra capture count differs');
const rawRows=report.value.samples.filter(row=>isDeepStrictEqual(row.runtimeInput?.api,['setControls']));
const samePair={archiveSha256:task.sha256,clientSha256:task.clientSha256},rows=[],usedNative=new Set();let reused=0;
for(const job of jobs){
 need(job.api===undefined||job.api==='setControls','Only raw head jobs may reuse static raw images');
 const expectedInput={api:['setControls'],controls:job.controls};let actualInput,state,image,rgbaSha256,source;
 const n=byNative.get(job.id);
 if(n){
  usedNative.add(job.id);actualInput={api:['setControls'],controls:n.job.controls};state=resolvedHeadState(n.diagnostics);image=n.image;rgbaSha256=n.rgbaSha256;
  source={kind:'new-public-native-capture',id:job.id,snapshot:await fileRecord(path.join(capture,job.id+'.json'))};
 }else{
  const row=rawRows.find(row=>canonical(completeRawHeadInput(row.runtimeInput))===canonical(completeRawHeadInput(expectedInput)));
  need(row,'No exact final static API match for head job '+job.id);actualInput=row.runtimeInput;state=row.resolvedHeadState;rgbaSha256=row.rgbaSha256;
  const pngPath=path.join(path.dirname(run.record.path),task.key,row.id+'.png'),frame=await local(pngPath+'.json');
  need(frame.value.id===row.id&&frame.value.file===pngPath&&frame.value.rgbaSha256===rgbaSha256,'Static full PNG proof differs');
  image=await fileRecord(pngPath,{expected:{sha256:frame.value.pngSha256}});source={kind:'reused-final-static-full-PNG',id:row.id,report:report.record,frameProof:frame.record};reused++;
 }
 await checked(image);const bytes=await fs.readFile(image.path);need(bytes.length>24&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','Native PNG required');
 const imageProof={file:image.path,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),pngSha256:image.sha256,rgbaSha256};
 requireNativeHeadImageReuse({expectedInput,actualInput,resolvedState:state,expectedPair:samePair,actualPair:samePair,imageProof,articulationResponse});
 rows.push({logicalHeadJob:job.id,expectedInput,actualInput,resolvedState:state,image,rgbaSha256,source,reused:!n,visualAccepted:false});
}
need(reused===expectedReused&&usedNative.size===expectedNew,'Exact new/reused head coverage differs');
const python=await fileRecord(path.resolve(o.python),{executable:true}),helper=await fileRecord(path.resolve(import.meta.dirname,'../lib/portrait-review/python/reconstruct_native_head_review.py'));
await fs.mkdir(out,{recursive:false,mode:0o700});
const pending={schema:'queen.logical-native-head-image-mapping.v1',captureCountClaimed:expectedNew,logicalJobs:rows.length,reusedFullPNGs:reused,pair:samePair,sources:{staticRun:run.record,staticReport:report.record,staticPlan:plan.record,nativeBinding:b.record,nativeResult:native.record,headPlan:head.record,sourceBinding:proof.sourceBinding},rows,PNGBytesVerified:true,decodedRGBAVerified:false,visualAccepted:false,productionAccepted:false};
const pendingPath=path.join(out,'pending-mapping.json');await freshJson(pendingPath,pending);const pendingRecord=await fileRecord(pendingPath);
try{
 await promisify(execFile)(python.path,[helper.path,'--manifest',pendingPath,'--output-dir',out],{maxBuffer:2*1024*1024,timeout:120000,env:{...process.env,HF_HUB_OFFLINE:'1'}});
 const pixels=await local(path.join(out,'decoded-images-and-boards.json'));need(pixels.value.decodedRGBAVerified===true&&pixels.value.rows.length===rows.length,'Decoded image evidence incomplete');
 for(const[i,row]of rows.entries())need(isDeepStrictEqual(pixels.value.rows[i],{logicalHeadJob:row.logicalHeadJob,image:row.image,rgbaSha256:row.rgbaSha256,decodedRGBAExact:true,reused:row.reused}),'Decoded image evidence belongs to another mapping');
 for(const board of pixels.value.boards)await checked(board.image);
 await fileRecord(pendingPath,{expected:pendingRecord});await fileRecord(helper.path,{expected:helper});
 await currentSourceClient({referenceRoot:root,sourceBinding:proof.sourceBinding.path,clientPath:proof.client.path});
 const manifest={...pending,decodedRGBAVerified:true,inputMapping:pendingRecord,pixelVerification:pixels.record,boards:pixels.value.boards,tools:{node:await fileRecord(import.meta.filename),python,helper},captureCountClaimed:expectedNew,logicalJobs:rows.length,reusedFullPNGs:reused,extraMatchedReferencesIncluded:false};
 const target=path.join(out,'head-review-manifest.json');await freshJson(target,manifest);console.log(JSON.stringify(await fileRecord(target)));
}catch(error){await freshJson(path.join(out,'refusal.json'),{status:'refused',message:error.message,decodedRGBAVerified:false,visualAccepted:false});throw error;}
