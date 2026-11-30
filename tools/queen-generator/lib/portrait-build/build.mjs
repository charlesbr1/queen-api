import {readObservedHairCrown} from './observed-hair-crown-input.mjs';
import {attachPreparedLabialMaterial,readLabialAttachment} from './labial-attachment-input.mjs';
import {validateSpeechOpeningResponse} from '../../../../packages/queen-client/src/head/stable-appearance/speech-opening-response.mjs';
import {validateNativeImageAlpha,validateNativePrincipalAppearance} from '../native-image-alpha.mjs';
import {deriveSubjectOralCalibration,registerReaderAperture,registerSubjectOralCentres,measuredDonorUpperAttachment,deriveObservedLipThickness} from './observed-lip-registration.mjs';
import {interpolateNativeMouthResponse,observedNativeMouthResponse} from './native-mouth-response.mjs';
import {readOralDonor} from './oral-donor-input.mjs';
import {applyObservedOralCalibration} from './observed-oral-calibration.mjs';
import {readPhotographicLipSupport} from './photographic-oral-evidence.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {decodeStableAppearance} from '../stable-appearance/codec.mjs';
import {prepareEarRelief} from './ear-relief.mjs';
import {prepareJawBoundaryRelief} from './jaw-relief.mjs';
import {encodeRuntimePortrait} from './runtime-encoder.mjs';
import {prepareBodyRecipe,preparedFoundation} from '../body-junction/author.mjs';
import {prepareRuntimeImages,checkRuntimeImageRuntime} from './runtime-images.mjs';
import {decodeRuntimePortrait,validateSpeechRefinement} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {refineMotionSupport} from '../stable-appearance/refine-motion-support.mjs';
import {compileMouthBank} from '../../scripts/pack-mouth-bank.mjs';
import {compileLocalFeatures} from '../nodal2d/authoring-features.mjs';
import {compileContinuousSurface,estimateNativeDepth} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import {calibrateOralRig,compileOralCalibrationSampler} from './calibrate-rig.mjs';
import {calibrateAngularDomain} from './angular-domain.mjs';
import {hairLateralRelief,hairVolumePose,validateHairTurnContours,validateLeftCrownContour,validateRearHairHinge,validateShortSideHairContour} from '../../../../packages/queen-client/src/head/stable-appearance/hair-volume.mjs';
import {fileRecord,readJson,freshJson,tree,verifyTree,sha,canonical,within,noLinks} from '../photo-pipeline/lib/files.mjs';
import {runChild} from '../photo-pipeline/lib/process.mjs';
import {validatePhotographicOralScene} from '../../../../packages/queen-client/src/head/stable-appearance/photographic-oral-scene.mjs';
import {validateOralOwnershipPrerequisites} from '../../../../packages/queen-client/src/head/stable-appearance/observed-oral-ownership.mjs';
import {readObservedHeadInput} from './observed-head-input.mjs';
import {readBoundedObservedBytes} from './source-photometry-input.mjs';
import {verifyObservedHeadBindings} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-bindings.mjs';
import {compareObservedHeadPoseAreas} from './observed-head-area.mjs';
import {observedHeadPosePlan} from './observed-head-pose-plan.mjs';
import {loadReviewedLipBoundaryCatalog} from './reviewed-lip-boundaries.mjs';
import {loadReviewedExternalLipCatalog,applyReviewedExternalLip} from './reviewed-external-lips.mjs';
import {loadObservedClosedContactCatalog} from './observed-closed-contact.mjs';
import {verifySharedCavityBoundaries} from './shared-cavity-boundaries.mjs';
import {loadNativeLabialBoundaryCatalog,nativeLabialMaterialBoundaries} from './native-labial-boundaries.mjs';
import {compileObservedMobileLabialDescriptor,attachObservedMobileLabialMaterial,reviewNativeLabialCrosschecks} from './observed-mobile-labial.mjs';
import {readUpperArcadeProjectionInput} from './upper-arcade-projection-input.mjs';
import {readOralAnatomicalOwnershipInput} from './oral-anatomical-ownership-input.mjs';
import {readCommissuralTissueInput} from './commissural-tissue-input.mjs';
import {resolveNativeUpperAttachment} from './upper-attachment-reference.mjs';
import {fitMaxillaryRecession} from './maxillary-recession.mjs';
import {readObservedHairMatte} from './observed-hair-matte.mjs';

const need=(ok,message)=>{if(!ok)throw new Error(message);};
const ROOT=path.resolve(import.meta.dirname,'../..');

export function requireCurrentPortrait(d){
 const m=d.manifest;
 need(m.version===5&&m.mouthBank?.version===2&&m.mouthBank.anchors.length===5&&d.mouthBank?.tiles.length===45+(m.mouthBank.labialAttachment?1:0),'Current portrait requires five complete native oral anchors');
 need(m.motionRig?.surfaceDepth?.kind==='shared-reference-depth-v1','Current portrait requires shared face depth');
 for(const key of ['lowerLipBend','lowerLipThickness','upperLipDrape','upperLipLift','upperDentalRegistration','mandibularPlane','maxillaryCurve'])need(m.mouthBank[key],'Missing oral calibration: '+key);
 for(const key of ['hairAppearance','faceAppearance','hairVolume'])need(m[key]&&d[key],'Missing current portrait component: '+key);
 need(m.hairVolume.rimBlend&&m.hairVolume.fiberRegistration,'Missing peripheral hair material');
 if(m.mouthBank.preparedMaterials?.coordinateFrame?.kind==='canthi-registered-mouth-chart-v1')need(m.mouthBank.observedOralCalibration?.kind==='canthal-reader-oral-calibration-v4','Canthal oral photographs require coherent canthal lip calibration');
 need(!m.forelock,'Detached experimental forelock is not part of the accepted recipe');
 return true;
}

export async function buildPortrait({source,photo,authoring,measurements,frontalCrop,nativeMatting,nativePrincipal,openingResponse,maxillaryRecession,speechProfile,outputDir,runtime,localHairSupport,oralCalibration,dentalReconstruction,oralDonor,oralScene,reviewedLabialAttachment,reviewedExternalLips,reviewedLipBoundaries,reviewedClosedContact,nativeLabialBoundaries,commissuralTissue,upperArcadeProjection,oralAnatomicalOwnership,observedHead,bodyFoundation,jawBoundaryRepair=false,measuredLipProfiles=false,observedUpperHeadRelief=false,observedHeadFinish,observedHairMatte,observedHairCrown,nativeHairEdgeRgb=false,nativeMouthResponse,expressionMasterMedia,textureEdits,watermarkRepairs,signal,onProgress=()=>{}}){
 need(typeof nativeHairEdgeRgb==='boolean'&&(!nativeHairEdgeRgb||nativeMatting),'Native hair edge correction requires native matte evidence');
 need(typeof measuredLipProfiles==='boolean','Boolean measured lip profile option required');
 const started=performance.now(),times={};
 const progress=(stage,status)=>onProgress({stage,status});
 async function timed(stage,fn){progress(stage,'running');const t=performance.now();const result=await fn();times[stage]=(performance.now()-t)/1000;progress(stage,'complete');return result;}
 const out=path.resolve(outputDir);await noLinks(out,{missing:true});
 need(within(runtime.writeRoot,out),'Portrait output must be inside the configured native write root');
 const imageRuntime=await checkRuntimeImageRuntime(runtime,signal);
 const records=await Promise.all([fileRecord(source,{packOutput:true}),fileRecord(photo),fileRecord(authoring),fileRecord(measurements),fileRecord(frontalCrop),fileRecord(nativeMatting)]);
 const [sourceRecord,photoRecord,authorRecord,measureRecord,cropRecord,mattingRecord]=records;
 const nativeAuthoringRecords=new Set([sourceRecord]);
 const expressionMediaRecord=expressionMasterMedia?await fileRecord(expressionMasterMedia):null;
 if(expressionMediaRecord)records.push(expressionMediaRecord);
 const textureEditRecord=textureEdits?await fileRecord(textureEdits):null;
 if(textureEditRecord)records.push(textureEditRecord);
 const responseInput=openingResponse?await readJson(path.resolve(openingResponse)):null;
 if(responseInput){validateSpeechOpeningResponse(responseInput.value);records.push(responseInput.record);}
 const speechInput=speechProfile?await readJson(path.resolve(speechProfile)):null;
 if(speechInput){
  const {speechRoundingGain,speechRefinement}=speechInput.value;
  need(Object.keys(speechInput.value).length===2&&Number.isFinite(speechRoundingGain)&&speechRoundingGain>=0&&speechRoundingGain<=.5&&validateSpeechRefinement(speechRefinement),'Invalid speech profile input');
  records.push(speechInput.record);
 }
 const authored=(await readJson(authorRecord.path,{expected:authorRecord})).value;
 need(authored.schema==='queen.portrait-authoring-inputs.v2'&&authored.sourcePhotoSha256===photoRecord.sha256,'Authoring inputs belong to another portrait');
 need(typeof authored.subject==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(authored.subject),'Invalid portrait subject filename');
 const authorRoot=path.dirname(authorRecord.path),inventory=await tree(authorRoot);
 const codeInventory=await tree(import.meta.dirname,{skip:['__pycache__']});
 const bodyCodeRoot=path.resolve(import.meta.dirname,'../body-junction'),bodyCodeInventory=await tree(bodyCodeRoot,{skip:['__pycache__']});
 const base=await decodeStableAppearance(await fs.readFile(source));
 need(base.manifest.version===4,'Measured native v4 intermediate required');
 const headFinish=observedHeadFinish?await readJson(path.resolve(observedHeadFinish)):null;
 const hairMatte=observedHairMatte?await readObservedHairMatte(path.resolve(observedHairMatte)):null;
 if(hairMatte){
  need(!localHairSupport&&!headFinish?.value.turnContours,'Observed hair matte requires the standard head composition');
  records.push(...hairMatte.records);
 }
 if(headFinish){
  const {kind,leftLateralScale,rightLateralScale,canthalClosure,hairReference,shortSideContour,leftCrownContour,turnContours,fringeReference,fringePose,rearHinge}=headFinish.value;
  const matchedFringe=kind==='queen.observed-head-finish-v4';
  const paired=matchedFringe||kind==='queen.observed-head-finish-v3';
  const rounded=paired||kind==='queen.observed-head-finish-v2';
  need(Object.keys(headFinish.value).length===(matchedFringe?8:paired?7:rounded?5:4)+Number(rearHinge!==undefined)+Number(rightLateralScale!==undefined)+Number(leftCrownContour!==undefined)&&
   (rearHinge===undefined||validateRearHairHinge(rearHinge))&&
   (leftCrownContour===undefined||validateLeftCrownContour(leftCrownContour))&&
   (rightLateralScale===undefined||Number.isFinite(rightLateralScale)&&rightLateralScale>=0&&rightLateralScale<=1)&&
   Number.isFinite(leftLateralScale)&&leftLateralScale>=0&&leftLateralScale<=1&&
   (rounded?canthalClosure==='photographic-lash-join-v3'&&validateShortSideHairContour(shortSideContour):
    kind==='queen.observed-head-finish-v1'&&canthalClosure==='photographic-open-corner-v2')&&
   hairReference?.sha256===base.manifest.sources[1].rgbSha256,
  'Invalid head finish or mismatched left hair photograph');
  records.push(headFinish.record,await fileRecord(hairReference.path,{expected:hairReference}));
  if(paired){
   need(validateHairTurnContours(turnContours)&&fringeReference&&
    (matchedFringe?!turnContours.ear&&turnContours.fringe.kind==='registered-fringe-profile-v1':
     fringeReference.sha256===base.manifest.sources[3].rgbSha256),
    'Invalid turn contours or mismatched right hair photograph');
   records.push(await fileRecord(fringeReference.path,{expected:fringeReference}));
  }
  if(matchedFringe){
   const pose=await readJson(fringePose.measurements.path,{expected:fringePose.measurements});
   const render=await fileRecord(fringePose.render.path,{expected:fringePose.render});
   const [a,b]=pose.value.rows??[];
   need(pose.value.schema==='queen.native-pose.measurements.v1'&&pose.value.sourceRgbEdited===false&&
    a?.id==='render'&&a.faces===1&&a.imageSha256===render.sha256&&
    b?.id==='reference'&&b.faces===1&&b.imageSha256===fringeReference.sha256&&
    ['pitch','yaw','roll'].every(key=>Math.abs(a.angles?.[key]-b.angles?.[key])<=2),
    'Fringe reference must match the rendered pose within two degrees');
   records.push(pose.record,render);
  }
 }
 const oralSceneRecord=oralScene?await fileRecord(oralScene):null;
 const oralScenePreparation=oralSceneRecord?(await readJson(oralSceneRecord.path,{expected:oralSceneRecord})).value:null;
 const recessionInput=maxillaryRecession?await readJson(path.resolve(maxillaryRecession)):null;
 let recessionFit,recessionCaptureArchive,verticalAttachment;
 if(recessionInput){
  const proof=recessionInput.value;
  const front=oralScenePreparation?.scene.views.find(v=>v.pose.every(x=>x===0));
  need(oralAnatomicalOwnership&&front?.support?.upper&&proof.frontUpperPlate===front.support.upper&&
   proof.kind==='native-bilateral-maxillary-recession-v1'&&canonical(proof.preparation)===canonical(oralSceneRecord),
   'Measured maxillary recession requires the bound canonical upper arcade');
  const [archive,reader,pilot]=await Promise.all([
   fileRecord(proof.archive.path,{expected:proof.archive,packOutput:true}),
   fileRecord(proof.reader.path,{expected:proof.reader}),
   readJson(proof.pilot.path,{expected:proof.pilot}),
  ]);
  need(canonical(pilot.value.archive)===canonical(archive)&&canonical(pilot.value.reader)===canonical(reader),
   'Maxillary measurements require the bound capture pair');
  recessionFit=fitMaxillaryRecession(proof.samples);
  if(proof.verticalAttachment){
   const {anchor,upperAttachmentEvidenceSha256}=proof.verticalAttachment;
   const view=oralScenePreparation.scene.views.find(v=>v.pose[0]===(anchor===1?-1:1)&&v.pose[1]===0);
   need([1,3].includes(anchor)&&view?.upperAttachmentEvidenceSha256&&view.upperAttachmentEvidenceSha256===upperAttachmentEvidenceSha256,
    'Vertical maxillary registration must bind the native lateral incisal measurement');
   verticalAttachment={anchor,evidenceSha256:recessionInput.record.sha256};
  }
  recessionCaptureArchive=archive;
  records.push(recessionInput.record,reader,pilot.record);
 }
 if(oralScenePreparation){
  const scene=validatePhotographicOralScene(oralScenePreparation.scene);
  need(scene.baseRgbSha256===base.manifest.sources[0].rgbSha256,'Oral scene belongs to another portrait');
  for(const pose of [[0,0],[-1,0],[0,-1],[1,0],[0,1]])need(scene.views.some(v=>v.pose.every((n,i)=>n===pose[i])&&[.5,1].every(opening=>v.lowerAttachmentSamples.some(s=>s.opening===opening))),'Full portrait requires all five acquired oral views and both jaw states');
  need(!oralDonor&&!nativeMouthResponse&&!oralCalibration&&!dentalReconstruction,'Acquired oral scene forbids substituted or reconstructed oral recipes');
  records.push(oralSceneRecord);
 }
 let mouthResponse=null;
 if(nativeMouthResponse){
  need(nativeMouthResponse.kind==='interpolated-native-mouth-response-v1'&&nativeMouthResponse.alternativeSource?.path,'Explicit native mouth response provenance required');
  const record=await fileRecord(nativeMouthResponse.alternativeSource.path,{expected:nativeMouthResponse.alternativeSource,packOutput:true});
  const alternative=await decodeStableAppearance(await fs.readFile(record.path));
  nativeAuthoringRecords.add(record);
  const result=interpolateNativeMouthResponse(base,alternative,nativeMouthResponse.alternativeWeight);
  base.rig=result.rig;mouthResponse={...result.audit,primarySource:sourceRecord,alternativeSource:record};records.push(record);
 }
 const measured=(await readJson(measureRecord.path,{expected:measureRecord})).value;
 const observations=base.manifest.sources.slice(0,5).map(s=>{
  const rows=measured.rows.filter(r=>r.imageSha256===s.rgbSha256);need(rows.length===1,'Missing or ambiguous native head measurement');return rows[0];
 });
 const matting=(await readJson(mattingRecord.path,{expected:mattingRecord})).value;
 const silhouettes=await Promise.all(base.manifest.sources.slice(0,5).map(async s=>{
  const nodes=matting.nodes.filter(n=>n.rgb.sha256===s.rgbSha256);
  need(nodes.length===1,'Missing or ambiguous photographic silhouette');
  return fileRecord(nodes[0].alpha.path,{expected:nodes[0].alpha});
 }));
 records.push(...silhouettes);
 const hairCrown=observedHairCrown?await readObservedHairCrown(path.resolve(observedHairCrown),base.manifest,silhouettes):null;
 if(hairCrown){
  need(!headFinish?.value.leftCrownContour&&!headFinish?.value.turnContours&&!observedHead,'Bilateral crown requires an independent hair-only correction');
  records.push(...hairCrown.records);
 }
 const nativeAlphaObservations=base.manifest.sources.slice(0,5).map(s=>{
  const node=matting.nodes.find(n=>n.rgb.sha256===s.rgbSha256);
  return node.nativeAlphaEvidence||node.nativeAlphaProvenance?node:null;
 });
 let principalInput=null;
 if(nativePrincipal){
  const record=await fileRecord(nativePrincipal),value=(await readJson(record.path,{expected:record})).value;
  records.push(record);
  const result=await validateNativePrincipalAppearance(value,{geometryReferenceRgbSha256:base.manifest.sources[0].rgbSha256,frontalCrop:cropRecord},async r=>{const checked=await fileRecord(r.path,{expected:r});records.push(checked);return fs.readFile(checked.path);});
  // Source zero's appearance is explicit and separate from the immutable
  // acquisition chart used by the existing geometric and oral observations.
  nativeAlphaObservations[0]=result.observation;
  principalInput={input:record,...result.evidence};
 }
 let nativeAlphaPreparation;
 if(nativeAlphaObservations.some(Boolean)){
  const checkedAlpha=async r=>{const rec=await fileRecord(r.path,{expected:r});records.push(rec);return fs.readFile(rec.path);};
  for(const node of nativeAlphaObservations.filter(Boolean)){
   await checkedAlpha(node.rgb);await checkedAlpha(node.alpha);
   if(node.nativeAlphaEvidence){
    const norm=JSON.parse(await checkedAlpha(node.nativeAlphaEvidence));
    need(norm.output.sha256===node.rgb.sha256,'Native alpha observation RGB differs');
    await validateNativeImageAlpha(norm,{},null,checkedAlpha);
   }
  }
  nativeAlphaPreparation=Object.fromEntries(await Promise.all([['pythonHelper','python/native_image_alpha.py'],['pythonValidator','python/assisted_imagegen.py'],['javascriptValidator','lib/native-image-alpha.mjs']].map(async([key,file])=>[key,await fileRecord(path.join(ROOT,file))])));
  records.push(...Object.values(nativeAlphaPreparation));
 }

 const seen=new Set(),nativeOralRows=[],nativeMeasurementRecords=[];
 for(const [i,file] of authored.measurements.entries()){
  const p=path.resolve(authorRoot,file);need(within(authorRoot,p),'Authoring measurement escaped bundle');
  const measurement=await readJson(p),m=measurement.value,r=m.rows.filter(r=>r.reference);
  nativeMeasurementRecords.push(measurement.record);nativeOralRows.push(...m.rows.map(row=>({...row,view:i})));
  need(r.length===1&&r[0].rgb.sha256===base.manifest.sources[i].rgbSha256,'Mouth cache belongs to different native photographs');
  for(const row of m.rows){need(!seen.has(row.id),'Duplicate native oral source id');seen.add(row.id);const p=path.resolve(authorRoot,row.rgb.path);need(within(authorRoot,p),'Oral photograph escaped bundle');await fileRecord(p,{expected:row.rgb});}
 }
 need(authored.measurements.length===5,'Five measured oral anchors required');
 const externalLipInput=reviewedExternalLips?await loadReviewedExternalLipCatalog(reviewedExternalLips,nativeOralRows,{referenceRgbSha256:base.manifest.sources[0].rgbSha256}):null;
 if(externalLipInput)records.push(...externalLipInput.records);
 const labialAttachment=reviewedLabialAttachment?await readLabialAttachment(reviewedLabialAttachment,nativeOralRows,base.manifest.sources[0].rgbSha256):null;
 if(labialAttachment){
  need(oralScenePreparation&&nativeLabialBoundaries&&reviewedClosedContact&&externalLipInput,'An isolated labial object requires an observed lip and oral scene');
  records.push(...labialAttachment.records);
 }
 const calibrationPath=path.resolve(authorRoot,authored.calibration);need(within(authorRoot,calibrationPath),'Calibration escaped authoring bundle');
 const calibration=(await readJson(calibrationPath)).value;
 const separated=calibration.oralStrategy==='separate-oral-materials-v1';
 const photographic=calibration.oralStrategy==='photographic-oral-observations-v1';
 need(!photographic||(!oralDonor&&!nativeMouthResponse&&!oralCalibration&&!dentalReconstruction),'Whole photographic observations forbid donor substitution or reconstructed oral recipes');
 need(!separated||(!nativeMouthResponse&&!oralCalibration),'Separate oral strategy forbids manual lip response recipes');
 const photoHashes=new Set();
 const articulated=calibration.photographicOral?.articulators;
 if(articulated){
  need(photographic&&calibration.photographicOral.kind==='photographic-oral-observation-inputs-v2','Photographic articulations require explicit v2 inputs');
  const p=path.resolve(authorRoot,articulated.review.path);need(within(authorRoot,p),'Articulator review escaped bundle');
  await fileRecord(p,{expected:articulated.review});
 }
 for(const row of [...(calibration.mandibleObservation?[calibration.mandibleObservation]:[]),...calibration.lowerOralObservations.map(e=>e.observation),...(articulated?.observations??[]).map(e=>e.observation)]){
  const p=path.resolve(authorRoot,row.rgb.path);need(within(authorRoot,p),'Calibration photograph escaped bundle');await fileRecord(p,{expected:row.rgb});photoHashes.add(row.rgb.sha256);
 }
 for(const file of authored.measurements){const data=(await readJson(path.resolve(authorRoot,file))).value;for(const row of data.rows)photoHashes.add(row.rgb.sha256);}
 const localSupportRecord=localHairSupport?await fileRecord(localHairSupport):null;
 const localSupport=localSupportRecord?(await readJson(localSupportRecord.path,{expected:localSupportRecord})).value:undefined;
 if(localSupport){need(localSupport.schema==='queen.local-photographic-hair-support.v1','Unsupported local hair support recipe');records.push(localSupportRecord);}
 const donor=oralDonor?await readOralDonor(oralDonor,photoRecord.sha256):null;
 if(donor)records.push(...donor.records);
 need(!separated||(donor&&donor.record.sha256===calibration.oralDonor.record.sha256),'Separately acquired oral material required before assembly');
 const rawFrontRows=nativeOralRows.filter(r=>r.view===0).map(({view,...row})=>row);
 need(!reviewedLipBoundaries||(oralScenePreparation&&measuredLipProfiles),'Reviewed native lip boundaries require an acquired oral scene and spatial lip profiles');
 const lipBoundaryInput=reviewedLipBoundaries?await loadReviewedLipBoundaryCatalog(reviewedLipBoundaries,rawFrontRows):null;
 const frontRows=(lipBoundaryInput?.rows??rawFrontRows).map(row=>{const boundary=externalLipInput?.boundaries.find(b=>b.sourceRgbSha256===row.rgb.sha256);return boundary?applyReviewedExternalLip(row,boundary):row;});
 if(lipBoundaryInput){
  const shared=await verifySharedCavityBoundaries(oralScenePreparation,frontRows);
  lipBoundaryInput.evidence.sharedOralBoundaries=shared.evidence;
  records.push(...lipBoundaryInput.records,...shared.records);
 }
 need(!reviewedClosedContact||(oralScenePreparation&&lipBoundaryInput&&measuredLipProfiles),'Observed closed contact requires reviewed open boundaries and a native oral scene');
 const contactReferenceFrame=reviewedClosedContact?Array.from(compileLocalFeatures(base.rig).routes.get('0:jawOpen').features[0].frames[0]):null;
 const closedContactInput=reviewedClosedContact?await loadObservedClosedContactCatalog(reviewedClosedContact,frontRows,{referenceFrame:contactReferenceFrame}):null;
 if(closedContactInput)records.push(...closedContactInput.records);
 need(!nativeLabialBoundaries||closedContactInput,'Mobile labial boundaries require the observed closed contact and oral scene');
 const mobileMeasured=nativeLabialBoundaries?await loadNativeLabialBoundaryCatalog(nativeLabialBoundaries,nativeOralRows,{referenceRow:rawFrontRows.find(r=>r.reference),referenceMeasurement:nativeMeasurementRecords[0],referenceFrame:contactReferenceFrame}):null;
 const mobileLabialInput=mobileMeasured?compileObservedMobileLabialDescriptor(mobileMeasured):null;
 const mobileMaterialBoundaries=mobileMeasured?await nativeLabialMaterialBoundaries(mobileMeasured):null;
 if(oralScenePreparation?.scene.kind==='photographic-oral-scene-v3'){
  need(mobileLabialInput&&mobileMaterialBoundaries,'Soft oral scene requires native mobile boundary evidence');
  const rows=Object.values(mobileMaterialBoundaries).flat().map(item=>({rgb:{sha256:item.sourceRgbSha256},observedMobileLabialBoundary:item.boundary}));
  const shared=await verifySharedCavityBoundaries(oralScenePreparation,rows);
  mobileLabialInput.evidence.sharedOralBoundaries=shared.evidence;records.push(...shared.records);
 }

 if(mobileLabialInput)mobileLabialInput.evidence.materialPreparation={kind:'native-mobile-labial-material-boundaries-v1',openAngularNodes:24,closedRowsUnchanged:!mobileMeasured.coverage.completeFiveView,allMaterialsUseNativeColumns:mobileMeasured.coverage.completeFiveView,rawLandmarksUnchanged:true,externalOralAlphaUnchanged:true};
 if(mobileMeasured)records.push(...mobileMeasured.records,...nativeMeasurementRecords);
 let observedProfile=null;
 if(separated||photographic){
  observedProfile=registerReaderAperture(deriveSubjectOralCalibration({anchors:[{referenceRgbSha256:base.manifest.sources[0].rgbSha256,...(closedContactInput?{reference:{frame:contactReferenceFrame}}:{})}]},frontRows,{closedContact:closedContactInput?.descriptor}),responseInput?.value);
  const result=observedNativeMouthResponse(base,frontRows,observedProfile);base.rig=result.rig;mouthResponse={...result.audit,primarySource:sourceRecord};
  const attachment=calibration.upperAttachmentObservation;
  const attachmentReference=await resolveNativeUpperAttachment({attachment,frontRows,reference:calibration.upperAttachmentReference,authorRoot});
  const nativeAttachment=attachmentReference.row;records.push(...attachmentReference.records);
  if(attachmentReference.records.length)photoHashes.add(nativeAttachment.rgb.sha256);
  need(attachment.kind!=='native-incisal-position-v1'||nativeAttachment,'Upper attachment observation differs');
  need(!photographic||nativeAttachment,'Photographic oral geometry requires its measured native attachment');
  calibration.independentUpperAttachment={...measuredDonorUpperAttachment(nativeAttachment?{measuredRow:nativeAttachment,evidence:attachment}:donor,frontRows.find(r=>r.reference),base.rig),positionSource:attachment.kind,donorProvidesLipGeometry:false};
 }
 const evidenceSha256=sha(Buffer.from(canonical({...(hairCrown?{observedHairCrown:hairCrown.record}:{}),...(nativeHairEdgeRgb?{nativeHairEdgeRgb:true}:{}),...(labialAttachment?{reviewedLabialAttachment:labialAttachment.record}:{}),...(hairMatte?{observedHairMatte:hairMatte.record}:{}),...(headFinish?{observedHeadFinish:headFinish.record}:{}),...(observedUpperHeadRelief?{observedUpperHeadRelief:true}:{}),...(responseInput?{speechOpeningResponse:responseInput.record}:{}),...(recessionInput?{maxillaryRecession:recessionInput.record}:{}),...(speechInput?{speechProfile:speechInput.record}:{}),...(principalInput?{nativePrincipalAppearance:principalInput}:{}),...(oralSceneRecord?{oralScene:oralSceneRecord}:{}),...(externalLipInput?{reviewedExternalLips:externalLipInput.evidence}:{}),...(lipBoundaryInput?{reviewedLipBoundaries:lipBoundaryInput.evidence}:{}),...(closedContactInput?{reviewedClosedContact:closedContactInput.evidence}:{}),...(mobileLabialInput?{nativeLabialBoundaries:mobileLabialInput.evidence}:{}),...(donor?{oralDonor:donor.record}:{}),...(mouthResponse?{nativeMouthResponse:mouthResponse}:{}),sourcePhoto:photoRecord.sha256,frontalCrop:cropRecord.sha256,...(nativeAlphaPreparation?{nativeAlphaPreparation,nativeAlphaObservations}:{}),...(localSupportRecord?{localHairSupport:localSupportRecord}:{}),silhouettes:silhouettes.map(r=>r.sha256),nativePhotos:base.manifest.sources.map(s=>s.rgbSha256),authoring:inventory,code:codeInventory})));
 await fs.mkdir(out,{mode:0o700});
 const manifest=structuredClone(base.manifest);let geometry=base.geometry;
 const angularDomain=calibrateAngularDomain(manifest.calibration);
 manifest.calibration=angularDomain.calibration;
 if(observedUpperHeadRelief)manifest.calibration.canthalClosure='observed-closed-corner-v1';
 if(headFinish)manifest.calibration.canthalClosure=headFinish.value.canthalClosure;
 const depthCalibration=estimateNativeDepth(manifest,geometry,manifest.motionRig);
 // One usable lateral view cannot disambiguate generated anatomy from crop
 // drift as well as two. Retain half its departure from the measured depth.
 depthCalibration.unregularizedGain=depthCalibration.gain;
 depthCalibration.viewSupport=depthCalibration.views.filter(v=>v.accepted).length/2;
 depthCalibration.gain=1+(depthCalibration.gain-1)*depthCalibration.viewSupport;
 // Restore the sites used by the accepted jaw, chin and commissure fields.
 for(const ids of [[172,136,150,149,176,397,365,379,378,400],[377,187,280,411,291]]){
  geometry=refineMotionSupport(geometry,ids.map(id=>({id,point:manifest.motionRig.landmarks[id].slice(0,2)}))).geometry;
 }
 manifest.vertices=geometry.reference.length/2;manifest.triangles=geometry.indices.length/3;
 const local=compileLocalFeatures(base.rig),frames=Array.from({length:5},(_,anchor)=>{
  const feature=local.routes.get(anchor+':jawOpen')?.features[0];need(feature,'Missing native jaw route');
  return {anchor,frame:Array.from(feature.frames[0]),inner8:feature.points[0].map(p=>Array.from(p))};
 });
 const photos=[];
 for(let i=0;i<5;i++){const file=path.join(out,`native-${i}.webp`);await fs.writeFile(file,base.media[i].image,{flag:'wx'});photos.push(file);}
 const input={schema:'queen.portrait-preparation.v1',measuredLipProfiles,...(nativeHairEdgeRgb?{nativeHairEdgeRgb:true}:{}),...(observedUpperHeadRelief?{observedUpperHeadRelief:true}:{}),...(principalInput?{nativePrincipalAppearance:principalInput}:{}),...(donor?{oralDonorSha256:donor.record.sha256}:{}),sourcePhotoSha256:photoRecord.sha256,evidenceSha256,frontalCrop:cropRecord,silhouettes,...(nativeAlphaPreparation?{nativeAlphaObservations,nativeAlphaPreparation}:{}),...(localSupport?{localHairSupport:localSupport}:{}),
  ...(labialAttachment?{reviewedLabialAttachment:{record:labialAttachment.record,observations:labialAttachment.observations}}:{}),
  ...(externalLipInput?{reviewedExternalLipBoundaries:externalLipInput.boundaries,reviewedExternalLipEvidence:externalLipInput.evidence}:{}),
  ...(lipBoundaryInput?{reviewedFrontRows:lipBoundaryInput.rows,reviewedLipBoundaryEvidence:lipBoundaryInput.evidence}:{}),
  ...(closedContactInput?{observedClosedContact:closedContactInput.descriptor,observedClosedContactEvidence:closedContactInput.evidence}:{}),
  ...(mobileMaterialBoundaries?{reviewedAngularBoundaries:mobileMaterialBoundaries,nativeMobileBoundaryEvidence:mobileLabialInput.evidence}:{}),
  ...(hairMatte?{observedHairMatte:hairMatte.value}:{}),
  manifest,geometry:Object.fromEntries(Object.entries(geometry).map(([k,v])=>[k,Array.from(v)])),photos,observations,frames,depthCalibration,
  authoring:authorRecord.path,parserCode:runtime.sources.faceParserCode,parserWeights:runtime.sources.faceParserWeights,pythonMatting:runtime.executables.pythonMatting};
 const helper=path.join(import.meta.dirname,'python/prepare.py');
 const sandbox=runtime.sandbox;await fileRecord(sandbox.profile,{expected:{sha256:sandbox.profileSha256}});
 need(sandbox.networkDenied&&sandbox.writesConfined&&sandbox.packReadsDenied,'Offline native sandbox required');
 const prefix={executable:sandbox.executable,args:sandbox.args.map(s=>s.replaceAll('{writeRoot}',runtime.writeRoot).replaceAll('{sandboxProfile}',sandbox.profile))};
 if(observedHead)await runChild({executable:process.execPath,args:[path.join(ROOT,'scripts/update-observed-head-build-identity.mjs'),'--check'],cwd:runtime.writeRoot,env:runtime.env,prefix,signal,timeoutMs:60000});
 const env={...runtime.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONPATH:path.join(ROOT,'python'),QUEEN_OFFLINE_STAGE_ROOT:path.resolve(runtime.writeRoot)};
 async function pythonTool(file,args){await runChild({executable:runtime.executables.pythonScientific,args:[file,...args],cwd:out,env,prefix,signal,timeoutMs:1200000});}
 async function python(args){await pythonTool(helper,args);}
 const inputPath=path.join(out,'input.json');await freshJson(inputPath,input);
 await timed('preparePortrait',()=>python(['--input',inputPath,'--output',path.join(out,'prepared')]));
 const prepared=(await readJson(path.join(out,'prepared/prepared.json'),{limit:16*1024*1024})).value;
 const mouthPath=path.join(out,'prepared/mouth/metadata.json');
 const metadata=(await readJson(mouthPath)).value;
 if(closedContactInput){
  need(canonical(metadata.anchors[0].reference.frame)===canonical(contactReferenceFrame),'Prepared closed-contact reference frame differs');
  metadata.observedClosedContact=structuredClone(closedContactInput.descriptor);
  metadata.photographicOralMaterial=structuredClone(oralScenePreparation.scene);
 }
 if(mobileLabialInput){
  const labialPreparation=(await readJson(path.join(out,'prepared/mouth/measurements.json'),{limit:16*1024*1024})).value;
  await reviewNativeLabialCrosschecks(mobileLabialInput,labialPreparation);
  attachObservedMobileLabialMaterial(mobileLabialInput,externalLipInput?.rows??nativeOralRows,labialPreparation);
  metadata.observedMobileLabial=mobileLabialInput.descriptor;await freshJson(path.join(out,'native-labial-boundaries.json'),{measured:mobileMeasured,fits:mobileLabialInput.fits,evidence:mobileLabialInput.evidence});
 }
 const preparedGeometry=Object.fromEntries(Object.entries(prepared.geometry).map(([k,v])=>[k,k==='indices'?Uint32Array.from(v):Float32Array.from(v)]));
 if(observedProfile)metadata.observedOralCalibration=registerSubjectOralCentres(observedProfile,frontRows,compileOralCalibrationSampler(prepared.manifest,preparedGeometry,base.rig,observedProfile),{referenceFrame:metadata.anchors[0].reference.frame,closedContact:closedContactInput?.descriptor,openingResponse:responseInput?.value});
 const rigCalibration=calibrateOralRig({manifest:prepared.manifest,geometry:preparedGeometry,rig:base.rig,frontRows,calibration,oralArticulation:prepared.oralArticulation,metadata,openingResponse:responseInput?.value});
 if(lipBoundaryInput)rigCalibration.reviewedLipBoundaries=lipBoundaryInput.evidence;
 if(closedContactInput)rigCalibration.reviewedClosedContact=closedContactInput.evidence;
 if(mobileLabialInput)rigCalibration.nativeLabialBoundaries=mobileLabialInput.evidence;
 if(observedProfile){
  const outerSupport=measuredLipProfiles?(photographic?await readPhotographicLipSupport(path.join(out,'prepared/mouth'),metadata,{reviewedRows:frontRows}):(await readJson(path.join(out,'prepared/mouth/measurements.json'))).value.find(r=>r.anchor===0)?.outerLipSupport):undefined;
  need(!measuredLipProfiles||outerSupport,'Measured outer lip evidence required');
  metadata.observedLipThickness=deriveObservedLipThickness(metadata.observedOralCalibration,frontRows,{spatial:measuredLipProfiles,outerSupport,...(measuredLipProfiles?{upperReference:metadata.anchors[0].reference}:{}),closedContact:closedContactInput?.descriptor,closedContactEvidence:closedContactInput?.evidence});
 }
 if(mouthResponse)rigCalibration.nativeMouthResponse=mouthResponse;
 const observedOral=applyObservedOralCalibration(metadata,frontRows,oralCalibration);if(observedOral)rigCalibration.observedOralCalibration=observedOral;
 await fs.writeFile(mouthPath,JSON.stringify(metadata)+'\n');
 await freshJson(path.join(out,'rig-calibration.json'),{depthCalibration,angularDomain:angularDomain.audit,...rigCalibration});
 const compiledMouth=await timed('compileMouth',()=>compileMouthBank({source,observation:path.join(out,'prepared/mouth/metadata.json'),python:runtime.executables.pythonScientific,openingResponse:responseInput?.value}));
 const mouthCompilationPath=path.join(out,'mouth-compilation.json');await freshJson(mouthCompilationPath,compiledMouth.receipt);
 for(const r of compiledMouth.receipt.fileRecords){const prior=records.find(p=>p.path===r.path);if(prior)need(prior.sha256===r.sha256&&prior.bytes===r.bytes,'Mouth compilation input changed');else records.push(r);}
 const d=compiledMouth.decoded;
 d.geometry=preparedGeometry;
 if(mouthResponse)d.rig=base.rig;
 d.manifest={...prepared.manifest,version:5,mouthBank:{...d.manifest.mouthBank,maxillaryCurve:{kind:'surface-projected-maxilla-v1',gain:.7}}};
 const m=d.manifest;
 if(responseInput)m.calibration={...m.calibration,speechOpeningResponse:structuredClone(responseInput.value)};
 if(recessionInput){
  need(m.mouthBank.upperDentalRegistration,'Canonical upper dental registration missing');
  Object.assign(m.mouthBank.upperDentalRegistration,{
   recess:recessionFit.recess,recessEvidenceSha256:recessionInput.record.sha256,
   ...(verticalAttachment?{verticalAttachment}:{})
  });
 }
 // Provenance is content-based; temporary output paths must not alter the archive.
 m.mouthBank.evidenceSha256=evidenceSha256;
 async function material(name){return Promise.all(prepared.media[name].map(async(r,textureId)=>{
  const p=path.resolve(out,'prepared',r.file);need(within(path.join(out,'prepared'),p),'Prepared media escaped stage');await fileRecord(p,{expected:r});return {textureId,image:new Uint8Array(await fs.readFile(p))};
 }));}
 d.media=await material('native');
 for(const [key,name,kind,gain] of [['hairAppearance','hair','registered-hair-v1',.65],['faceAppearance','face','registered-face-v1',.6]]){
  d[key]={media:await material(name)};m[key]={kind,referenceRgbSha256:m.sources[0].rgbSha256,evidenceSha256,gain,views:d[key].media.map((p,i)=>({index:[1,3][i],imageSha256:sha(p.image)}))};
 }
 d.hairVolume={media:await material('volume'),rim:{image:(await material('rim'))[0].image}};
 m.hairVolume={kind:'layered-hair-volume-v1',referenceRgbSha256:m.sources[0].rgbSha256,evidenceSha256,fadeYawDegrees:1.6,
  ...(headFinish?{leftLateralScale:headFinish.value.leftLateralScale}:{}),
  ...(headFinish?.value.rightLateralScale!==undefined?{rightLateralScale:headFinish.value.rightLateralScale}:{}),
  ...(headFinish?.value.shortSideContour?{shortSideContour:headFinish.value.shortSideContour}:{}),
  ...(headFinish?.value.leftCrownContour?{leftCrownContour:headFinish.value.leftCrownContour}:{}),
  ...(headFinish?.value.turnContours?{turnContours:headFinish.value.turnContours}:{}),
  ...(headFinish?.value.rearHinge?{rearHinge:headFinish.value.rearHinge}:{}),
  ...(hairCrown?{observedCrown:hairCrown.descriptor}:{}),
  depthOffsets:prepared.depthOffsets,...(prepared.terminalCaps.length?{terminalCaps:prepared.terminalCaps}:{}),views:d.hairVolume.media.map((p,i)=>({index:[1,3][i],imageSha256:sha(p.image)})),
  rimBlend:{kind:'outer-hair-rim-v1',imageSha256:sha(d.hairVolume.rim.image),gain:.98,fullYawDegrees:8}};
 if(hairMatte?.value.kind==='queen.observed-angular-hair-matte-v1'){
  const pixels=new Uint8Array(await fs.readFile(path.join(out,'prepared/hair-matte.rg')));
  need(pixels.length===768*768*2,'Invalid prepared angular hair matte');
  d.hairVolume.angularMatte={pixels};
  m.hairVolume.angularMatte={kind:'angular-hair-coverage-v1',imageSha256:sha(pixels),
   yawSign:hairMatte.value.yawSign,curve:hairMatte.value.curve};
 }
 need(typeof jawBoundaryRepair==='boolean','Boolean jaw boundary preparation option required');
 if(jawBoundaryRepair)await timed('prepareJawBoundaryRelief',()=>prepareJawBoundaryRelief({decoded:d,directory:path.join(out,'jaw-relief')}));
 await timed('prepareEarRelief',()=>prepareEarRelief({decoded:d,labels:path.join(out,'prepared/labels.png'),photo:path.join(out,'prepared',prepared.media.native[0].file),directory:path.join(out,'ear-relief'),runPython:pythonTool}));
 const surface=compileContinuousSurface(m,d.geometry,m.motionRig),views=[];
 const limits=m.calibration.requestedDegreesPerUnit;
 for(const [yaw,pitch] of [[-limits.yaw,0],[limits.yaw,0],[0,-limits.pitch],[0,limits.pitch]]){
  surface.update(yaw,pitch,0,0,{opening:-.16,width:0});
  const p=hairVolumePose(yaw,pitch,0,1.6,hairLateralRelief(m.hairVolume,yaw));
  const front=Array.from(m.hairVolume.shortSideContour||m.hairVolume.leftCrownContour||m.hairVolume.turnContours||m.hairVolume.observedCrown?surface.target:surface.headTarget);
  const back=Array.from(surface.rearTarget,(v,i)=>v+prepared.depthOffsets[Math.floor(i/2)]*p.projection[i%2]);
  views.push({yaw,pitch,front,back});
 }
 need(prepared.rearHairSource&&typeof prepared.rearHairSource.file==='string','Separated rear hair master required');
 const rearHairPath=path.resolve(out,'prepared',prepared.rearHairSource.file);need(within(path.join(out,'prepared'),rearHairPath),'Rear hair source escaped stage');await fileRecord(rearHairPath,{expected:prepared.rearHairSource});
 const projection=path.join(out,'projection.json');await freshJson(projection,{reference:Array.from(d.geometry.reference),views,photo:rearHairPath,labels:path.join(out,'prepared/labels.png'),angular:prepared.media.hair.map(r=>path.join(out,'prepared',r.file)),volume:prepared.media.volume.map(r=>path.join(out,'prepared',r.file))});
 await timed('prepareFibers',()=>python(['--fibers','--input',projection,'--output',path.join(out,'fibers.bin')]));
 d.hairVolume.media=await Promise.all([0,1].map(async textureId=>({textureId,image:new Uint8Array(await fs.readFile(path.join(out,`fiber-volume-${textureId}.webp`)))})));
 m.hairVolume.views=d.hairVolume.media.map((p,i)=>({index:[1,3][i],imageSha256:sha(p.image)}));
 const fb=await fs.readFile(path.join(out,'fibers.bin')),fields=new Float32Array(fb.buffer.slice(fb.byteOffset,fb.byteOffset+fb.byteLength));
 d.hairVolume.fiber={fields,image:(await material('fiber'))[0].image};m.hairVolume.fiberRegistration={kind:'projected-fiber-registration-v1',imageSha256:sha(d.hairVolume.fiber.image),fieldSha256:sha(fb),gain:.82};
 const attachmentEvidence=labialAttachment?await attachPreparedLabialMaterial(d,labialAttachment,path.join(out,'prepared/mouth')):null;
 requireCurrentPortrait(d);
 const commissuralInput=commissuralTissue?await timed('prepareCommissuralTissue',()=>readCommissuralTissueInput(commissuralTissue,{bank:m.mouthBank,catalogRecord:mobileLabialInput?.evidence.catalog,replayPhotometry:async preparation=>{
  const replayOut=path.join(out,'commissural-photometry-replay');
  await runChild({executable:runtime.executables.pythonScientific,args:[path.join(ROOT,'lib/portrait-build/python/commissural_tissue.py'),'--verify-preparation',preparation.path,'--output',replayOut],cwd:out,env,prefix,signal,timeoutMs:1200000});
  const report=JSON.parse(await fs.readFile(path.join(replayOut,'replay.json'),'utf8'));
  need(report.kind==='queen.commissural-photometry-replay.v1'&&canonical(report.preparation)===canonical(preparation)&&report.exactReplay===true&&report.productionAccepted===false,'Exterior photometry native replay failed');
 }})):null;
 const images=await timed('encodeImages',()=>prepareRuntimeImages(d,{directory:path.join(out,'runtime-images'),expressionMasterMedia:expressionMediaRecord?.path,textureEdits:textureEditRecord?.path,watermarkRepairs,upperDentalSymmetry:oralCalibration?.upperDentalSymmetry,upperDentalTerminals:oralCalibration?.upperDentalTerminals,visibleDentalContact:oralCalibration?.visibleDentalContact,dentalReconstruction,oralDonor:donor,oralScene:oralScenePreparation,commissural:commissuralInput,
  runPython:(file,args)=>runChild({executable:runtime.executables.pythonImages,args:[file,...args],cwd:out,env,prefix,signal,timeoutMs:1200000})}));
 if(commissuralInput){
  need(oralScenePreparation&&mobileLabialInput,'Observed commissural tissue requires the measured native oral path');
  m.mouthBank.preparedMaterials=structuredClone(images.oralMaterial);
  m.mouthBank.commissuralTissue=structuredClone(commissuralInput.descriptor);
  for(const [i,texture]of m.mouthBank.commissuralTissue.textures.entries())texture.imageSha256=sha(images.commissural[i].image);
  records.push(...commissuralInput.evidence.records);
  await freshJson(path.join(out,'commissural-tissue.json'),commissuralInput.evidence);
 }
 const upperProjectionInput=upperArcadeProjection?await timed('prepareUpperArcadeProjection',()=>readUpperArcadeProjectionInput(upperArcadeProjection,{preparation:oralScenePreparation,preparationRecord:oralSceneRecord})):null;
 if(upperProjectionInput){
  images.oralMaterial={...images.oralMaterial,upperArcadeProjection:upperProjectionInput.descriptor};
  m.mouthBank.preparedMaterials=structuredClone(images.oralMaterial);
  records.push(...upperProjectionInput.evidence.records);
  await freshJson(path.join(out,'upper-arcade-projection.json'),upperProjectionInput.evidence);
 }
 const oralOwnershipInput=oralAnatomicalOwnership?await timed('prepareOralAnatomicalOwnership',()=>readOralAnatomicalOwnershipInput(oralAnatomicalOwnership,{preparation:oralScenePreparation,preparationRecord:oralSceneRecord})):null;
 if(oralOwnershipInput){
  images.oralMaterial={...images.oralMaterial,anatomicalOwnership:oralOwnershipInput.descriptor,
   ...(oralOwnershipInput.lowerLipRegistration?{lowerLipRegistration:oralOwnershipInput.lowerLipRegistration}:{})};
  validatePhotographicOralScene(images.oralMaterial);m.mouthBank.preparedMaterials=structuredClone(images.oralMaterial);
  validateOralOwnershipPrerequisites(m.mouthBank);
  records.push(...oralOwnershipInput.evidence.records);
  await freshJson(path.join(out,'oral-anatomical-ownership.json'),oralOwnershipInput.evidence);
 }
 // Reference-chart material and optional photometry both require native byte replay.
 let photometryReplayIndex=0;
 async function replaySourcePhotometry(request){
  const stem=path.join(out,`source-photometry-admission-${photometryReplayIndex++}`),input=stem+'.json';
  await freshJson(input,request);const inputRecord=await fileRecord(input);
  // Native image preparation receipts include exact PNG bytes. Replay them
  // with their image/matting runtime; the normal portrait math stays scientific.
  await runChild({executable:runtime.executables.pythonMatting,args:[path.join(ROOT,'python/verify_source_photometry.py'),'--input',input,'--output',stem],cwd:out,env,prefix,signal,timeoutMs:1200000});
  const resultRecord=await fileRecord(path.join(stem,'report.json'),{limit:4*1024*1024});
  const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedObservedBytes(resultRecord,4*1024*1024)));
  need(result.kind===(request.kind==='queen.source-material-admission.v1'?'queen.source-material-admitted.v1':'queen.source-photometry-admitted.v1')&&canonical(result.request)===canonical(inputRecord)&&result.exactReplay===true&&result.alphaAndConfidenceExact===true&&result.productionAccepted===false,'Native source photometry replay failed');
  await fileRecord(input,{expected:inputRecord,limit:inputRecord.bytes});
 }
 const headInput=observedHead?await timed('prepareObservedHead',()=>readObservedHeadInput(observedHead,{sourcePhotoSha256:photoRecord.sha256,baseRgbSha256:m.sources[0].rgbSha256,vertexCount:m.vertices,chartSize:m.size,replaySourcePhotometry})):null;
 if(headInput){d.observedHead=headInput.corrections;records.push(...headInput.records);}
 const bodyInput=bodyFoundation?await timed('prepareBodyFoundation',()=>prepareBodyRecipe(bodyFoundation,{portraitRgbSha256:m.sources[0].rgbSha256,sourcePhotoSha256:photoRecord.sha256,writeRoot:out,runPython:(file,args)=>runChild({executable:runtime.executables.pythonImages,args:[file,...args],cwd:out,env,prefix,signal,timeoutMs:1200000})})):null;
 if(bodyInput){records.push(await fileRecord(bodyFoundation,{expected:{sha256:bodyInput.recipeSha256}}));const root=path.dirname(path.resolve(bodyFoundation));for(const p of bodyInput.recipe.sources)records.push(await fileRecord(path.resolve(root,p.file),{expected:{sha256:p.sha256}}));}
 const encoded=await timed('encodePortrait',()=>encodeRuntimePortrait(d,{images,speechProfile:speechInput?.value,...(bodyInput?{bodyFoundation:preparedFoundation(bodyInput)}:{})}));
 const validated=await decodeRuntimePortrait(encoded.bytes);requireCurrentPortrait(validated);
 const headBindings=validated.observedHead?await verifyObservedHeadBindings(validated):null;
 let poses=0;const s=compileContinuousSurface(validated.manifest,validated.geometry,validated.manifest.motionRig,validated.observedHead?{...validated.observedHead.bindingOptions.surfaceOptions,observedHead:{descriptor:validated.observedHead.fields,expectedBindings:headBindings.geometryBindings}}:{independentAxes:true});
 const correctedHair=validated.manifest.hairVolume.shortSideContour||validated.manifest.hairVolume.leftCrownContour||validated.manifest.hairVolume.turnContours||validated.manifest.hairVolume.observedCrown;
 const baselineHead=validated.observedHead||correctedHair?compileContinuousSurface(
  correctedHair?{...validated.manifest,hairVolume:{...validated.manifest.hairVolume,shortSideContour:undefined,leftCrownContour:undefined,turnContours:undefined,observedCrown:undefined}}:validated.manifest,
  validated.geometry,validated.manifest.motionRig,validated.observedHead?.bindingOptions.surfaceOptions??{independentAxes:true}):null;
 const posePlan=observedHeadPosePlan(validated.observedHead?.fields),posePlanPath=path.join(out,'pose-check-plan.json');
 await freshJson(posePlanPath,posePlan);
 let retainedHeadArea=1,headTrianglesChecked=0;
 for(const [poseIndex,pose] of posePlan.poses.entries()){
  const {yaw,pitch,opening,width,roll,brow}=pose;
  try{
   const target=s.update(yaw*limits.yaw,pitch*limits.pitch,roll,brow,{opening,width});need(target.every(Number.isFinite),'Nonfinite portrait projection');
   if(baselineHead){
    baselineHead.update(yaw*limits.yaw,pitch*limits.pitch,roll,brow,{opening,width});
    const volume=validated.manifest.hairVolume;
    const areas=compareObservedHeadPoseAreas(s,baselineHead,validated.geometry.indices,{depthOffsets:volume.depthOffsets,yaw:yaw*limits.yaw,pitch:pitch*limits.pitch,roll,fadeYawDegrees:volume.fadeYawDegrees,lateralScale:hairLateralRelief(volume,yaw),strandDepth:validated.observedHead?.bindingOptions.materialOptions.portraitRefinements.hairEdges?.80:.92});
    retainedHeadArea=Math.min(retainedHeadArea,areas.minimumRetainedBaselineArea);headTrianglesChecked+=areas.trianglesChecked;
   }
   poses++;
  }catch(error){
   await freshJson(path.join(out,'pose-check-failure.json'),{kind:'portrait-pose-check-failure-v1',poseIndex,pose,checkedBeforeFailure:poses,error:String(error),details:error.details??null,plan:await fileRecord(posePlanPath),continuousDomainCertified:false});
   throw error;
  }
 }
 for(const r of records)await fileRecord(r.path,{expected:r,limit:r.bytes,packOutput:nativeAuthoringRecords.has(r)});
 if(recessionCaptureArchive)await fileRecord(recessionCaptureArchive.path,{expected:recessionCaptureArchive,packOutput:true});
 await verifyTree(authorRoot,inventory);await verifyTree(import.meta.dirname,codeInventory,{skip:['__pycache__']});await verifyTree(bodyCodeRoot,bodyCodeInventory,{skip:['__pycache__']});
 const output=path.join(out,`${authored.subject}.queen`);await fs.writeFile(output,encoded.bytes,{flag:'wx'});
 const receipt={schema:'queen.current-portrait-build.v1',status:'complete',productionAccepted:false,visualAccepted:false,readerVersion:'1.0.0',format:encoded.format,photoPolicy:'lossless-masters-webp90-selective-watermark',runtimeInventory:encoded.inventory,
  ...(principalInput?{nativePrincipalAppearance:principalInput}:{}),
  ...(responseInput?{speechOpeningResponse:{input:responseInput.record,response:responseInput.value}}:{}),
  ...(recessionInput?{maxillaryRecession:{input:recessionInput.record,fit:recessionFit}}:{}),
  ...(speechInput?{speechProfile:{input:speechInput.record,profile:speechInput.value}}:{}),
  ...(bodyInput?{bodyFoundation:{recipeSha256:bodyInput.recipeSha256,encoding:bodyInput.encoding}}:{}),
  jawBoundaryRepair,measuredLipProfiles,imageRuntime,imageEncoding:await fileRecord(path.join(out,'runtime-images/report.json')),textureMasters:images.textureMasters,
  ...(textureEditRecord?{textureEdits:textureEditRecord}:{}),
  ...(attachmentEvidence?{reviewedLabialAttachment:attachmentEvidence}:{}),
  ...(images.featureRegionsReport?{featureRegions:images.featureRegionsReport}:{}),
  ...(oralSceneRecord?{oralScene:oralSceneRecord,oralSceneEvidence:images.oralSceneEvidence,oralSceneImages:images.oralSceneReport}:{}),
  ...(externalLipInput?{reviewedExternalLips:externalLipInput.evidence}:{}),
  ...(lipBoundaryInput?{reviewedLipBoundaries:lipBoundaryInput.evidence}:{}),
  ...(closedContactInput?{reviewedClosedContact:closedContactInput.evidence}:{}),
  ...(mobileLabialInput?{nativeLabialBoundaries:mobileLabialInput.evidence}:{}),
  ...(commissuralInput?{commissuralTissue:commissuralInput.evidence}:{}),
  ...(upperProjectionInput?{upperArcadeProjection:upperProjectionInput.evidence}:{}),
  ...(oralOwnershipInput?{oralAnatomicalOwnership:oralOwnershipInput.evidence}:{}),
  ...(headFinish?{observedHeadFinish:headFinish.record}:{}),
  ...(hairCrown?{observedHairCrown:hairCrown.record}:{}),
  ...(nativeHairEdgeRgb?{nativeHairEdgeRgb:prepared.audit.studioHairMatte[0].nativeHairEdgeRgb}:{}),
  ...(hairMatte?{observedHairMatte:{input:hairMatte.record,poses:hairMatte.poses,preparation:prepared.audit.observedHairMatte}}:{}),
  ...(correctedHair?{shortSideHairGeometry:{poses,headTrianglesChecked,minimumRetainedBaselineArea:retainedHeadArea,plan:await fileRecord(posePlanPath)}}:{}),
  ...(headInput?{observedHead:headInput.record,observedHeadLocalReview:headInput.review,observedHeadBindings:headBindings,observedHeadGeometry:{poses,regularGridPoses:posePlan.regularGridPoses,additionalSupportPoses:posePlan.additionalPoses,plan:await fileRecord(posePlanPath),headTrianglesChecked,minimumRetainedBaselineArea:retainedHeadArea,requiredRetainedBaselineArea:.5,continuousDomainCertified:false}}:{}),
  oralRigCalibration:await fileRecord(path.join(out,'rig-calibration.json')),
  mouthCompilation:await fileRecord(mouthCompilationPath),
  ...(donor?{oralDonor:donor.record}:{}),...(mouthResponse?{nativeMouthResponse:mouthResponse}:{}),originalPhoto:photoRecord,frontalCrop:cropRecord,nativeMatting:mattingRecord,silhouettes,measuredNativeArchive:sourceRecord,authoringInput:authorRecord,nativeMouthPhotographs:photoHashes.size,acceptedArchiveUsedAsInput:false,
  elapsedSeconds:(performance.now()-started)/1000,stagesSeconds:times,posesChecked:poses,output:await fileRecord(output,{packOutput:true}),stats:encoded.stats};
 await freshJson(path.join(out,'receipt.json'),receipt);return receipt;
}
