import {nativePngAlpha} from '../../native-image-alpha.mjs';
import {prepareNativeManifest,verifyNativeManifest} from './native-prompt-expansion.mjs';
import {LOWER_GRID_STEPS,executeLowerGridStage} from './lower-grid-stages.mjs';
import {STABLE_STEPS,executeStableStage} from '../../stable-appearance/pipeline-stages.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord, readJson, freshJson, copyExclusive, canonical, within} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat} from './errors.mjs';
import {rawRequests} from './manifest.mjs';
import {EXPRESSION_STEPS,executeExpressionStage} from './expression-stages.mjs';
import {selectNeutralViews,readSelectedNeutralViews} from './neutral-views.mjs';
import {prepareClosedHeadMeasurements} from './closed-head-measurements.mjs';

export const NODES=Object.freeze([[0,0],[0,10],[10,10],[0,20],[20,20],[10,0],[20,0],[10,-10],[20,-20],[0,-10],[0,-20],[-10,-10],[-20,-20],[-10,0],[-20,0],[-10,10],[-20,20]].map(Object.freeze));
const REGIONS={faceContour:17,leftEye:6,rightEye:6,leftPupil:1,rightPupil:1,leftEyebrow:6,rightEyebrow:6,nose:8,noseCrest:6,outerLips:14,innerLips:6,medianLine:10};
const receipt=dir=>path.join(dir,'receipt.json');
const poseKey=row=>row.yaw+','+row.pitch;
export function ordered(rows,ids) {
  requireThat(Array.isArray(rows) && rows.length===ids.length,'CONTRACT','Unexpected observation count');
  const map=new Map();
  for(const row of rows) {
    requireThat(row && typeof row.yaw==='number' && typeof row.pitch==='number' && Number.isFinite(row.yaw) && Number.isFinite(row.pitch) && !map.has(poseKey(row)), 'CONTRACT','Duplicate or invalid pose');
    map.set(poseKey(row),row);
  }
  return ids.map(id=>{const row=map.get(NODES[id].join(','));requireThat(row,'CONTRACT','Missing native pose');return row;});
}
function jobPath(ctx,file,base) {
  requireThat(typeof file==='string','CONTRACT','Artifact path required');
  const resolved=path.resolve(base,file);
  requireThat(within(ctx.out,resolved),'CONTRACT','Stage reference escapes its job');
  return resolved;
}
async function visionRecord(file) {
  const {value,record}=await readJson(file);
  requireThat(canonical(value.imageSize)==='[768,768]' && value.regions && canonical(Object.keys(value.regions).sort())===canonical(Object.keys(REGIONS).sort()), 'VISION','Native Vision87 regions required');
  for(const [name,count] of Object.entries(REGIONS)) requireThat(Array.isArray(value.regions[name]) && value.regions[name].length===count && value.regions[name].every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)), 'VISION','Invalid Vision87 point count or coordinates');
  return record;
}
function allIds() {return NODES.map((_,i)=>i);}
async function guides(ctx,file,ids) {
  const {value}=await readJson(file);
  requireThat(value.sampling==='nodes' && (value.status==='complete' || value.schema==='queen.head.flux-input.v1'),'CONTRACT','Complete explicit guide nodes required');
  const rows=ordered(value.frames,ids);
  for(const row of rows) await imageRecord(jobPath(ctx,row.guide,path.dirname(file)),{size:1024,expected:{sha256:row.sha256}});
  return rows;
}
async function generation(ctx,file,ids,guideRows) {
  const {value}=await readJson(file);
  requireThat(value.status==='complete' && typeof value.finishedUtc==='string' && value.finishedUtc.length>0 && canonical(value.recipe)===canonical(ctx.runtime.recipe.flux),'CONTRACT','Completed matching FLUX recipe required');
  const rows=ordered(value.frames,ids);
  for(let i=0;i<rows.length;i++) {
    const row=rows[i];
    requireThat(row.guideSha256===guideRows[i].sha256,'CACHE_GUIDE','FLUX frame guide hash differs');
    await imageRecord(jobPath(ctx,row.rgb,path.dirname(file)),{size:768,expected:{sha256:row.sha256}});
  }
  return {value,rows};
}
async function alphas(ctx,file,ids,rgbRows) {
  const {value}=await readJson(file);
  requireThat(value.status==='complete','CONTRACT','Complete alpha receipt required');
  const rows=ordered(value.rows,ids);
  for(let i=0;i<rows.length;i++) {
    const row=rows[i];
    requireThat(row.pointId===ids[i] && row.sourceRgbSha256===rgbRows[i].sha256,'CONTRACT','Alpha IDs or original RGB hash differ');
    await imageRecord(jobPath(ctx,row.file,path.dirname(file)),{size:768,expected:{sha256:row.sha256,bytes:row.bytes}});
  }
  return rows;
}
function stageDir(ctx,name) {requireThat(ctx.stagePaths[name],'CONTRACT','Upstream stage unavailable');return ctx.stagePaths[name];}
export async function readRawGeneration(ctx,{partial=false,initial=false}={}) {
  const rows=await readInitialRawGeneration(ctx,{partial});
  return !partial&&!initial&&ctx.runtime.recipe.neutralViewPolicy&&ctx.stagePaths.visionRaw?readSelectedNeutralViews(ctx,rows):rows;
}
async function readInitialRawGeneration(ctx,{partial=false}={}) {
  const manifest=path.join(stageDir(ctx,'rawManifest'),'manifest.json'), {value:requests}=await readJson(manifest);
  await verifyNativeManifest(ctx,stageDir(ctx,'rawManifest'),requests,rawRequests(ctx.runtime.recipe));
  const rawDir=stageDir(ctx,'fluxRaw');
  if(ctx.rawViewCache){
    const {value}=await readJson(path.join(rawDir,'native-views-import.json'));
    requireThat(value.schema==='queen.head.native-view-import.v1'&&value.inferenceRun===false&&value.sourceSha256===requests.source.sha256&&value.views.length===requests.frames.length,'CACHE_RAW','Composed view cache provenance differs');
    const rows=[];
    for(const r of value.views){const expected=ctx.rawViewCache.rows.find(x=>x.pointId===r.pointId);requireThat(expected&&r.sha256===expected.image.sha256&&canonical(r.request)===canonical(requests.frames.find(x=>x.pointId===r.pointId)),'CACHE_RAW','Imported cached view differs');await fileRecord(path.join(rawDir,r.nativeReceiptFile),{expected:expected.nativeReceipt});await fileRecord(path.join(rawDir,r.nativeManifestFile),{expected:expected.nativeManifest});const rgb=jobPath(ctx,r.file,rawDir);await imageRecord(rgb,{size:768,expected:{sha256:r.sha256}});rows.push({...r.request,rgb,sha256:r.sha256});}
    return rows;
  }
  const nativeFile=receipt(rawDir),{value,record}=await readJson(nativeFile);
  let mapping=null,nativeManifestSha=(await fileRecord(manifest)).sha256;
  try {await fs.stat(path.join(rawDir,'cache-import.json'));
    const {value:proof}=await readJson(path.join(rawDir,'cache-import.json'));
    const {value:original,record:originalRecord}=await readJson(path.join(rawDir,'native-cache-manifest.json'));
    requireThat(proof.schema==='queen.head.raw-cache-import.v2'&&proof.receiptCopiedVerbatim===true&&proof.inferenceRun===false&&proof.nativeReceiptSha256===record.sha256&&proof.nativeManifestSha256===originalRecord.sha256&&proof.requestManifestSha256===nativeManifestSha&&canonical(original.frames)===canonical(requests.frames)&&original.source.sha256===requests.source.sha256,'CACHE_RAW','Raw cache import provenance differs');
    requireThat(ctx.rawCache&&proof.nativeCode?.helper&&proof.nativeCode?.support,'CACHE_RAW','Raw cache requires preserved native code provenance');
    for(const key of ['helper','support']){
      requireThat(proof.nativeCode[key].sha256===ctx.rawCache[key].sha256,'CACHE_RAW','Imported native code binding differs');
      await fileRecord(jobPath(ctx,proof.nativeCode[key].file,rawDir),{expected:ctx.rawCache[key]});
    }
    requireThat(Array.isArray(proof.images)&&proof.images.length===requests.frames.length,'CACHE_RAW','Raw import mapping differs');
    mapping=proof.images;nativeManifestSha=originalRecord.sha256;
  } catch(error) {if(error.code!=='ENOENT')throw error;}
  const statusValid=partial?['running','failed','complete'].includes(value.status):value.status==='complete'&&typeof value.finishedUtc==='string'&&value.finishedUtc.length>0;
  requireThat(value.schema==='queen.head.raw-photo-generation.v1'&&statusValid&&canonical(value.recipe)===canonical(ctx.rawCache?.recipe??ctx.runtime.recipe.flux), 'CONTRACT','Matching raw FLUX receipt required');
  requireThat(value.rawPhotoOnly===true&&value.posedGuideUsed===false&&value.targetPackUsed===false&&value.visualAccepted===false&&value.requestedPoseIsMeasured===false&&value.sourceSha256===requests.source.sha256&&value.manifestSha256===nativeManifestSha,'CONTRACT','Original photograph and raw request provenance differ');
  requireThat(Array.isArray(value.frames)&&(partial?value.frames.length<=requests.frames.length:value.frames.length===requests.frames.length),'CONTRACT','Raw observation count differs');
  const seen=new Set();
  const rows=[];
  for(const row of value.frames) {
    const request=requests.frames.find(f=>f.pointId===row.pointId);
    requireThat(request&&!seen.has(row.pointId)&&['pointId','yaw','pitch','prompt'].every(k=>row[k]===request[k])&&row.sourceSha256===requests.source.sha256,'CONTRACT','Raw prompt or request differs');
    seen.add(row.pointId);
    const relocated=mapping?.find(r=>r.pointId===row.pointId);
    if(mapping)requireThat(relocated&&relocated.sha256===row.sha256&&relocated.originalRgb===row.rgb,'CACHE_RAW','Raw cache image mapping differs');
    const rgb=jobPath(ctx,relocated?relocated.file:row.rgb,rawDir);
    await imageRecord(rgb,{size:768,expected:{sha256:row.sha256}});rows.push({...row,rgb});
  }
  return rows;
}
async function neutralInputs(ctx) {
  const gm=path.join(stageDir(ctx,'neutralPose'),'manifest.json');
  const {rows}=await generation(ctx,receipt(stageDir(ctx,'fluxNeutral')),[0],await guides(ctx,gm,[0]));
  const aa=await alphas(ctx,receipt(stageDir(ctx,'alphaNeutral')),[0],rows);
  const lm=await visionRecord(path.join(stageDir(ctx,'visionNeutral'),'0.json'));
  return {rgb:await fileRecord(rows[0].rgb),alpha:await fileRecord(path.join(stageDir(ctx,'alphaNeutral'),aa[0].file)),landmarks:lm};
}
export async function executeStage(name,ctx,out) {
  if(STABLE_STEPS.includes(name))return executeStableStage(name,ctx,out);
  if(LOWER_GRID_STEPS.includes(name))return executeLowerGridStage(name,ctx,out);
  if(EXPRESSION_STEPS.includes(name))return executeExpressionStage(name,ctx,out);
  const source=ctx.runtime.sources;
  const call=async (defaults,variables={})=>ctx.run(ctx.runtime.commands?.[name]??defaults,{out,...variables});
  const mkdir=()=>fs.mkdir(out,{mode:0o700});
  if(name==='preparePhoto') {
    requireThat(ctx.runtime.prepare,'ADAPTER_REQUIRED','Head preparation command is not configured');
    await ctx.run(ctx.runtime.prepare.command,{out});
    const {value}=await readJson(path.join(out,ctx.runtime.prepare.receipt));
    for(const [key,expected] of Object.entries(ctx.runtime.prepare.requiredReceipt)) requireThat(canonical(value[key])===canonical(expected),'PREPARATION_GATE','Head preparation receipt gate failed');
    if(ctx.stableAppearance){
      const native=value.sourceAlphaKind==='native-png-straight';
      if(native){
        const input=await imageRecord(value.inputs.input.path,{photo:true,expected:value.inputs.input});
        const alpha=nativePngAlpha(await fs.readFile(input.path));
        requireThat(alpha.range[0]<255&&alpha.range[1]>0&&value.sourceAlphaUnchanged===true&&value.sourceMaskRefinement===null&&value.decode?.opaqueSource===false,'PREPARATION_GATE','Native principal alpha must be retained without rematting');
        await imageRecord(value.outputs.sourceCropRGBA.path,{size:1024,expected:value.outputs.sourceCropRGBA});
      }
      requireThat(value.sourceRgbUnchanged===true&&value.nativeMaskUnchanged===true&&(native||(value.sourceMaskRefinement?.policy==='semantic-subject-support-v1'&&value.sourceMaskRefinement.originalAlphaNeverDecreased===true&&value.sourceMaskRefinement.semanticBackgroundAlphaUnchanged===true)),'PREPARATION_GATE','Stable appearance requires source subject support without RGB edits');
    }
    await imageRecord(path.join(out,ctx.runtime.prepare.guide),{size:1024});
    return;
  }
  if(name==='rawManifest') {
    await mkdir();
    const photo=await imageRecord(path.join(stageDir(ctx,'preparePhoto'),ctx.runtime.prepare.guide),{size:1024});
    const manifest=await prepareNativeManifest(ctx,out,{schema:'queen.head.raw-photo-input.v1',
      source:{role:'original-head-photo',path:photo.path,sha256:photo.sha256},frames:rawRequests(ctx.runtime.recipe)});
    await freshJson(path.join(out,'manifest.json'),manifest);
    return;
  }
  if(name==='fluxRaw') {
    const manifest=path.join(stageDir(ctx,'rawManifest'),'manifest.json');
    await verifyNativeManifest(ctx,stageDir(ctx,'rawManifest'),(await readJson(manifest)).value,rawRequests(ctx.runtime.recipe));
    if(ctx.rawViewCache){
      await mkdir();const views=[];const {value:requests}=await readJson(manifest);requireThat(requests.source.sha256===ctx.rawViewCache.sourceSha256,'CACHE_RAW','Prepared original differs from native cached views');
      for(const row of ctx.rawViewCache.rows){const file='node'+row.pointId+'.png',nativeReceiptFile='node'+row.pointId+'.native-receipt.json',nativeManifestFile='node'+row.pointId+'.native-manifest.json';await copyExclusive(row.image.path,path.join(out,file),row.image);await copyExclusive(row.nativeReceipt.path,path.join(out,nativeReceiptFile),row.nativeReceipt);await copyExclusive(row.nativeManifest.path,path.join(out,nativeManifestFile),row.nativeManifest);views.push({pointId:row.pointId,file,sha256:row.image.sha256,nativeReceiptFile,nativeManifestFile,nativeId:row.nativeId,request:requests.frames.find(r=>r.pointId===row.pointId),compatibility:row.compatibility});}
      await freshJson(path.join(out,'native-views-import.json'),{schema:'queen.head.native-view-import.v1',inferenceRun:false,nativeReceiptsCopiedVerbatim:true,sourceSha256:requests.source.sha256,views});
    }else if(ctx.rawCache) {
      await mkdir();
      await copyExclusive(ctx.rawCache.receipt.path,receipt(out),ctx.rawCache.receipt);
      await copyExclusive(ctx.rawCache.manifest.path,path.join(out,'native-cache-manifest.json'),ctx.rawCache.manifest);
      const nativeCode={};
      for(const key of ['helper','support']){
        const source=ctx.rawCache[key],file='native-cache-'+key+path.extname(source.path);
        await copyExclusive(source.path,path.join(out,file),source);nativeCode[key]={file,sha256:source.sha256,bytes:source.bytes};
      }
      const images=[];
      for(const row of ctx.rawCache.images) {
        const file='node'+row.pointId+'.png';await copyExclusive(row.path,path.join(out,file),row);
        images.push({pointId:row.pointId,file,sha256:row.sha256,originalRgb:row.path});
      }
      await freshJson(path.join(out,'cache-import.json'),{schema:'queen.head.raw-cache-import.v2',nativeReceiptSha256:ctx.rawCache.receipt.sha256,
        nativeManifestSha256:ctx.rawCache.manifest.sha256,requestManifestSha256:(await fileRecord(manifest)).sha256,receiptCopiedVerbatim:true,inferenceRun:false,nativeCode,images});
    } else {
      const command=ctx.runtime.commands?.fluxRaw??{executable:'python',args:[source.flux,'--manifest','{manifest}','--output','{out}']};
      await ctx.run({...command,args:[...command.args,...(ctx.resumeRawPartial&&!command.args.includes('--resume')?['--resume']:[])]},{out,manifest});
    }
    // The attempt is not committed until its native outputs match exact prompts.
    const prior=ctx.stagePaths.fluxRaw;ctx.stagePaths.fluxRaw=out;
    try {await readRawGeneration(ctx);} finally {if(prior===undefined)delete ctx.stagePaths.fluxRaw;else ctx.stagePaths.fluxRaw=prior;}
    return;
  }
  if(name==='visionRaw') {
    const rows=await readRawGeneration(ctx,{initial:true});if(!ctx.resumeNeutralFiles)await mkdir();
    for(const row of rows) {
      const destination=path.join(out,row.pointId+'.json');
      await ctx.run({executable:'vision',args:[row.rgb,destination]},{out});await visionRecord(destination);
    }
    if(ctx.runtime.recipe.neutralViewPolicy)await selectNeutralViews(ctx,out,rows,visionRecord);
    await freshJson(receipt(out),{status:'complete',pointIds:rows.map(r=>r.pointId),inputRgbSha256:rows.map(r=>r.sha256),requestedPoseIsMeasured:false,diagnostic:true,neutralViewSelection:!!ctx.runtime.recipe.neutralViewPolicy});
    return;
  }
  if(name==='observedBank') {
    const raw=await readRawGeneration(ctx),routes=ctx.runtime.recipe.observedBank.routes;
    const preparationFile=path.join(stageDir(ctx,'preparePhoto'),ctx.runtime.prepare.receipt);
    const preparation=await readJson(preparationFile);
    const nativePrincipal=preparation.value.sourceAlphaKind==='native-png-straight';
    const original=await imageRecord(nativePrincipal?preparation.value.outputs.sourceCropRGBA.path:path.join(stageDir(ctx,'preparePhoto'),ctx.runtime.prepare.guide),{size:1024,...(nativePrincipal?{expected:preparation.value.outputs.sourceCropRGBA}:{})});
    const nodes=[{pointId:0,textureId:0,yaw:0,pitch:0,label:'Photo originale',measuredSourceRelativeProxy:null,rgb:original,...(nativePrincipal?{sourcePreparationReceipt:preparation.record}:{})}];
    for(let i=0;i<routes.length;i++){
      const route=routes[i],view=raw.find(r=>r.pointId===route.pointId);
      nodes.push({pointId:i+1,textureId:i+1,yaw:route.control[0],pitch:route.control[1],label:route.label,measuredSourceRelativeProxy:null,
        rgb:await imageRecord(view.rgb,{size:768,expected:{sha256:view.sha256}}),nativeRawPointId:view.pointId,nativePoseMeasurement:view.nativePoseMeasurement,...(view.nativeGeneration?{nativeGeneration:view.nativeGeneration}:{}),...(view.nativeCorrection?{nativeCorrection:view.nativeCorrection}:{}),...(view.nativeAcquisition?{nativeAcquisition:view.nativeAcquisition}:{})});
    }
    const manifest=path.join(path.dirname(out),'raw-bank.json');
    await freshJson(manifest,{schema:'queen.head.observed-bank.v1',controlUnits:'observation-relative',controlTopology:ctx.runtime.recipe.observedBank.topology,controlDomain:ctx.runtime.recipe.observedBank.controlDomain??[[-1,1],[-1,1]],grid:[80,80],size:[768,768],targetPackUsed:false,qualityAccepted:false,nodes});
    await call({executable:'pythonMatting',args:[source.bank,'--manifest','{manifest}','--output','{out}']},{manifest});
    const {value}=await readJson(receipt(out));requireThat(value.status==='complete'&&value.inputSha256===(await fileRecord(manifest)).sha256,'CONTRACT','Observed bank lineage differs');
    return;
  }
  if(name==='observedPrepare'){
    const manifest=path.join(stageDir(ctx,'observedBank'),'selected-raw.json');
    const measurements=await prepareClosedHeadMeasurements(ctx,manifest,path.join(path.dirname(out),'closed-mouth-measurements'));
    await call({executable:'pythonMatting',args:[source.observedPrepare,'--bank','{manifest}','--output','{out}','--vision','{runtime.vision}','--native-measurements',measurements.path]},{manifest});
    const {value}=await readJson(receipt(out));requireThat(value.status==='complete'&&value.manifest.sha256===(await fileRecord(manifest)).sha256&&value.targetPackUsed===false&&value.sourceRgbEdited===false,'CONTRACT','Observed alpha/landmark preparation differs');
    return;
  }
  if(name==='fitObserved'){
    const observations=path.join(stageDir(ctx,'observedPrepare'),'observations.json'),weights=path.join(stageDir(ctx,'observedPrepare'),'validation-weights.json');
    await call({executable:'pythonScientific',args:[source.fit,'--observations','{observations}','--validation-weights',weights,'--output','{out}','--boundary-span',String(ctx.runtime.recipe.observedBank.boundarySpan),...(ctx.stableAppearance?['--reference-exterior']:[])]},{observations});
    const {value}=await readJson(receipt(out));requireThat(value.representation==='observed-simplex nodal2D head'&&value.postQuantizationGeometryValid===true&&value.sourceSha256===(await fileRecord(observations)).sha256&&value.imagePixelsModified===false,'FIT','Observed fit differs');
    if(ctx.stableAppearance)requireThat(value.exteriorPolicy==='reference-v1'&&value.alphaContourWeight===0,'FIT','Stable appearance requires reference-exterior geometry');
    return;
  }
  if(name==='mediaObserved'){
    const observations=path.join(stageDir(ctx,'observedPrepare'),'observations.json');
    await call({executable:'pythonMatting',args:[source.media,'--observations','{observations}','--output','{out}','--cwebp','{runtime.cwebp}']},{observations});
    const {value}=await readJson(receipt(out));requireThat(value.status==='complete'&&value.observationsSha256===(await fileRecord(observations)).sha256,'MEDIA','Observed media differs');
    return;
  }
  if(name==='compileObserved'){
    await mkdir();const observations=path.join(stageDir(ctx,'observedPrepare'),'observations.json'),fitDir=stageDir(ctx,'fitObserved'),media=path.join(stageDir(ctx,'mediaObserved'),'receipt.json');
    await call({executable:'node',args:[source.compile,'--observations','{observations}','--fields',path.join(fitDir,'node-fields.bin'),'--fit-receipt',receipt(fitDir),'--media','{media}','--coverage-interpolation',ctx.runtime.recipe.observedBank.coverageInterpolation,'--output',path.join(out,'head.queen')]},{observations,media});
    const {value}=await readJson(path.join(out,'head.queen.receipt.json'));
    requireThat(value.status==='complete'&&value.headOnly===true&&value.visualAccepted===false,'COMPILE','Observed compile receipt required');
    await fileRecord(path.join(out,'head.queen'),{packOutput:true,expected:value.output});return;
  }
  if(name==='neutralPose') {
    await mkdir();
    const guide=await imageRecord(path.join(stageDir(ctx,'preparePhoto'),ctx.runtime.prepare.guide),{size:1024});
    await freshJson(path.join(out,'manifest.json'),{schema:'queen.head.flux-input.v1',sampling:'nodes',frames:[{pointId:0,yaw:0,pitch:0,guide:guide.path,sha256:guide.sha256}],
      diagnostic:true,headOnly:true,productionAccepted:false,posePolicy:'Requested neutral FLUX output; crop itself does not certify captured yaw/pitch'});
    return;
  }
  if(name==='fluxNeutral') {
    const manifest=path.join(stageDir(ctx,'neutralPose'),'manifest.json');
    const frames=await guides(ctx,manifest,[0]);
    await call({executable:'python',args:[source.flux,'--manifest','{manifest}','--output','{out}']},{manifest});
    await generation(ctx,receipt(out),[0],frames);return;
  }
  if(name==='alphaNeutral'||name==='alpha17') {
    const single=name==='alphaNeutral', ids=single?[0]:allIds();
    const upstream=stageDir(ctx,single?'fluxNeutral':'flux17');
    const manifest=path.join(stageDir(ctx,single?'neutralPose':'fluxManifest17'),'manifest.json');
    const {rows}=await generation(ctx,receipt(upstream),ids,await guides(ctx,manifest,ids));
    await call({executable:'python',args:[source.matting,'--generation','{generation}','--output','{out}',...(single?['--pose=0,0']:[])]},{generation:receipt(upstream)});
    const alphaReceipt=(await readJson(receipt(out))).value;
    requireThat(alphaReceipt.generationReceiptSha256===(await fileRecord(receipt(upstream))).sha256,'CONTRACT','Matting receipt input provenance differs');
    await alphas(ctx,receipt(out),ids,rows);return;
  }
  if(name==='visionNeutral'||name==='vision17') {
    const single=name==='visionNeutral',ids=single?[0]:allIds();
    const manifest=path.join(stageDir(ctx,single?'neutralPose':'fluxManifest17'),'manifest.json');
    const {rows}=await generation(ctx,receipt(stageDir(ctx,single?'fluxNeutral':'flux17')),ids,await guides(ctx,manifest,ids));
    await mkdir();
    for(let i=0;i<rows.length;i++) {
      const destination=path.join(out,ids[i]+'.json');
      await ctx.run({executable:'vision',args:[rows[i].rgb,destination]},{out});
      await visionRecord(destination);
    }
    await freshJson(receipt(out),{status:'complete',pointIds:ids,inputRgbSha256:rows.map(r=>r.sha256),diagnostic:true});return;
  }
  if(name==='neutralObservation') {
    await mkdir();
    await freshJson(path.join(out,'observations.json'),{pointId:0,textureId:0,yaw:0,pitch:0,...await neutralInputs(ctx)});return;
  }
  if(name==='guides17') {
    const neutral=path.join(stageDir(ctx,'neutralObservation'),'observations.json');
    await call({executable:'python',args:[source.guides,'--neutral','{neutral}','--template-resources','{template.resources}','--template-landmarks','{template.landmarks}','--output','{out}']},{neutral});
    const value=(await readJson(receipt(out))).value,inputs=await neutralInputs(ctx);
    requireThat(value.sourceRgbSha256===inputs.rgb.sha256 && value.sourceAlphaSha256===inputs.alpha.sha256 && value.sourceLandmarksSha256===inputs.landmarks.sha256 &&
      value.templateResourceSha256===(await fileRecord(ctx.template.resources)).sha256 && value.templateLandmarksSha256===(await fileRecord(ctx.template.landmarks)).sha256,'CONTRACT','Guides receipt input provenance differs');
    await guides(ctx,receipt(out),allIds());
    if(ctx.guideBundle) await freshJson(path.join(out,'orchestration-sources.json'),{...ctx.guideBundle,
      diagnostic:true,headOnly:true,productionAccepted:false,scope:'Generator and complete head_guides source inventory verified by the orchestrator; native receipt unchanged'});
    return;
  }
  if(name==='fluxManifest17') {
    const original=(await guides(ctx,path.join(stageDir(ctx,'neutralPose'),'manifest.json'),[0]))[0];
    const native=await guides(ctx,receipt(stageDir(ctx,'guides17')),allIds());
    const {rows}=await generation(ctx,receipt(stageDir(ctx,'fluxNeutral')),[0],[original]);
    requireThat(rows[0].guideSha256===original.sha256,'CACHE_GUIDE','Neutral reuse requires the original crop guide hash');
    await mkdir();
    // Frame0 is never replaced by the neutral guide reconstructed by guides17.
    const frames=[original,...native.slice(1)].map((r,i)=>({pointId:i,yaw:NODES[i][0],pitch:NODES[i][1],guide:r.guide,sha256:r.sha256}));
    await freshJson(path.join(out,'manifest.json'),{schema:'queen.head.flux-input.v1',sampling:'nodes',frames,headOnly:true,productionAccepted:false,
      neutralProvenance:{policy:'reuse-exact-original-guide',originalGuideSha256:original.sha256,neutralRgbSha256:rows[0].sha256,reconstructedGuide0Used:false}});return;
  }
  if(name==='flux17') {
    const manifest=path.join(stageDir(ctx,'fluxManifest17'),'manifest.json');
    const frames=await guides(ctx,manifest,allIds());
    const neutralReceipt=receipt(stageDir(ctx,'fluxNeutral'));
    const {rows}=await generation(ctx,neutralReceipt,[0],[frames[0]]);
    await mkdir();
    // Relocate real, checked cache bytes. Preserve the receipt verbatim, including
    // original rgb provenance. cached_frames checks the local filename/hash and
    // exact recipe/guide; no synthesized receipt, overwritten hash or forced hit.
    const seedReceipt=await copyExclusive(neutralReceipt,receipt(out),await fileRecord(neutralReceipt));
    await copyExclusive(rows[0].rgb,path.join(out,'yaw0-pitch0.png'),{sha256:rows[0].sha256});
    await freshJson(path.join(out,'cache-import.json'),{schema:'queen.head.cache-import.v1',receiptSha256:seedReceipt.sha256,
      rgbSha256:rows[0].sha256,originalGuideSha256:frames[0].sha256,receiptCopiedVerbatim:true,expectedPendingPoses:16});
    await call({executable:'python',args:[source.flux,'--manifest','{manifest}','--output','{out}','--resume']},{manifest});
    const complete=await generation(ctx,receipt(out),allIds(),frames);
    requireThat(complete.rows[0].sha256===rows[0].sha256 && complete.rows[0].guideSha256===frames[0].sha256,'CACHE_GUIDE','Neutral cache changed during final generation');
    await imageRecord(path.join(out,'yaw0-pitch0.png'),{size:768,expected:{sha256:rows[0].sha256}});return;
  }
  if(name==='observations17') {
    const manifest=path.join(stageDir(ctx,'fluxManifest17'),'manifest.json');
    const {rows}=await generation(ctx,receipt(stageDir(ctx,'flux17')),allIds(),await guides(ctx,manifest,allIds()));
    const alphaDir=stageDir(ctx,'alpha17'), aa=await alphas(ctx,receipt(alphaDir),allIds(),rows);
    const nodes=[];
    for(let i=0;i<17;i++) nodes.push({pointId:i,textureId:i,yaw:NODES[i][0],pitch:NODES[i][1],rgb:await fileRecord(rows[i].rgb),
      alpha:await fileRecord(path.join(alphaDir,aa[i].file)),landmarks:await visionRecord(path.join(stageDir(ctx,'vision17'),i+'.json'))});
    await mkdir();await freshJson(path.join(out,'observations.json'),{nodes,size:[768,768],motionInterpolation:'native-fan',headOnly:true,productionAccepted:false});return;
  }
  const observations=path.join(stageDir(ctx,'observations17'),'observations.json');
  if(name==='fit') {
    await call({executable:'python',args:[source.fit,'--observations','{observations}','--validation-weights','{template.validationWeights}','--output','{out}']},{observations});
    const {value}=await readJson(receipt(out));
    requireThat(value.postQuantizationGeometryValid===true && value.targetPackUsed===false && value.imagePixelsModified===false,'FIT','Head fit geometry gates failed');
    requireThat(value.sourceSha256===(await fileRecord(observations)).sha256,'FIT','Fit observation provenance differs');
    await fileRecord(path.join(out,'node-fields.bin'),{expected:{sha256:value.nodeFieldsSha256}});return;
  }
  if(name==='media') {
    await call({executable:'python',args:[source.media,'--observations','{observations}','--output','{out}','--cwebp','{runtime.cwebp}','--quality','85']},{observations});
    const {value}=await readJson(receipt(out));
    requireThat(value.status==='complete' && value.rows?.length===17 && value.alphaEdited===false && value.anatomyEdited===false,'MEDIA','Native media receipt failed');
    requireThat(value.observationsSha256===(await fileRecord(observations)).sha256,'MEDIA','Media observation provenance differs');
    for(let i=0;i<17;i++) {const row=value.rows[i];requireThat(row.textureId===i && row.alphaMaxDelta===0,'MEDIA','Media IDs or alpha differ');await fileRecord(jobPath(ctx,row.file,out),{expected:{sha256:row.webpSha256,bytes:row.imageBytes}});}
    return;
  }
  if(name==='compile') {
    const fields=path.join(stageDir(ctx,'fit'),'node-fields.bin'),fitReceipt=receipt(stageDir(ctx,'fit')),media=receipt(stageDir(ctx,'media'));
    await mkdir();const queen=path.join(out,'head.queen');
    await call({executable:'node',args:[source.compile,'--observations','{observations}','--fields','{fields}','--fit-receipt','{fitReceipt}','--media','{media}','--output','{queen}']},{observations,fields,fitReceipt,media,queen});
    const {value}=await readJson(queen+'.receipt.json');
    requireThat(value.headOnly===true && value.diagnostic===true && value.visualAccepted===false && value.publicIntegration===false && value.fullExpressionsValidated===false,'COMPILE','Explicit diagnostic head compiler receipt required');
    requireThat(path.resolve(value.output?.file??'')===queen,'COMPILE','Compiler output reference differs');
    for(const [role,file] of Object.entries({observations,fields,fitReceipt})) requireThat(value.inputs?.[role]?.sha256===(await fileRecord(file)).sha256,'COMPILE','Compiler input provenance differs');
    await fileRecord(queen,{packOutput:true,expected:value.output});return;
  }
  requireThat(false,'STAGE','Unknown pipeline stage');
}
