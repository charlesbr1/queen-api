// Explicit post-native stages. A generated guide is never a native observation.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,freshJson,canonical,within} from '../photo-pipeline/lib/files.mjs';
import {imageRecord} from '../photo-pipeline/lib/images.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
import {nativeMouthAperture} from '../photo-pipeline/lib/neutral-views.mjs';
import {buildStableAppearance} from './build.mjs';
import {decodeStableAppearance} from './codec.mjs';

export const STABLE_STEPS=Object.freeze(['measureStable','prepareStable','guideStable','fluxStable','compileStable']);
export const STABLE_RECIPE=Object.freeze({schema:'queen.stable-appearance.recipe.v2',surface:'reference-depth-v1',appearance:'reference-photo-v1',expressions:'surface-attached-reference-v1',sourceMaskRefinement:'semantic-subject-support-v1',headGridExterior:'reference-v1',degreesPerUnit:9,maximumRepairPoseDrift:3,repairControls:[[0,-.5],[-.5,0],[.5,0],[0,.5],[-.25,-.25],[.25,-.25],[-.25,.25],[.25,.25]]});
export const STABLE_MOTION_RECIPE=Object.freeze({...STABLE_RECIPE,schema:'queen.stable-appearance.recipe.v3',surface:'continuous-reference-depth-v1',appearance:'bounded-native-lateral-v1',expressions:'surface-attached-reference-v2',motionRig:'measured-face-motion-v1',repairControls:[]});
export const stableStepsForRecipe=recipe=>recipe?.motionRig==='measured-face-motion-v1'?['measureStable','prepareStable','compileStable']:[...STABLE_STEPS];
const MODEL_SHA='64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';
export function validateStableRecipe(runtime){
 requireThat([STABLE_RECIPE,STABLE_MOTION_RECIPE].some(r=>canonical(runtime.recipe.stableAppearance)===canonical(r)),'CONFIG','Pin the stable appearance recipe');
 requireThat(['native-local-features-v1','portrait-v1-features'].includes(runtime.recipe.expressionComposition)&&runtime.recipe.nativePosePolicy&&runtime.recipe.lowerGrid===undefined,'CONFIG','Stable appearance requires measured native expressions and replaces the lower grid');
 for(const k of ['pythonScientific','pythonEyelids','pythonFlux','rife','cwebp'])requireThat(typeof runtime.executables[k]==='string','CONFIG','Missing stable appearance runtime '+k);
 for(const k of ['stablePrepare','stableGuides','stableRepair','sourceSubjectCore','faceTopology','faceParserCode','faceParserWeights','rifeModel','poseMeasure','eyelidModel'])requireThat(typeof runtime.sources[k]==='string','CONFIG','Missing stable appearance resource '+k);
}
const dir=(ctx,name)=>{requireThat(ctx.stagePaths[name],'CONTRACT','Missing stable appearance upstream '+name);return ctx.stagePaths[name];};
async function head(ctx){return (await readJson(path.join(dir(ctx,'observedPrepare'),'observations.json'))).value;}
async function measure(ctx,out,id,images){
 const input=path.join(out,id+'-input.json'),output=path.join(out,id+'.json');
 await freshJson(input,{schema:'queen.native-pose.input.v1',images});
 await ctx.run({executable:'pythonEyelids',args:[ctx.runtime.sources.poseMeasure,'--manifest',input,'--model',ctx.runtime.sources.eyelidModel,'--output',output]},{out});
 return readMeasurements(output,images);
}
export async function readMeasurements(file,images){
 const {value,record}=await readJson(file);
 requireThat(value.schema==='queen.native-pose.measurements.v1'&&value.modelSha256===MODEL_SHA&&value.mediapipeVersion==='0.10.21'&&value.sourceRgbEdited===false&&value.rows?.length===images.length,'CONTRACT','Stable measurements do not bind the pinned model');
 for(let i=0;i<images.length;i++){
  const r=value.rows[i];requireThat(r.id===images[i].id&&r.imageSha256===images[i].rgb.sha256&&r.faces===1&&Array.isArray(r.landmarks)&&r.landmarks.length===478&&r.landmarks.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite))&&['yaw','pitch','roll'].every(k=>Number.isFinite(r.angles?.[k])),'STABLE_QUALITY','A stable photograph is not measurable');
 }
 return {value,record};
}
export function validateRepairPose(guide,repair){
 requireThat(['yaw','pitch','roll'].every(k=>Number.isFinite(guide.angles?.[k])&&Number.isFinite(repair.angles?.[k])&&Math.abs(repair.angles[k]-guide.angles[k])<=3),'STABLE_REPAIR_QUALITY','Face repair changed the measured pose');
 const mouth=nativeMouthAperture(repair);requireThat(mouth!==null&&mouth<=.04,'STABLE_REPAIR_QUALITY','Face repair changed the relaxed mouth');
 return {maximumAngularDrift:Math.max(...['yaw','pitch','roll'].map(k=>Math.abs(repair.angles[k]-guide.angles[k]))),mouthAperture:mouth,productionAccepted:false};
}
const resources=ctx=>({prepare:ctx.runtime.sources.stablePrepare,faceTopology:ctx.runtime.sources.faceTopology,parserCode:ctx.runtime.sources.faceParserCode,parserWeights:ctx.runtime.sources.faceParserWeights,cwebp:ctx.runtime.executables.cwebp});
async function nativeImages(ctx){const h=await head(ctx);return Promise.all(h.nodes.map(async(r,i)=>({id:'native-'+i,rgb:await imageRecord(r.rgb.path,{size:768,expected:r.rgb})})));}
async function checkedGuides(ctx){
 const folder=dir(ctx,'guideStable'),file=path.join(folder,'guides/receipt.json'),r=await readJson(file);
 requireThat(r.value.schema==='queen.stable-guides.v1'&&r.value.status==='complete'&&r.value.posedGuideUsed===true&&r.value.rawPhotoOnly===false&&canonical(r.value.frames.map(f=>f.control))===canonical(STABLE_RECIPE.repairControls),'CONTRACT','Derived guide receipt mismatch');
 for(const f of r.value.frames){requireThat(within(folder,f.rgb.path),'CONTRACT','Guide escaped stage');await imageRecord(f.rgb.path,{size:768,expected:f.rgb});}
 return r;
}
export async function executeStableStage(name,ctx,out){
 const source=ctx.runtime.sources;
 const measuredMotion=ctx.runtime.recipe.stableAppearance.motionRig==='measured-face-motion-v1';
 if(name==='measureStable'){await fs.mkdir(out,{mode:0o700});await measure(ctx,out,'native-poses',await nativeImages(ctx));return;}
 if(name==='prepareStable'){
  await buildStableAppearance({sourceArchive:path.join(dir(ctx,'compileExpressions'),'head.queen'),observations:path.join(dir(ctx,'observedPrepare'),'observations.json'),measurements:path.join(dir(ctx,'measureStable'),'native-poses.json'),measuredMotion,resources:resources(ctx),outputDir:out,run:command=>ctx.run(command,{out})});return;
 }
 if(name==='guideStable'){
  await fs.mkdir(out,{mode:0o700});const upstream=dir(ctx,'prepareStable'),input=path.join(out,'input.json');
  await freshJson(input,{schema:'queen.stable-guides.input.v1',preparation:await fileRecord(path.join(upstream,'input.json')),preparedReceipt:await fileRecord(path.join(upstream,'prepared/receipt.json')),rife:await fileRecord(ctx.runtime.executables.rife,{executable:true}),rifeModel:await fileRecord(source.rifeModel),controls:STABLE_RECIPE.repairControls});
  await ctx.run({executable:'pythonScientific',args:[source.stableGuides,'--input',input,'--output',path.join(out,'guides')]},{out});
  const g=(await readJson(path.join(out,'guides/receipt.json'))).value;await measure(ctx,out,'guide-poses',g.frames.map(f=>({id:f.id,rgb:f.rgb})));return;
 }
 if(name==='fluxStable'){
  if(!ctx.resumeStablePartial)await fs.mkdir(out,{mode:0o700});const g=await checkedGuides(ctx),root=(await readJson(path.join(dir(ctx,'rawManifest'),'manifest.json'))).value.source,input=path.join(out,'input.json'),data={schema:'queen.stable-repairs.input.v1',rootPhoto:await imageRecord(root.path,{size:1024,expected:root}),guides:g.record};
  if(ctx.resumeStablePartial)requireThat(canonical((await readJson(input)).value)===canonical(data),'CACHE_STABLE','Interrupted stable generation input differs');else await freshJson(input,data);
  await ctx.run({executable:'pythonFlux',args:[source.stableRepair,'--input',input,'--output',path.join(out,'repairs'),...(ctx.resumeStablePartial?['--resume']:[])]},{out});
  const rr=(await readJson(path.join(out,'repairs/receipt.json'))).value;
  requireThat(rr.schema==='queen.stable-repairs.v1'&&rr.status==='complete'&&rr.inputSha256===(await fileRecord(input)).sha256&&rr.guideReceiptSha256===g.record.sha256&&rr.frames.length===g.value.frames.length,'CONTRACT','Stable generation receipt mismatch');
  for(const [i,r] of rr.frames.entries()){
   requireThat(r.id===g.value.frames[i].id&&canonical(r.control)===canonical(g.value.frames[i].control)&&within(out,r.rgb.path)&&within(out,r.receipt),'CONTRACT','Unbound face repair');
   await imageRecord(r.rgb.path,{size:768,expected:r.rgb});await fileRecord(r.receipt,{expected:{sha256:r.receiptSha256}});
  }
  // Measurements are downstream of generation so the sealed expensive cache
  // remains reusable when quality or compilation is rejected.
  return;
 }
 if(name==='compileStable'){
  if(measuredMotion){
   await fs.mkdir(out,{mode:0o700});const upstream=dir(ctx,'prepareStable'),receiptFile=path.join(upstream,'head.queen.receipt.json'),compiled=(await readJson(receiptFile)).value;
   requireThat(compiled.status==='complete'&&compiled.productionAccepted===false&&compiled.output.path===path.join(upstream,'head.queen'),'CONTRACT','Unbound measured motion compilation');
   await fileRecord(compiled.output.path,{expected:compiled.output,packOutput:true});
   const decoded=await decodeStableAppearance(await fs.readFile(compiled.output.path));requireThat(decoded.manifest.version===4,'CONTRACT','Measured motion recipe requires archive v4');
   const file=path.join(out,'head.queen');await fs.copyFile(compiled.output.path,file,fs.constants.COPYFILE_EXCL);const artifact=await fileRecord(file,{packOutput:true});
   await freshJson(file+'.receipt.json',{schema:'queen.stable-appearance.pipeline-compile.v1',diagnostic:true,headOnly:false,visualAccepted:false,productionAccepted:false,publicIntegration:false,fullExpressionsValidated:false,output:{file,sha256:artifact.sha256,bytes:artifact.bytes},compiledReceipt:await fileRecord(receiptFile,{packOutput:true}),stats:compiled.stats,motionDiagnostics:compiled.motionDiagnostics});return;
  }
  await fs.mkdir(out,{mode:0o700});const g=await checkedGuides(ctx),r=(await readJson(path.join(dir(ctx,'fluxStable'),'repairs/receipt.json'))).value,images=[...await nativeImages(ctx),...r.frames.map(f=>({id:f.id,rgb:f.rgb}))];
  const measured=await measure(ctx,out,'all-poses',images),guides=await readMeasurements(path.join(dir(ctx,'guideStable'),'guide-poses.json'),g.value.frames.map(f=>({id:f.id,rgb:f.rgb}))),checks=[];
  for(let i=0;i<r.frames.length;i++)checks.push(validateRepairPose(guides.value.rows[i],measured.value.rows[i+5]));
  await freshJson(path.join(out,'repair-quality.json'),{schema:'queen.stable-repair-quality.v1',productionAccepted:false,checks});
  const compiled=await buildStableAppearance({sourceArchive:path.join(dir(ctx,'compileExpressions'),'head.queen'),observations:path.join(dir(ctx,'observedPrepare'),'observations.json'),measurements:measured.record.path,repairs:r.frames.map(f=>({control:f.control,rgb:f.rgb,receipt:f.receipt})),measuredMotion,resources:resources(ctx),outputDir:path.join(out,'compiled'),run:command=>ctx.run(command,{out})});
  const file=path.join(out,'head.queen');await fs.copyFile(compiled.output.path,file,fs.constants.COPYFILE_EXCL);
  const artifact=await fileRecord(file,{packOutput:true});await freshJson(file+'.receipt.json',{schema:'queen.stable-appearance.pipeline-compile.v1',diagnostic:true,headOnly:false,visualAccepted:false,productionAccepted:false,publicIntegration:false,fullExpressionsValidated:false,output:{file,sha256:artifact.sha256,bytes:artifact.bytes},compiledReceipt:await fileRecord(path.join(out,'compiled/head.queen.receipt.json'),{packOutput:true}),stats:compiled.stats});return;
 }
 throw Error('Unknown stable appearance stage');
}
