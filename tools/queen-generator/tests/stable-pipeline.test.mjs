import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {STABLE_RECIPE,STABLE_MOTION_RECIPE,stableStepsForRecipe,validateStableRecipe,validateRepairPose,readMeasurements} from '../lib/stable-appearance/pipeline-stages.mjs';
import {parseArgs} from '../lib/photo-pipeline/cli.mjs';
import {headPreparationCommand} from '../lib/photo-pipeline/lib/manifest.mjs';
const fixture=()=>({recipe:{stableAppearance:structuredClone(STABLE_RECIPE),expressionComposition:'native-local-features-v1',nativePosePolicy:{}},executables:Object.fromEntries(['pythonScientific','pythonEyelids','pythonFlux','rife','cwebp'].map(k=>[k,'/runtime/'+k])),sources:Object.fromEntries(['stablePrepare','stableGuides','stableRepair','sourceSubjectCore','faceTopology','faceParserCode','faceParserWeights','rifeModel','poseMeasure','eyelidModel'].map(k=>[k,'/source/'+k]))});
test('Stable appearance explicitly replaces the lower grid and pins its repair domain',()=>{
 validateStableRecipe(fixture());assert.equal(parseArgs(['--photo','a','--output-dir','b','--until','compileStable'])['--until'],'compileStable');
 for(const change of [r=>r.recipe.lowerGrid={},r=>r.recipe.stableAppearance.degreesPerUnit=20,r=>delete r.sources.stableRepair,r=>delete r.sources.sourceSubjectCore,r=>r.recipe.expressionComposition='anchored']){const r=fixture();change(r);assert.throws(()=>validateStableRecipe(r),e=>e.code==='CONFIG');}
 const args=headPreparationCommand({semanticSubject:true}).command.args;
 for(const flag of ['--source-subject-core-sha256','--parser-code-sha256','--parser-weights-sha256'])assert.ok(args.includes(flag));
 assert.ok(!headPreparationCommand().command.args.includes('--parser-weights'));
});
test('Measured motion is an explicit pinned recipe; mixing old and new rendering contracts is rejected',()=>{
 const r=fixture();r.recipe.stableAppearance=structuredClone(STABLE_MOTION_RECIPE);validateStableRecipe(r);assert.deepEqual(stableStepsForRecipe(r.recipe.stableAppearance),['measureStable','prepareStable','compileStable']);assert.ok(stableStepsForRecipe(STABLE_RECIPE).includes('fluxStable'));r.recipe.stableAppearance.appearance=STABLE_RECIPE.appearance;assert.throws(()=>validateStableRecipe(r),e=>e.code==='CONFIG');
});
function measured(){const landmarks=Array.from({length:478},()=>[.5,.5,0]);landmarks[78]=[.4,.5,0];landmarks[308]=[.6,.5,0];return {faces:1,angles:{yaw:3,pitch:8,roll:1},landmarks};}
test('A visually improved repair cannot change the pose or introduce an open neutral mouth',()=>{
 const a=measured(),b=measured();b.angles.yaw=5.9;assert.equal(validateRepairPose(a,b).productionAccepted,false);
 b.angles.yaw=6.1;assert.throws(()=>validateRepairPose(a,b),e=>e.code==='STABLE_REPAIR_QUALITY');
 b.angles.yaw=3;b.landmarks[191]=[.45,.4,0];assert.throws(()=>validateRepairPose(a,b),e=>e.code==='STABLE_REPAIR_QUALITY');
});
test('Stable measurements bind photograph hashes, face count, model and finite coordinates',async t=>{
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-stable-measure-')));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'poses.json'),rgb={sha256:'a'.repeat(64)},r={schema:'queen.native-pose.measurements.v1',modelSha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',mediapipeVersion:'0.10.21',sourceRgbEdited:false,rows:[{...measured(),id:'native-0',imageSha256:rgb.sha256}]};
 await fs.writeFile(file,JSON.stringify(r));await readMeasurements(file,[{id:'native-0',rgb}]);
 for(const mutate of [x=>x.rows[0].imageSha256='b'.repeat(64),x=>x.rows[0].faces=2,x=>x.rows[0].landmarks[0][0]=null,x=>x.modelSha256='b'.repeat(64)]){const x=structuredClone(r);mutate(x);await fs.writeFile(file,JSON.stringify(x));await assert.rejects(readMeasurements(file,[{id:'native-0',rgb}]));}
});
