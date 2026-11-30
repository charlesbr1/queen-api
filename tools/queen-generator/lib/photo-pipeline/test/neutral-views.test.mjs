import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {png} from './fixture-stage.mjs';
import {fileRecord,readJson,freshJson,sha,tree} from '../lib/files.mjs';
import {contourAperture,measureNeutralView,validateNeutralViewPolicy,selectNeutralViews,readSelectedNeutralViews} from '../lib/neutral-views.mjs';
import {NATIVE_POSE_POLICY} from '../lib/native-pose.mjs';
import {configureNativeCaptionFixture} from './native-caption-fixture.mjs';
const contour=h=>[[0,0],[25,-h],[75,-h],[100,0],[75,h],[25,h]];
const vision=(eye=14,mouth=1)=>({imageSize:[768,768],regions:{leftEye:contour(eye),rightEye:contour(eye),innerLips:contour(mouth)}});
const request={pointId:1,yaw:0,pitch:10,prompt:'small nod'};
const retry={pointId:1,yaw:0,pitch:5,prompt:'tiny nod, open eyes, closed mouth'};
const policy=()=>({schema:'queen.head.neutral-view-policy.v1',retries:[{pointId:1,attempts:[retry]}]});
test('neutral expression measurement is scale and roll invariant and rejects unilateral closure',()=>{
 const v=vision(),transform=p=>[200+2*(p[0]*.8-p[1]*.6),150+2*(p[0]*.6+p[1]*.8)];
 for(const p of Object.values(v.regions))assert.ok(Math.abs(contourAperture(p)-contourAperture(p.map(transform)))<1e-12);
 assert.equal(measureNeutralView(v).accepted,true);v.regions.rightEye=contour(1);
 assert.deepEqual(measureNeutralView(v,vision()).reasons,['eyes-not-open']);
 assert.deepEqual(measureNeutralView(vision(14,8)).reasons,['mouth-not-neutral']);
 assert.throws(()=>contourAperture(contour(NaN)));assert.throws(()=>contourAperture(Array(6).fill([1,1])));
});
test('retry recipe is finite, explicit and bounded; same prompt cannot repeat',()=>{
 assert.equal(validateNeutralViewPolicy(policy(),[request]).retries.length,1);
 for(const change of [p=>p.retries[0].attempts.push(retry),p=>p.retries[0].attempts[0]={...retry,prompt:request.prompt},p=>p.retries[0].attempts[0]={...retry,pitch:NaN},p=>p.retries[0].pointId=9,p=>p.hidden=true]){const p=policy();change(p);assert.throws(()=>validateNeutralViewPolicy(p,[request]));}
});
test('an independent synthetic contour can corroborate closure but not an opening',()=>{
 const ids=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
 function mouthMeasurement(height){
  const landmarks=Array.from({length:478},()=>[0,0,0]);
  ids.forEach((id,i)=>{const t=i*Math.PI/10;landmarks[id]=[.5+.08*Math.cos(t),.6+height*Math.sin(t),0];});
  return {faces:1,landmarks};
 }
 const view=vision(14,7),closed=mouthMeasurement(.001),open=mouthMeasurement(.03);
 assert.equal(measureNeutralView(view).accepted,false);
 assert.ok(measureNeutralView(view,view,closed).mouthCorroboration);
 assert.equal(measureNeutralView(view,view,open).accepted,false);
 assert.equal(measureNeutralView(view,view,{...closed,faces:0}).accepted,false);
});
async function setup(t,{initialValid=false,retryValid=true,wrongSource=false,withPose=false,initialPitch=1,retryPitch=14,capture=request,poseAxis='pitch'}={}){
 const working=fileURLToPath(new URL('../.test-work/',import.meta.url));await fs.mkdir(working,{recursive:true});const dir=await fs.mkdtemp(path.join(working,'neutral-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const raw=path.join(dir,'raw'),out=path.join(dir,'vision');await fs.mkdir(raw);await fs.mkdir(out);
 const photo=path.join(dir,'original.png');await fs.writeFile(photo,png(1024));const source={role:'original-head-photo',path:photo,sha256:sha(await fs.readFile(photo))};
 await freshJson(path.join(raw,'manifest.json'),{schema:'queen.head.raw-photo-input.v1',source,frames:[capture]});
 const rgb=path.join(dir,'initial.png');await fs.writeFile(rgb,png(768));const row={...capture,rgb,sha256:sha(await fs.readFile(rgb))};
 await freshJson(path.join(out,'1.json'),vision(initialValid?14:1));let generations=0;
 const ctx={runtime:{recipe:{rawRequests:[capture],neutralViewPolicy:policy(),flux:{fixture:true},...(withPose?{nativePosePolicy:NATIVE_POSE_POLICY}:{})},sources:{flux:'fixture',poseMeasure:'pose-fixture',eyelidModel:'model-fixture'}},stagePaths:{rawManifest:raw},run:async(command,variables)=>{
  if(command.executable==='vision'){await freshJson(command.args[1],vision(command.args[0]===photo?14:retryValid?14:1));return;}
  if(command.executable==='pythonEyelids'){
   const input=(await readJson(command.args[2])).value,r=input.images[0],pitch=r.rgb.path===photo?2:r.rgb.path===rgb?initialPitch:retryPitch;
   await freshJson(command.args[6],{schema:'queen.native-pose.measurements.v1',modelSha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',mediapipeVersion:'0.10.21',sourceRgbEdited:false,rows:[{id:r.id,imageSha256:r.rgb.sha256,faces:1,angles:{pitch:0,yaw:0,roll:0,[poseAxis]:pitch}}]});return;
  }
  generations++;const m=(await readJson(variables.manifest)).value;await fs.mkdir(variables.out);const image=path.join(variables.out,'native.png');await fs.writeFile(image,png(768));
  await freshJson(path.join(variables.out,'receipt.json'),{schema:'queen.head.raw-photo-generation.v1',status:'complete',finishedUtc:'2026-10-03T00:00:00Z',manifestSha256:(await fileRecord(variables.manifest)).sha256,sourceSha256:wrongSource?'0'.repeat(64):source.sha256,recipe:ctx.runtime.recipe.flux,rawPhotoOnly:true,posedGuideUsed:false,targetPackUsed:false,frames:[{...m.frames[0],sourceSha256:source.sha256,rgb:image,sha256:sha(await fs.readFile(image))}]});
 }};
 return {ctx,out,row,generations:()=>generations};
}
test('quality pass preserves original bytes and never invokes FLUX',async t=>{
 const f=await setup(t,{initialValid:true});await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});assert.equal(f.generations(),0);f.ctx.stagePaths.visionRaw=f.out;
 assert.deepEqual(await readSelectedNeutralViews(f.ctx,[f.row]),[f.row]);
});
test('quality failure regenerates only its view and preserves the actual native receipt',async t=>{
 const f=await setup(t);await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});assert.equal(f.generations(),1);f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(rows[0].prompt,retry.prompt);assert.equal(rows[0].pitch,5);assert.ok(rows[0].nativeGeneration);assert.notEqual(rows[0].rgb,f.row.rgb);
 const proof=(await readJson(path.join(f.out,'neutral-selection.json'))).value;assert.deepEqual(proof.attempts.map(a=>a.quality.accepted),[false,true]);
 await fs.appendFile(proof.selected[0].landmarks.path,' ');await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='HASH_MISMATCH');
});
test('all refused candidates stop with evidence and never create a selected bank',async t=>{
 const f=await setup(t,{retryValid:false});await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),e=>e.code==='NATIVE_NEUTRAL_QUALITY');assert.equal(f.generations(),1);
 assert.equal((await readJson(path.join(f.out,'neutral-selection.failed.json'))).value.attempts.length,2);await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),e=>e.code==='ENOENT');
});
test('retry from another original is rejected before it can become an expression input',async t=>{
 const f=await setup(t,{wrongSource:true});await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),e=>e.code==='CONTRACT');
});
test('Open eyes do not accept a missing nod: the pose gate retries and binds its measured evidence',async t=>{
 const f=await setup(t,{initialValid:true,withPose:true});await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});assert.equal(f.generations(),1);f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.notEqual(rows[0].rgb,f.row.rgb);
 const proof=(await readJson(path.join(f.out,'neutral-selection.json'))).value;assert.deepEqual(proof.attempts.map(a=>a.quality.accepted),[true,true]);assert.deepEqual(proof.attempts.map(a=>a.pose.quality.accepted),[false,true]);
 await fs.appendFile(proof.selected[0].pose.measurement.path,' ');await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='HASH_MISMATCH');
});
test('Repeated neutral-looking head images fail with a pose-specific reason',async t=>{
 const f=await setup(t,{initialValid:true,withPose:true,retryPitch:1});await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),e=>e.code==='NATIVE_POSE_QUALITY');
 assert.equal(f.generations(),1);await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),{code:'ENOENT'});
});
test('feedback provenance cannot be substituted after native generation',async t=>{
 const f=await setup(t,{initialValid:true,withPose:true});
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 await readSelectedNeutralViews(f.ctx,[f.row]);
 const file=path.join(f.out,'neutral-selection.json'),d=(await readJson(file)).value;
 const retry=d.attempts.find(a=>a.feedback);assert.ok(retry);
 retry.feedback.commandedAxisDegrees+=1;
 await fs.writeFile(file,JSON.stringify(d));
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT'&&e.message.includes('feedback'));
});
async function mockNeutralCorrection(f){
 f.ctx.runtime.sources.expressionFlux='expression-fixture';f.ctx.runtime.recipe.nativeNeutralCorrection={schema:'queen.native-neutral-correction-policy.v1',prompt:'Open the eyes and close lips. Preserve exact head pose.'};
 f.ctx.stagePaths.fluxRaw=f.ctx.stagePaths.rawManifest;
 await freshJson(path.join(f.ctx.stagePaths.fluxRaw,'receipt.json'),{schema:'queen.head.raw-photo-generation.v1',status:'complete'});
 const prior=f.ctx.run;let corrections=0;
 f.ctx.run=async(command,variables)=>{
  if(command.executable!=='pythonFlux'||command.args?.[0]!==f.ctx.runtime.sources.expressionFlux)return prior(command,variables);
  corrections++;const m=(await readJson(variables.manifest)).value;await fs.mkdir(variables.out);const file=path.join(variables.out,m.frames[0].id+'.png');await fs.writeFile(file,png(768));
  await freshJson(path.join(variables.out,'receipt.json'),{schema:'queen.face.expression-generation.v1',status:'complete',finishedUtc:'2026-10-03T00:00:00Z',manifestSha256:(await fileRecord(variables.manifest)).sha256,rootPhoto:m.rootPhoto,posedGuideUsed:false,targetPackUsed:false,recipe:{model:'AbstractFramework/flux.2-klein-4b-4bit',revision:'4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd',mlxGen:'0.38.0',steps:4,guidance:1,seed:86,size:[768,768],inputMode:'source-native-expression-edit'},frames:[{...m.frames[0],rgb:file,sha256:sha(await fs.readFile(file))}]});
 };
 return ()=>corrections;
}
test('native neutral correction preserves a good head angle and binds both generations',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:14,retryPitch:14});
 const correctionCount=await mockNeutralCorrection(f);
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});assert.equal(correctionCount(),1);assert.equal(f.generations(),0);f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(rows[0].nativeCorrection.parent.sha256,f.row.sha256);assert.notEqual(rows[0].rgb,f.row.rgb);
 const proof=(await readJson(path.join(f.out,'neutral-selection.json'))).value;assert.equal(proof.selected[0].pose.correctionStable,true);
 await fs.appendFile(rows[0].nativeCorrection.receipt.path,' ');await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='HASH_MISMATCH');
});

test('an eye correction with a good absolute angle is rejected if it changes the parent tilt by more than three degrees',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:14,retryPitch:18});
 f.ctx.runtime.recipe.neutralViewPolicy.retries=[];
 const corrections=await mockNeutralCorrection(f);
 await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),e=>e.code==='NATIVE_POSE_QUALITY'&&e.message.includes('neutral-correction-pose-drift'));
 assert.equal(corrections(),1);assert.equal(f.generations(),0);
 const proof=(await readJson(path.join(f.out,'neutral-selection.failed.json'))).value;
 const correction=proof.attempts.at(-1);
 assert.equal(correction.quality.accepted,true);
 assert.equal(correction.pose.quality.accepted,true);
 assert.equal(correction.pose.correctionStable,false);
 await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),{code:'ENOENT'});
});

// These tests isolate the scheduler. Native receipt validation and the actual
// one-call producer have adversarial CPU tests in test_native_acquisition.py.
async function mockAcquisition(f,{acquiredValid=true}={}){
 const root=path.dirname(f.out),sources=f.ctx.runtime.sources;
 for(const key of ['flux','fluxSupport','acquisitionVerify','acquisitionFlux']){
  const file=path.join(root,key+'.fixture');await fs.writeFile(file,key);sources[key]=file;
 }
 f.ctx.stagePaths.fluxRaw=f.ctx.stagePaths.rawManifest;
 await freshJson(path.join(f.ctx.stagePaths.fluxRaw,'receipt.json'),{schema:'queen.head.raw-photo-generation.v1',status:'complete'});
 f.ctx.runtime.recipe.nativeAcquisition={schema:'queen.head.acquisition-policy.v1',attempts:1,prompt:'Use the first image pose and second image eye identity. Open eyes naturally, retain closed lips.'};
 const prior=f.ctx.run;let calls=0,acquiredImage;
 f.ctx.run=async(command,variables)=>{
  if(command.executable==='vision'&&command.args[0]===acquiredImage){await freshJson(command.args[1],vision(acquiredValid?14:1));return;}
  if(command.args?.[0]===sources.acquisitionFlux){
   calls++;const m=(await readJson(variables.manifest)).value;assert.equal(m.guide.kind,'raw');assert.ok(m.guide.manifest.sha256);
   await fs.mkdir(variables.out);acquiredImage=path.join(variables.out,'acquired.png');await fs.writeFile(acquiredImage,png(768,170));const output=await fileRecord(acquiredImage),guide=(await readJson(m.guide.receipt.path)).value.frames?.[0];
   const inventory=[m.rootPhoto,await fileRecord(guide?.rgb??f.row.rgb),output].map(r=>({...r})).sort((a,b)=>a.path.localeCompare(b.path));
   // CPU scheduler fixture; production verifier rechecks the full provenance.
   await freshJson(path.join(variables.out,'observation.json'),{schema:'queen.head.acquisition-observation.v1',rootPhoto:m.rootPhoto,request:m.request,references:[{role:'pose-guide',image:await fileRecord(guide?.rgb??f.row.rgb)},{role:'identity',image:m.rootPhoto}],output,provenance:{kind:'native-acquisition'},inventory});return;
  }
  if(command.args?.[0]===sources.acquisitionVerify){
   const args=command.args,doc=await readJson(args[args.indexOf('--observation')+1]),mapping=(await readJson(args[args.indexOf('--mapping')+1])).value;
   const original=doc.value.output,image=mapping.find(c=>c.origin.path===original.path).local;acquiredImage=image.path;
   await freshJson(args[args.indexOf('--output')+1],{schema:'queen.head.acquisition-verification.v1',documentSha256:doc.record.sha256,result:{rootPhoto:doc.value.rootPhoto,request:doc.value.request,inventory:doc.value.inventory,image,correctionStableNotClaimed:true}});return;
  }
  return prior(command,variables);
 };
 return ()=>calls;
}
test('one acquisition runs after a later native retry first supplies valid pose and closed lips',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:1,retryPitch:14,retryValid:false});const calls=await mockAcquisition(f);
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});
 assert.equal(f.generations(),1);assert.equal(calls(),1);f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.ok(rows[0].nativeAcquisition);assert.equal(rows[0].nativeCorrection,undefined);
 const selection=(await readJson(path.join(f.out,'neutral-selection.json'))).value;assert.equal(selection.selected[0].pose.correctionStable,undefined);assert.deepEqual(selection.attempts.map(a=>a.kind??'raw'),['raw','raw','native-acquisition']);
});
test('refused acquisition stops before any remaining global retry',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:14,retryPitch:14,retryValid:false});const calls=await mockAcquisition(f,{acquiredValid:false});
 // The initial raw guide uses its initial receipt rather than a retry receipt.
 f.ctx.runtime.recipe.nativeNeutralCorrection={schema:'queen.native-neutral-correction-policy.v1',prompt:'This correction must not run after acquisition'};f.ctx.runtime.sources.expressionFlux='forbidden-correction';
 const initialReceipt=path.join(f.ctx.stagePaths.fluxRaw,'receipt.json');await fs.writeFile(initialReceipt,JSON.stringify({schema:'queen.head.raw-photo-generation.v1',status:'complete',frames:[f.row]}));
 await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),e=>e.code==='NATIVE_NEUTRAL_QUALITY');assert.equal(calls(),1);assert.equal(f.generations(),0);
 const selection=(await readJson(path.join(f.out,'neutral-selection.failed.json'))).value;assert.deepEqual(selection.attempts.map(a=>a.kind??'raw'),['raw','native-acquisition']);
});

test('an expression-only refusal preserves measured-pose feedback and authentic replay',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:22,retryPitch:16});
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const proof=(await readJson(path.join(f.out,'neutral-selection.json'))).value;
 assert.equal(proof.attempts[0].pose.quality.accepted,true);
 assert.equal(proof.attempts[0].quality.accepted,false);
 assert.equal(proof.attempts[1].feedback.measuredDelta.pitch,20);
 assert.match(proof.attempts[1].request.prompt,/Lower the entire face/);
 await readSelectedNeutralViews(f.ctx,[f.row]);
});


test('pose retries verify their measured instruction separately from the expanded caption',async t=>{
 const f=await setup(t,{withPose:true,initialValid:true});const calls=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(calls.length,1);assert.match(rows[0].prompt,/^Photograph:/);
 const file=path.join(f.out,'neutral-selection.json'),s=(await readJson(file)).value;
 s.attempts[1].promptExpansion=s.attempts[1].nativeGeneration.receipt;await fs.writeFile(file,JSON.stringify(s));
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT');
});
test('neutral correction expands only its instruction and preserves the measured parent binding',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:14,retryPitch:14}),count=await mockNeutralCorrection(f);
 const calls=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(count(),1);assert.equal(calls.length,1);
 assert.equal(rows[0].nativeCorrection.parent.sha256,f.row.sha256);assert.ok(rows[0].nativeCorrection.promptExpansion);
});
test('acquisition captions keep the pose-guide then identity order and one-attempt budget',async t=>{
 const f=await setup(t,{withPose:true,initialPitch:14,retryPitch:14,retryValid:false}),count=await mockAcquisition(f);
 const calls=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(count(),1);assert.equal(calls.length,1);
 assert.ok(rows[0].nativeAcquisition.promptExpansion);
 const input=(await readJson(calls[0].command.args[2])).value.frames[0];
 assert.equal(input.references[0].path,f.row.rgb);assert.match(input.references[1].path,/original.png$/);
});


test('separated retry wording is replayed from the selected policy and cannot be relabelled as legacy',async t=>{
 const f=await setup(t,{withPose:true,initialValid:true});await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-separated-v1';
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.match(rows[0].prompt,/Independently of the head orientation/);
 assert.match(rows[0].prompt,/pupils directed at the viewer/);
 delete f.ctx.runtime.recipe.nativePoseInstructionPolicy;
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT');
});


test('all initial views are diagnosed before a first-route failure spends its retry',async t=>{
 const f=await setup(t,{retryValid:false}),second={...f.row,pointId:2,prompt:'another native pose'};
 f.ctx.runtime.recipe.rawRequests.push({...request,pointId:2,prompt:second.prompt});
 await freshJson(path.join(f.out,'2.json'),vision());
 const prior=f.ctx.run;let beforePhoto;
 f.ctx.run=async(command,variables)=>{
  if(command.executable==='pythonFlux')beforePhoto=(await readJson(path.join(f.out,'initial-neutral-measurements.json'))).value;
  return prior(command,variables);
 };
 await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row,second],async()=>{}),e=>e.code==='NATIVE_NEUTRAL_QUALITY');
 assert.deepEqual(beforePhoto.rows.map(r=>[r.pointId,r.quality.accepted]),[[1,false],[2,true]]);
 assert.equal(f.generations(),1);
 const failed=(await readJson(path.join(f.out,'neutral-selection.failed.json'))).value;
 assert.equal(failed.initialAssessment.sha256,(await fileRecord(path.join(f.out,'initial-neutral-measurements.json'))).sha256);
 assert.deepEqual(failed.attempts.map(a=>a.pointId),[1,1]);
 await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),{code:'ENOENT'});
});

test('a rewritten initial assessment cannot falsify a measured pose even with a new digest',async t=>{
 const f=await setup(t,{withPose:true,initialValid:true});
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const file=path.join(f.out,'neutral-selection.json'),selection=(await readJson(file)).value;
 const assessment=(await readJson(selection.initialAssessment.path)).value;
 assessment.rows[0].pose.quality.accepted=true;
 await fs.writeFile(selection.initialAssessment.path,JSON.stringify(assessment));
 selection.initialAssessment=await fileRecord(selection.initialAssessment.path);
 await fs.writeFile(file,JSON.stringify(selection));
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT'&&e.message.includes('Initial pose assessment'));
});

test('adaptive retry commands are replayed and cannot be relabelled with the narrower policy',async t=>{
 const f=await setup(t,{withPose:true,initialValid:true});await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-adaptive-command-v1';
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.match(rows[0].prompt,/Independently of the head orientation/);
 assert.match(rows[0].prompt,/pupils directed at the viewer/);
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-separated-v1';
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT');
});


test('perspective retry survives authenticated readback, preserves valid routes and rejects provenance tampering',async t=>{
 const capture={pointId:1,yaw:-22,pitch:0,prompt:'left rotation'};
 const f=await setup(t,{capture,poseAxis:'yaw',initialValid:true,withPose:true,initialPitch:-6,retryPitch:-20});
 const calls=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-perspective-retry-v1';
 const valid={...f.row,pointId:2,yaw:0,pitch:14,prompt:'valid independent view'};
 f.ctx.runtime.recipe.rawRequests.push({...valid,rgb:undefined,sha256:undefined});
 await freshJson(path.join(f.out,'2.json'),vision());
 const prior=f.ctx.run;
 f.ctx.run=async(command,variables)=>{
  if(command.executable!=='pythonEyelids')return prior(command,variables);
  const input=(await readJson(command.args[2])).value,r=input.images[0];
  if(!r.id.includes('view-2'))return prior(command,variables);
  await freshJson(command.args[6],{schema:'queen.native-pose.measurements.v1',modelSha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',mediapipeVersion:'0.10.21',sourceRgbEdited:false,rows:[{id:r.id,imageSha256:r.rgb.sha256,faces:1,angles:{yaw:2,pitch:14,roll:0}}]});
 };
 await selectNeutralViews(f.ctx,f.out,[f.row,valid],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row,valid]);assert.equal(f.generations(),1);assert.equal(calls.length,1);
 assert.equal(rows[1].rgb,valid.rgb);assert.equal(rows[1].prompt,valid.prompt);
 const file=path.join(f.out,'neutral-selection.json'),saved=await fs.readFile(file),proof=JSON.parse(saved);
 const attempt=proof.attempts.find(a=>a.feedback);assert.equal(attempt.feedback.instructionKind,'nose-cheek-perspective');assert.equal(attempt.feedback.commandedAxisDegrees,null);
 assert.match(rows[0].prompt,/far cheek is partly hidden/);assert.ok(rows[0].nativeGeneration.promptExpansion);
 attempt.feedback.commandedAxisDegrees=22;await fs.writeFile(file,JSON.stringify(proof));
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row,valid]),e=>e.code==='CONTRACT');
 await fs.writeFile(file,saved);f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-adaptive-command-v1';
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row,valid]),e=>e.code==='CONTRACT');
});


test('downward retry binds the original, guard and qualitative provenance on readback',async t=>{
 const f=await setup(t,{initialValid:true,withPose:true,initialPitch:4,retryPitch:13});
 const calls=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-cardinal-retry-v1';
 f.ctx.runtime.recipe.nativeCaptionGuardPolicy='preserve-head-framing-v1';
 await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 const rows=await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(f.generations(),1);assert.equal(calls.length,1);
 const input=(await readJson(calls[0].command.args[2])).value;
 const original=(await readJson(path.join(f.ctx.stagePaths.rawManifest,'manifest.json'))).value.source;
 assert.equal(input.frames[0].references.length,1);assert.equal(input.frames[0].references[0].sha256,original.sha256);
 const file=path.join(f.out,'neutral-selection.json'),saved=await fs.readFile(file),proof=JSON.parse(saved),attempt=proof.attempts.find(a=>a.feedback);
 assert.equal(attempt.feedback.instructionKind,'bowed-head-perspective');assert.equal(attempt.feedback.commandedAxisDegrees,null);
 assert.match(rows[0].prompt,/chin very close to the chest/);
 const guard=(await readJson(attempt.promptExpansion.path,{expected:attempt.promptExpansion})).value;
 assert.equal(guard.schema,'queen.native-caption-framing-evidence.v1');assert.equal(guard.attempts.length,1);
 attempt.feedback.instructionKind='numeric-head-and-gaze';await fs.writeFile(file,JSON.stringify(proof));
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT');
 await fs.writeFile(file,saved);f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-perspective-retry-v1';
 await assert.rejects(readSelectedNeutralViews(f.ctx,[f.row]),e=>e.code==='CONTRACT');
});
test('failed downward cue spends no extra photo slots and records all three bounded refusals',async t=>{
 const f=await setup(t,{initialValid:true,withPose:true,initialPitch:4,retryPitch:5});
 const calls=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-cardinal-retry-v1';f.ctx.runtime.recipe.nativeCaptionGuardPolicy='preserve-head-framing-v1';
 f.ctx.runtime.recipe.neutralViewPolicy.retries[0].attempts=[1,2,3].map(i=>({...retry,prompt:'bounded retry '+i}));
 await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),e=>e.code==='NATIVE_POSE_QUALITY');
 assert.equal(f.generations(),3);assert.equal(calls.length,3);
 const p=(await readJson(path.join(f.out,'neutral-selection.failed.json'))).value;
 assert.equal(p.attempts.length,4);assert.equal(p.selected.length,0);
 assert.deepEqual(p.attempts.slice(1).map(a=>a.feedback.instructionKind),['bowed-head-perspective','numeric-head-and-gaze','numeric-head-and-gaze']);
 assert.equal(p.attempts[2].feedback.commandedAxisDegrees,14);assert.equal(p.attempts[2].feedback.numericFeedbackBasis,'target-after-qualitative');
 assert.ok(p.attempts.every(a=>!a.pose.quality.accepted));
 await assert.rejects(fs.stat(path.join(f.out,'neutral-selection.json')),{code:'ENOENT'});
});

async function pausedRetry(t){
 const f=await setup(t,{initialValid:true,withPose:true});
 const captions=await configureNativeCaptionFixture(f.ctx,path.dirname(f.out));
 f.ctx.runtime.recipe.nativeCaptionGuardPolicy='preserve-head-framing-v1';
 const run=f.ctx.run;let paused=false;
 f.ctx.run=async(command,variables,execution)=>{
  if(command.executable==='vision'&&command.args[0].includes('/retry-')&&!paused){paused=true;throw Object.assign(Error('user pause after complete photo'),{code:'USER_PAUSE'});}
  return run(command,variables,execution);
 };
 await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}),{code:'USER_PAUSE'});
 assert.equal(f.generations(),1);assert.equal(captions.length,1);
 const seal=async()=>{f.ctx.resumeNeutralFiles=new Map((await tree(f.out)).map(r=>[path.join(f.out,r.file),r]));};
 await seal();f.ctx.run=async(command,variables,execution)=>{
  if(command.executable==='vision'&&f.ctx.resumeNeutralFiles.has(command.args[1]))return;
  return run(command,variables,execution);
 };
 return {...f,captions,seal};
}
test('a paused completed retry is requalified with no new photograph or caption and unchanged first-pass refusal',async t=>{
 const f=await pausedRetry(t);await selectNeutralViews(f.ctx,f.out,[f.row],async()=>{});f.ctx.stagePaths.visionRaw=f.out;
 await readSelectedNeutralViews(f.ctx,[f.row]);assert.equal(f.generations(),1);assert.equal(f.captions.length,1);
 const s=(await readJson(path.join(f.out,'neutral-selection.json'))).value;
 assert.deepEqual(s.attempts.map(a=>a.pose.quality.accepted),[false,true]);assert.equal(s.attempts[1].attempt,1);
});
test('resumption refuses changed pixels, incomplete receipts or changed instructions without spending another photo',async t=>{
 for(const kind of ['pixels','receipt','instruction']){
  const f=await pausedRetry(t),file=path.join(f.out,'retry-1-1/native/receipt.json'),r=(await readJson(file)).value;
  if(kind==='pixels')await fs.appendFile(r.frames[0].rgb,'changed');
  if(kind==='receipt'){r.status='running';await fs.writeFile(file,JSON.stringify(r));await f.seal();}
  if(kind==='instruction')f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-separated-v1';
  await assert.rejects(selectNeutralViews(f.ctx,f.out,[f.row],async()=>{}));assert.equal(f.generations(),1);assert.equal(f.captions.length,1);
 }
});
