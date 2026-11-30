import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {verifyObservationSelection,readAcceptedObservation} from '../lib/portrait-authoring/selection-evidence.mjs';

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'queen-selection-')));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const save = async (file, value) => {await fs.mkdir(path.dirname(file), {recursive:true});
    await fs.writeFile(file, JSON.stringify(value));return fileRecord(file);};
  const source = await save(path.join(root, 'original.json'), {fixture:'source'});
  const groups = ['front','left','up','right','down','mandible','floor-left','floor-right','floor-down'];
  const config = {schema:'queen.observation-work.v1',subject:'fixture',source,rootPhoto:source,groups,jobs:[]};
  const report = {status:'complete',acceptedObservations:44,uniqueNativePhotographs:44,frames:[],rejectedRoles:[]};
  const input = path.join(root,'measured-inputs.json');
  const measured = {schema:'queen.oral-observations.v1',subject:config.subject,source,
    acceptedObservations:44,uniqueNativePhotographs:44,qualityPolicy:'queen.oral-quality-policy.v1',measurements:[]};
  const selected = [];
  for (const [groupIndex, group] of groups.entries()) {
    const reference = {id:group+'-reference',reference:true,rgb:source,points:[[groupIndex,1]]};
    const rows = [reference], observationEvidence = [];
    for (let i=0;i<(groupIndex<5?8:1);i++) {
      const key = group+'-'+i, id = group==='mandible'?'cached-open-alias':key;
      const job = {key,group,frame:{id:key,input:source,expression:{jawOpen:1,mouthWidth:0}},referenceNode:{image:source.path,sha256:source.sha256}};
      const folder = path.join(root,'attempts',key,'0');
      const image = await save(path.join(folder,'photo.json'), {fixture:'photo',key});
      const row = {id,reference:false,rgb:image,points:[[i,2]]};rows.push(row);
      const requested = {id,input:source,expression:job.frame.expression,prompt:'Parted lips.'};
      const request = await save(path.join(folder,'request.json'), {schema:'queen.face.expression-input.v1',rootPhoto:source,frames:[requested]});
      const receipt = await save(path.join(folder,'receipt.json'), {schema:'queen.face.expression-generation.v1',status:'complete',rootPhoto:source,
        frames:[{...requested,rgb:image.path,sha256:image.sha256}]});
      const measurement = await save(path.join(folder,'measurement.json'), {schema:'queen.native-mouth-grid.measurements.v1',
        sourceRgbEdited:false,geometryEdited:false,manifest:request,generationReceipt:receipt,reference:source,rows:[reference,row]});
      const qualityValue = {schema:'queen.oral-frame-quality.v1',policy:{schema:'queen.oral-quality-policy.v1'},
        status:'accepted',reasons:[],metrics:{openingPixels:8},id,sourceSha256:image.sha256};
      const quality = await save(path.join(folder,'quality.json'), qualityValue);
      const decision = {request,receipt,image,measurement,quality};
      observationEvidence.push(await save(path.join(folder,'decision.json'), decision));
      const frame = {key,status:'accepted',acceptedAttempt:1,attempts:[{attempt:1,status:'accepted',sourceId:id,evidence:decision,metrics:qualityValue.metrics}]};
      config.jobs.push(job);report.frames.push(frame);selected.push({job,frame,decision,folder,qualityValue});
    }
    const file = path.join(root,group+'.json');const record=await save(file,{schema:'queen.native-mouth-grid.measurements.v1',
      sourceRgbEdited:false,geometryEdited:false,rows,observationEvidence});
    measured.measurements.push({angle:group,file,sha256:record.sha256});
  }
  await save(input,measured);
  async function alterGroup(index, mutate) {const entry=measured.measurements[index],v=JSON.parse(await fs.readFile(entry.file));mutate(v);
    entry.sha256=(await save(entry.file,v)).sha256;await save(input,measured);}
  return {root,config,report,input,measured,selected,save,alterGroup};
}

test('all 44 exact decisions bind grouped measurements, including a native cache alias',async t=>{
  const f=await fixture(t);assert.deepEqual(await verifyObservationSelection(f),{acceptedObservations:44,uniqueNativePhotographs:44,groups:9});
});
test('rehashed grouped geometry or swapped evidence cannot replace accepted observations',async t=>{
  for (const mutate of [g=>g.rows[1].points[0][0]+=1,g=>g.rows.reverse(),g=>g.observationEvidence.reverse()]) {
    const f=await fixture(t);await f.alterGroup(0,mutate);
    await assert.rejects(verifyObservationSelection(f),/grouped rows differ|decision inventory differs/);
  }
});
test('a rejected decision cannot be promoted by editing the accepted summary and its hashes',async t=>{
  const f=await fixture(t),s=f.selected[0];s.qualityValue.status='rejected';s.qualityValue.reasons=[{code:'unusable-upper-enamel'}];
  s.decision.quality=await f.save(s.decision.quality.path,s.qualityValue);
  const r=await f.save(path.join(s.folder,'decision.json'),s.decision);
  await f.alterGroup(0,g=>g.observationEvidence[0]=r);
  await assert.rejects(verifyObservationSelection(f),/quality decision differs/);
});
test('source identity, role input and incomplete coverage fail before calibration',async t=>{
  for (const mutate of [f=>f.measured.subject='other',f=>f.config.jobs[0].frame.input={...f.config.source,sha256:'0'.repeat(64)},
    f=>f.report.acceptedObservations=43,f=>f.report.frames[1]=f.report.frames[0]]) {
    const f=await fixture(t);mutate(f);await f.save(f.input,f.measured);
    await assert.rejects(verifyObservationSelection(f),/Oral selection:/);
  }
});
test('per-role reference measurements must agree even when the RGB hash is identical',async t=>{
  const f=await fixture(t),s=f.selected[1],m=JSON.parse(await fs.readFile(s.decision.measurement.path));
  m.rows[0].points[0][0]+=1;s.decision.measurement=await f.save(s.decision.measurement.path,m);
  const r=await f.save(path.join(s.folder,'decision.json'),s.decision);
  await f.alterGroup(0,g=>g.observationEvidence[1]=r);
  await assert.rejects(verifyObservationSelection(f),/reference measurements disagree/);
});

async function addCaptionEvidence(f,timeouts={captionTimeoutSeconds:900,photographTimeoutSeconds:1800}) {
  const s = f.selected[0], dir = path.join(s.folder, 'caption');
  const source = f.config.source;
  const requestValue = {schema:'queen.flux3-prompt-input.v1',frames:[{id:s.frame.attempts[0].sourceId,
    prompt:'Separate her lips.',references:[source]}]};
  const config = {schema:'queen.oral-prompt-expansion.v1',...timeouts,
    backend:source,helper:source,interpreter:source,environment:source,support:[source]};
  const binding = await f.save(path.join(dir,'binding.json'),{configuration:config,request:requestValue});
  const request = await f.save(path.join(dir,'request.json'),requestValue);
  const invocation = await f.save(path.join(dir,'invocation.json'),{binding,request,maximumSeconds:config.captionTimeoutSeconds});
  const captionPath = path.join(dir,'caption.txt');await fs.writeFile(captionPath,'Parted lips.\n');
  let caption = await fileRecord(captionPath);
  const receiptValue = {schema:'queen.flux3-prompt-expansion.v1',status:'complete',request,
    backend:config.backend,helper:config.helper,recipe:{policy:'bfl-i2i-mlx-greedy-language-q4-v1'},photographsGenerated:0,
    frames:[{id:requestValue.frames[0].id,instruction:requestValue.frames[0].prompt,
      references:[{source,captionInput:source}],caption,generatedTokens:3,seconds:1}]};
  async function refresh() {
    caption=await fileRecord(captionPath);receiptValue.frames[0].caption=caption;
    const receipt=await f.save(path.join(dir,'receipt.json'),receiptValue);
    s.decision.promptExpansion=await f.save(path.join(dir,'evidence.json'),{binding,request,invocation,receipt,caption});
    const decision=await f.save(path.join(s.folder,'decision.json'),s.decision);
    await f.alterGroup(0,g=>g.observationEvidence[0]=decision);
  }
  await refresh();return {captionPath,receiptValue,refresh};
}
test('complete caption, native reference and photographed verbatim text are checked before calibration',async t=>{
  const f=await fixture(t);await addCaptionEvidence(f);
  assert.equal((await verifyObservationSelection(f)).acceptedObservations,44);
});
test('a changed nested caption is rejected even when its top-level evidence file is unchanged',async t=>{
  const f=await fixture(t),p=await addCaptionEvidence(f);await fs.writeFile(p.captionPath,'Different caption.\n');
  await assert.rejects(verifyObservationSelection(f),/hash or length differs/);
});
test('rehashing caption evidence cannot attach a different prompt to an accepted photograph',async t=>{
  const f=await fixture(t),p=await addCaptionEvidence(f);await fs.writeFile(p.captionPath,'Different caption.\n');await p.refresh();
  await assert.rejects(verifyObservationSelection(f),/photographic prompt differs from complete caption/);
});
test('rehashing an incomplete caption or a different source does not qualify its photograph',async t=>{
  for (const alter of [p=>p.receiptValue.status='running',p=>p.receiptValue.frames[0].references[0].source={path:'elsewhere',sha256:'0'.repeat(64)},
    p=>p.receiptValue.frames[0].instruction='Different instruction.',p=>p.receiptValue.frames[0].generatedTokens=0]) {
    const f=await fixture(t),p=await addCaptionEvidence(f);alter(p);await p.refresh();
    await assert.rejects(verifyObservationSelection(f),/caption receipt differs|caption source or completion differs/);
  }
});

test('identical native input bytes in a new work directory retain the original cache provenance',async t=>{
 const f=await fixture(t),s=f.selected[0],copy=path.join(f.root,'new-native-copy.json');
 const original=s.job.frame.input;await fs.copyFile(original.path,copy);s.job.frame.input=await fileRecord(copy);
 assert.equal(s.job.frame.input.sha256,original.sha256);assert.notEqual(s.job.frame.input.path,original.path);
 assert.equal((await verifyObservationSelection(f)).acceptedObservations,44);
 const request=JSON.parse(await fs.readFile(s.decision.request.path));assert.equal(request.frames[0].input.path,original.path);
});
test('an input pathname with falsely declared copied bytes fails authentication',async t=>{
 const f=await fixture(t),s=f.selected[0],copy=path.join(f.root,'different-native-copy.json');await fs.writeFile(copy,'different photograph');
 s.job.frame.input={...s.job.frame.input,path:copy};
 await assert.rejects(verifyObservationSelection(f),{code:'HASH_MISMATCH'});
});

test('new frontal selections require upper material proof bound to their native compiled reference',async t=>{
 const f=await fixture(t),s=f.selected[0];s.job.kind='grid';s.job.angle='front';
 f.config.nativeUpperReference={sourceRgbSha256:f.config.source.sha256,fitReceipt:f.config.source};
 const args={root:f.root,config:f.config,job:s.job,frame:s.frame};
 const proof={kind:'delivery-upper-material-probe-v1',status:'accepted',sourceRgbSha256:s.decision.image.sha256,
   nativeUpperReference:f.config.nativeUpperReference,sourceChartSha256:'a'.repeat(64)};
 const publish=async value=>{s.qualityValue.features={upperMaterialSupport:value};
   s.decision.quality=await f.save(s.decision.quality.path,s.qualityValue);await f.save(path.join(s.folder,'decision.json'),s.decision);};
 for(const value of [undefined,{...proof,status:'rejected'},{...proof,sourceRgbSha256:'0'.repeat(64)},
   {...proof,nativeUpperReference:{...proof.nativeUpperReference,sourceRgbSha256:'0'.repeat(64)}},{...proof,sourceChartSha256:null}]){
   await publish(value);await assert.rejects(readAcceptedObservation(args),/native upper material proof differs/);
 }
 await publish(proof);assert.equal((await readAcceptedObservation(args)).row.rgb.sha256,s.decision.image.sha256);
});

async function separatedFixture(t) {
 const f=await fixture(t);
 f.config.oralStrategy='separate-oral-materials-v1';f.config.groups=f.config.groups.slice(0,5);f.config.jobs=f.config.jobs.slice(0,40);
 f.report.frames=f.report.frames.slice(0,40);f.selected=f.selected.slice(0,40);
 Object.assign(f.report,{oralStrategy:f.config.oralStrategy,acceptedObservations:40,uniqueNativePhotographs:40,materialStatus:'pending-independent-acquisition',publicationReady:false});
 Object.assign(f.measured,{schema:'queen.oral-observations.v2',oralStrategy:f.config.oralStrategy,acceptedObservations:40,uniqueNativePhotographs:40,materialStatus:'pending-independent-acquisition',measurements:f.measured.measurements.slice(0,5)});
 for(const s of f.selected){
  s.job.kind='grid';s.qualityValue.components={pose:{status:'accepted',reasons:[]},material:{status:'not-required',reasons:[]}};
  s.frame.attempts[0].components=s.qualityValue.components;
  s.frame.poseAdmission={kind:'separate-pose-v1',status:'accepted',materialStatus:'pending',sourceSha256:s.decision.image.sha256};
  s.decision.quality=await f.save(s.decision.quality.path,s.qualityValue);
  const r=await f.save(path.join(s.folder,'decision.json'),s.decision);
  const group=f.config.groups.indexOf(s.job.group),i=f.config.jobs.filter(j=>j.group===s.job.group).indexOf(s.job);
  await f.alterGroup(group,g=>g.observationEvidence[i]=r);
 }
 f.refuseMaterial=async()=>{
  const s=f.selected[0],reasons=[{code:'unusable-upper-enamel',detail:'No connected crown row'}];
  Object.assign(s.qualityValue,{status:'rejected',reasons,components:{pose:{status:'accepted',reasons:[]},material:{status:'rejected',reasons}}});
  Object.assign(s.frame.attempts[0],{status:'rejected',reasons,components:s.qualityValue.components});
  s.decision.quality=await f.save(s.decision.quality.path,s.qualityValue);
  const r=await f.save(path.join(s.folder,'decision.json'),s.decision);await f.alterGroup(0,g=>g.observationEvidence[0]=r);
 };
 return f;
}
test('separate strategy retains forty exact poses without promoting rejected enamel',async t=>{
 const f=await separatedFixture(t);await f.refuseMaterial();
 assert.deepEqual(await verifyObservationSelection(f),{acceptedObservations:40,uniqueNativePhotographs:40,groups:5});
 assert.equal(f.selected[0].qualityValue.status,'rejected');assert.equal(f.report.publicationReady,false);
});
test('material-pending evidence cannot be consumed as legacy complete observations',async t=>{
 const f=await separatedFixture(t);await f.refuseMaterial();delete f.config.oralStrategy;
 await assert.rejects(verifyObservationSelection(f),/complete role configuration/);
});
test('separate admission cannot excuse a pose failure, missing proof or publication flag',async t=>{
 for(const fault of ['pose','proof','publication']){
  const f=await separatedFixture(t);await f.refuseMaterial();const s=f.selected[0];
  if(fault==='pose'){
   s.qualityValue.components.pose={status:'rejected',reasons:[{code:'yaw-drift'}]};
   s.decision.quality=await f.save(s.decision.quality.path,s.qualityValue);
   const r=await f.save(path.join(s.folder,'decision.json'),s.decision);await f.alterGroup(0,g=>g.observationEvidence[0]=r);
  }else if(fault==='proof')delete s.frame.poseAdmission;else f.report.publicationReady=true;
  await assert.rejects(verifyObservationSelection(f),/pose admission differs|cannot certify material/);
 }
});

import {assessReaderAperture,READER_APERTURE_CONTRACT} from '../lib/portrait-authoring/reader-aperture.mjs';
test('reader aperture proof is recomputed before a selected pose can enter calibration',async t=>{
 const f=await fixture(t),s=f.selected[0];s.job.kind='grid';s.job.angle='front';s.job.readerAperture=READER_APERTURE_CONTRACT;
 const m=JSON.parse(await fs.readFile(s.decision.measurement.path));
 for(const [i,row]of m.rows.entries()){
  row.opening=i;row.width=0;row.landmarks=Array.from({length:478},()=>[0,0,0]);
  for(const [id,x]of [[33,280],[133,320],[362,440],[263,480],[468,300],[473,460]])row.landmarks[id]=[x/768,360/768,0];
  const outer=Array.from({length:14},()=>[380,500]);outer[13]=[320,500];outer[7]=[440,500];const g=i?44:2;
  row.vision={regions:{outerLips:outer,innerLips:[[350,500-g/2],[380,500-g/2],[410,500-g/2],[410,500+g/2],[380,500+g/2],[350,500+g/2]]}};
 }
 s.decision.measurement=await f.save(s.decision.measurement.path,m);
 s.qualityValue.features={readerApertureSupport:assessReaderAperture(m.rows[1],m.rows[0])};
 const refresh=async()=>{s.decision.quality=await f.save(s.decision.quality.path,s.qualityValue);await f.save(path.join(s.folder,'decision.json'),s.decision);};
 await refresh();const args={root:f.root,config:f.config,job:s.job,frame:s.frame};
 assert.equal((await readAcceptedObservation(args)).row.rgb.sha256,m.rows[1].rgb.sha256);
 s.qualityValue.features.readerApertureSupport.requiredIncreaseIOD=0;await refresh();
 await assert.rejects(readAcceptedObservation(args),/reader aperture support differs/);
});

test('an attempt-bounded caption remains authenticated before archive assembly',async t=>{
 const f=await fixture(t);
 await addCaptionEvidence(f,{deadlinePolicy:'attempt-bounded-v1',captionTimeoutSeconds:null,photographTimeoutSeconds:null});
 await verifyObservationSelection(f);
});


test('fixed oral proof is authenticated before calibration and cannot rewrite photographed instructions',async t=>{
 const f=await fixture(t),s=f.selected[0],requested=JSON.parse(await fs.readFile(s.decision.request.path)).frames[0];
 const proof={schema:'queen.oral-fixed-prompt-evidence.v1',configuration:{schema:'queen.oral-fixed-prompts.v1',instructionPolicy:'fixed-natural-lip-pose-v1',captionTimeoutSeconds:900,photographTimeoutSeconds:1800},
  request:requested,reference:f.config.source,captionsGenerated:0,seconds:0,photographsGenerated:0};
 async function refresh(){
  s.decision.promptExpansion=await f.save(path.join(s.folder,'fixed-prompt.json'),proof);
  const decision=await f.save(path.join(s.folder,'decision.json'),s.decision);
  await f.alterGroup(0,g=>g.observationEvidence[0]=decision);
 }
 await refresh();assert.equal((await verifyObservationSelection(f)).acceptedObservations,44);
 for(const alter of [p=>p.request.prompt='Rewritten after generation',p=>p.configuration.backend=f.config.source,p=>p.seconds=2,p=>p.reference={...p.reference,sha256:'0'.repeat(64)}]){
  const original=structuredClone(proof);alter(proof);await refresh();
  await assert.rejects(verifyObservationSelection(f),/fixed instruction or reference differs/);
  for(const key of Object.keys(proof))delete proof[key];Object.assign(proof,original);
 }
});


test('a new photograph under the fixed policy cannot omit its prompt proof',async t=>{
 const {readAcceptedObservation}=await import('../lib/portrait-authoring/selection-evidence.mjs');
 const f=await fixture(t),s=f.selected[0];
 f.config.promptExpansion={schema:'queen.oral-fixed-prompts.v1',instructionPolicy:'fixed-natural-lip-pose-v1',captionTimeoutSeconds:900,photographTimeoutSeconds:1800};
 s.frame.attempts[0].cache=false;
 await assert.rejects(readAcceptedObservation({root:f.root,config:f.config,job:s.job,frame:s.frame,report:f.report}),/missing fixed prompt proof/);
});
