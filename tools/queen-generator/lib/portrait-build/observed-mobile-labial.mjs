import {compileNativeLabialShape} from './native-labial-shape.mjs';
import {OBSERVED_MOBILE_LABIAL,OBSERVED_FULL_MOBILE_LABIAL,OBSERVED_MOBILE_LABIAL_MATERIAL,usesNativeExteriorTransport,validateObservedMobileLabial} from '../../../../packages/queen-client/src/head/stable-appearance/observed-mobile-labial.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {featureFrame,toFeaturePoint,fromFeaturePoint} from '../nodal2d/authoring-features.mjs';
import {observedOuterSupportOffset} from './observed-lip-registration.mjs';
import {canonical,sha,fileRecord,readJson} from '../photo-pipeline/lib/files.mjs';
import {requireConsistentLabialSources} from './labial-source-consistency.mjs';

/** Only the shared native loader's complete angular grid can be encoded. The
 * raw traces and exact source records remain in build evidence; no path or
 * subject-specific recipe is needed by the self-contained runtime reader. */
export function compileObservedMobileLabialDescriptor(measured){
 const full=measured?.coverage?.completeFiveView===true;
 if(measured?.kind!=='verified-native-mobile-labial-measurements-v1'||!measured.coverage.completeAngular||measured.observations.length!==(full?45:36))throw new RangeError('Complete verified angular mobile labial measurements required');
 const transport=Object.hasOwn(measured,'exteriorTransport');
 if(transport&&(!full||!usesNativeExteriorTransport(measured.exteriorTransport)))throw new RangeError('Unsupported native exterior transport input');
 const fits=measured.observations.map(o=>compileNativeLabialShape(o,measured));
 const descriptor={kind:full?OBSERVED_FULL_MOBILE_LABIAL:OBSERVED_MOBILE_LABIAL,baseRgbSha256:measured.baseRgbSha256,coordinateFrame:{kind:'canthi-registered-mouth-chart-v1',referenceFrame:[...measured.referenceFrame],referenceCanthalFrame:[...measured.referenceCanthalFrame]},observations:fits.map((s,i)=>{
  const o=measured.observations[i];
  return {view:o.view,width:o.width,opening:o.opening,sourceRgbSha256:o.sourceRgbSha256,nativeSha256:o.nativeSha256,evidenceSha256:o.evidenceSha256,reviewSha256:o.reviewSha256,nativeSize:o.nativeSize,uncertaintyNativePx:o.uncertaintyNativePx,commissureUncertaintyNativePx:o.commissureUncertaintyNativePx,frame:s.frame,input:s.input,fit:{nativePixelsPerLocalUnit:s.nativePixelsPerLocalUnit,maximumSampledErrorNativePx:s.audit.maximumErrorNativePx,continuousErrorCertified:false}};
 })};
 return {descriptor,fits,...(transport?{exteriorTransport:measured.exteriorTransport}:{}),evidence:{kind:'verified-native-mobile-labial-build-evidence-v1',catalog:measured.catalog,records:measured.records,poseSpans:measured.poseSpans,coverage:measured.coverage,...(transport?{exteriorTransport:measured.exteriorTransport}:{}),maximumSampledFitErrorNativePx:Math.max(...fits.map(s=>s.audit.maximumErrorNativePx)),continuousErrorCertified:false,visualAccepted:false,productionAccepted:false}};
}

export {validateObservedMobileLabial};

/** Colour uncertainty may request a source review; it may not silently cut
 * vertical holes through observable lip tissue. This checks existing coverage
 * without raising alpha, moving a contour, or weakening the subpixel rule. */
export function verifyLabialMaterialCoverage(extracted){
 const c=extracted?.coverage,need=(v,m)=>{if(!v)throw new RangeError(m);};
 need(c?.kind==='observed-labial-source-coverage-v1'&&c.minimumObservableThicknessSourcePx===2&&Number.isFinite(c.sourcePixelsPerLocalUnit)&&c.sourcePixelsPerLocalUnit>0,'Exact extracted labial coverage required');
 need(Array.isArray(c.validColumns)&&c.validColumns.length===256&&c.validColumns.every(v=>typeof v==='boolean')&&Array.isArray(c.branches)&&c.branches.length===2,'Complete extracted labial coverage columns required');
 const failures=[];
 for(const [i,b]of c.branches.entries()){
  need(b.branch===['upper','lower'][i]&&Array.isArray(b.thicknessSourcePx)&&b.thicknessSourcePx.length===256&&b.thicknessSourcePx.every(v=>Number.isFinite(v)&&v>=0)&&Array.isArray(b.photometricCoverage)&&b.photometricCoverage.length===256&&b.photometricCoverage.every(v=>Number.isFinite(v)&&v>=0&&v<=1),'Finite anatomical thickness and original photometric coverage required');
  const columns=b.photometricCoverage.flatMap((v,k)=>c.validColumns[k]&&b.thicknessSourcePx[k]>=2&&v===0?[k]:[]);
  if(columns.length)failures.push(`${b.branch} columns ${columns.join(',')}`);
 }
 need(!failures.length,`Unresolved photographic lip coverage for ${extracted.sourceRgbSha256}: ${failures.join('; ')}. Review the native exterior boundary before encoding.`);
 return c;
}

/** Retain read-only source photometry as diagnostic evidence only.
 * Colour/luma confuses native wet or shaded tissue with oral contents, even
 * along the native trace normal. It must neither retrace geometry nor certify
 * anatomy. Admission still uses the bound visual review and geometric gates.
 */
export async function reviewNativeLabialCrosschecks(input,prepared){
 if(input.descriptor.kind!==OBSERVED_FULL_MOBILE_LABIAL)return;
 const need=(v,m)=>{if(!v)throw new RangeError(m);};
 const catalog=(await readJson(input.evidence.catalog.path,{expected:input.evidence.catalog})).value;
 const audits=prepared.flatMap(a=>a.nativeLabialPhotometricCrosschecks??[]),evidence=[];
 need(audits.length===input.descriptor.observations.length&&new Set(audits.map(a=>a.sourceRgbSha256)).size===audits.length,'Complete native photometric diagnostics required');
 for(const observation of input.descriptor.observations){
  const audit=audits.find(a=>a.sourceRgbSha256===observation.sourceRgbSha256);
  const entry=catalog.observations.find(e=>e.view===observation.view&&e.width===observation.width&&e.opening===observation.opening&&e.sourceRgbSha256===observation.sourceRgbSha256);
  need(audit?.kind==='native-mobile-lip-photometric-crosscheck-v1'&&entry&&canonical(audit.trace)===canonical(entry.trace),'Native photometric audit/source trace differs');
  const trace=(await readJson(entry.trace.path,{expected:entry.trace})).value;
  need(canonical(audit.native)===canonical(trace.native)&&audit.contact===(observation.opening===0)&&audit.diagnosticOnly===true&&audit.anatomicalClassification===false&&audit.sourcePixelsChanged===false&&audit.traceChanged===false&&audit.alphaChanged===false,'Photometric diagnostics must retain exact native RGB and anatomy');
  need(audit.parameters?.decision==='raw-unsmoothed-column-shift'&&audit.parameters.uncertaintyNativePx===observation.uncertaintyNativePx&&audit.parameters.commissureUncertaintyNativePx===observation.commissureUncertaintyNativePx,'Photometric diagnostic uncertainty or raw values differ');
  await fileRecord(audit.native.path,{expected:audit.native,limit:64*1024*1024});
  for(const helper of [audit.helper,audit.samplingHelper])await fileRecord(helper.path,{expected:helper,limit:1024*1024});
  const points=(audit.branches??[]).flatMap(b=>b.disagreements.map(p=>({...p,branch:b.branch})));
  need(points.length===audit.disagreementCount&&(!audit.contact||points.length===0)&&new Set(points.map(p=>`${p.branch}:${p.column}`)).size===points.length,'Photometric diagnostic count differs');
  need(points.every(p=>['upper','lower'].includes(p.branch)&&Number.isInteger(p.column)&&p.column>=0&&p.column<256&&[p.native,p.estimatorNative].every(q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite))&&Number.isFinite(p.rawShiftNativePx)&&Number.isFinite(p.uncertaintyNativePx)&&-p.rawShiftNativePx>p.uncertaintyNativePx),'Finite raw photometric diagnostics required');
  evidence.push(audit);
 }
 input.evidence.sourcePhotometricCrosschecks={kind:'verified-native-lip-photometric-diagnostics-v1',observations:evidence,diagnosticOnly:true,anatomicalClassification:false,sourcePixelsChanged:false,traceChanged:false,alphaChanged:false};
}

/** Retain the external material boundary already used by texture preparation.
 * Native inner occlusion and external vermilion are different observables.
 * Register the normalized measurements once; do not rescale native pixels a
 * second time, and do not apply the photometric correction again at runtime. */
export function attachObservedMobileLabialMaterial(input,rows,prepared){
 if(Object.hasOwn(input,'exteriorTransport')&&(!usesNativeExteriorTransport(input.exteriorTransport)||input.descriptor.kind!==OBSERVED_FULL_MOBILE_LABIAL))throw new RangeError('Native exterior transport requires the complete C1 material grid');
 if(input.descriptor.kind!==OBSERVED_FULL_MOBILE_LABIAL)return input;
 const evidence=[];
 const observations=input.descriptor.observations.map(o=>{
  const row=rows.find(r=>r.view===o.view&&r.width===o.width&&r.opening===o.opening&&r.rgb?.sha256===o.sourceRgbSha256);
  if(!row?.mouth?.outer20?.points||row.mouth.outer20.points.length!==20)throw Error('Measured external labial contour required');
  const support=prepared.find(r=>r.anchor===o.view)?.outerLipSupport?.find(r=>r.sourceRgbSha256===o.sourceRgbSha256);
  if(!row.reference&&!row.observedExternalLipBoundary?.fullContourReviewed&&!support)throw Error('Bound external labial preparation required');
  const lips=row.vision.regions.outerLips,sourceFrame=featureFrame([lips[13],lips[7]].toSorted((a,b)=>a[0]-b[0]),0,1),canthi=commonCanthalFrame(row.landmarks),c=input.descriptor.coordinateFrame;
  const outer20=row.mouth.outer20.points.map((p,i)=>{
   const q=toFeaturePoint(p,sourceFrame);
   // Shared terminal points remain exact. Photometry only resolves the two
   // independently acquired skin/vermilion branches between those corners.
   if(i!==0&&i!==10&&!row.observedExternalLipBoundary?.fullContourReviewed)q[1]+=observedOuterSupportOffset(row,i<10?0:1,q[0],support);
   return toFeaturePoint(fromFeaturePoint(toFeaturePoint(fromFeaturePoint(q,sourceFrame),canthi),c.referenceCanthalFrame),c.referenceFrame).map(Math.fround);
  });
  const extracted=prepared.find(r=>r.anchor===o.view)?.finalExternalContours?.filter(r=>r.sourceRgbSha256===o.sourceRgbSha256);
  if(extracted?.length!==1||extracted[0].kind!=='reader-c1-common-canthal-contour-v1'||extracted[0].columns!==256||extracted[0].photometryRepeated!==false||extracted[0].sourcePixelsChanged!==false||canonical(extracted[0].outer20)!==canonical(outer20))throw Error('Atlas final C1 contour differs from encoded native material');
  const coverage=verifyLabialMaterialCoverage(extracted[0]);
  const proof={sourceRgbSha256:o.sourceRgbSha256,measurementRowSha256:sha(Buffer.from(canonical(row))),photometricSupportSha256:support?sha(Buffer.from(canonical(support))):null,outer20,coverage,sourceColourChanged:false};
  const outerEvidenceSha256=sha(Buffer.from(canonical(proof)));evidence.push({...proof,sha256:outerEvidenceSha256});
  return {...o,outer20,outerEvidenceSha256};
 });
 input.evidence.sourceConsistency=requireConsistentLabialSources(observations,input.fits);
 input.descriptor={...input.descriptor,kind:OBSERVED_MOBILE_LABIAL_MATERIAL,columnMapping:'outer-landmark-columns-v1',...(Object.hasOwn(input,'exteriorTransport')?{exteriorTransport:input.exteriorTransport}:{}),observations};
 input.evidence.externalMaterial={kind:'observed-external-labial-material-v1',records:evidence};
 return input;
}
