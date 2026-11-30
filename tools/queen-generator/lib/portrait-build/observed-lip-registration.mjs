import {OBSERVED_LIP_SHAPE_KIND,OBSERVED_LIP_REGISTERED_SHAPE_KIND,OBSERVED_LIP_MATERIAL_PROFILE_KIND,OBSERVED_LIP_CONTOUR_X,observedLipMaterialCoordinates} from '../../../../packages/queen-client/src/head/stable-appearance/observed-lip-thickness.mjs';
import {deriveObservedOralCalibration} from './observed-oral-calibration.mjs';
import {featureFrame,featureBounds,toFeaturePoint,fromFeaturePoint,compileLocalFeatures} from '../nodal2d/authoring-features.mjs';
import {sampleLipCurve} from '../../../../packages/queen-client/src/head/stable-appearance/lip-outer-curve.mjs';
import {innerBoundsPchip} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {CANTHAL_READER_ORAL_CALIBRATION,READER_ORAL_CALIBRATION,usesReaderAperture,observedPhotoOpening,validateObservedOralCalibration} from '../../../../packages/queen-client/src/head/stable-appearance/observed-oral-calibration.mjs';
import {SPEECH_APERTURE_SOURCE_SHA256} from '../../../../packages/queen-client/src/head/stable-appearance/speech-aperture.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {POSE_RELATIVE_ORAL_CENTRE} from '../../../../packages/queen-client/src/head/stable-appearance/pose-relative-oral-centre.mjs';
import {reviewedCavityBranches,reviewedBoundaryBounds} from './reviewed-lip-boundaries.mjs';
import {compileObservedClosedContact} from '../../../../packages/queen-client/src/head/stable-appearance/observed-closed-contact.mjs';
const need=(v,m)=>{if(!v)throw Error(m);};
export const canthalFrame=row=>commonCanthalFrame(row.landmarks);
function sourceLipFrame(row){const lips=row.vision.regions.outerLips;return featureFrame([lips[13],lips[7]].toSorted((a,b)=>a[0]-b[0]),0,1);}
export function measuredLipChart(row,{canonicalCorners=true}={}){
 const lips=row.vision.regions.outerLips,ends=[lips[13],lips[7]].toSorted((a,b)=>a[0]-b[0]),frame=featureFrame(ends,0,1);
 const points=[ends[0],...row.vision.regions.innerLips.slice(0,3),ends[1],...row.vision.regions.innerLips.slice(3)].map(p=>toFeaturePoint(p,frame));
 // Canonical similarity-frame corners remove only Float32 frame roundoff.
 need(Math.hypot(points[0][0]+.5,points[0][1])<1e-5&&Math.hypot(points[4][0]-.5,points[4][1])<1e-5,'Measured lip frame differs');
 if(canonicalCorners){points[0]=[-.5,0];points[4]=[.5,0];}
 const reviewed=reviewedCavityBranches(row)?.map(branch=>branch.map(p=>toFeaturePoint(p,frame)));
 if(reviewed)need(reviewed.every(branch=>branch.every((p,i)=>!i||p[0]>branch[i-1][0])),'Reviewed cavity folds in its mouth frame');
 const chart={frame,points,...(reviewed?{reviewed}: {})},bounds=measuredLipBounds(chart,0),centre=fromFeaturePoint([0,(bounds[0]+bounds[1])/2],frame),eye=canthalFrame(row);
 return {...chart,centre,centreFromEyes:toFeaturePoint(centre,eye)[1],gapIOD:Math.max(0,bounds[1]-bounds[0])*Math.hypot(frame[2],frame[3])/Math.hypot(eye[2],eye[3])};
}
export function measuredLipBounds(chart,x){return chart.reviewed?reviewedBoundaryBounds(chart.reviewed,x):innerBoundsPchip(chart.points,x);}
function check(data,openingResponse){validateObservedOralCalibration(data,{referenceRgbSha256:data.referenceRgbSha256,anchors:[{nodes:data.sourceBindings,...(data.centreRegistration?{reference:{frame:data.centreRegistration.referenceFrame}}:{})}]},openingResponse);return data;}

/** Geometry and material consume the same reviewed boundary when supplied.
 * Vision's outer frame and all raw observations remain unchanged. */
export function deriveSubjectOralCalibration(metadata,rows,{closedContact}={}){
 const referenceRgbSha256=metadata.anchors[0].referenceRgbSha256;
 let data;
 if(closedContact){
  need(Array.isArray(rows)&&rows.length===9&&rows.filter(r=>r.reference).length===1&&rows.find(r=>r.reference)?.rgb.sha256===referenceRgbSha256,'One bound neutral lip reference required');
  const sourceBindings=[];
  for(const width of [-1,0,1])for(const opening of [0,.5,1]){const found=rows.filter(r=>r.width===width&&r.opening===opening);need(found.length===1,'Nine unique lip observations required');sourceBindings.push({width,opening,sourceRgbSha256:found[0].rgb.sha256});}
  need(rows.find(r=>r.reference).width===0&&rows.find(r=>r.reference).opening===0,'Approved closed neutral required');
  // The physical contract replaces the detector's closed aperture before any
  // aperture validity/monotonicity check. Raw evidence is never rewritten.
  data={kind:'observed-oral-calibration-v1',referenceRgbSha256,sourceBindings};
 }else data=deriveObservedOralCalibration(metadata,rows);
 const neutral=rows.find(r=>r.reference),referenceEye=canthalFrame(neutral);
 const contact=closedContact?compileObservedClosedContact(closedContact,{referenceRgbSha256:data.referenceRgbSha256,referenceFrame:metadata.anchors[0].reference?.frame,referenceCanthalFrame:Array.from(referenceEye),sourceBindings:rows.filter(r=>r.opening===0).map(r=>({width:r.width,opening:r.opening,sourceRgbSha256:r.rgb.sha256}))}):null;
 data.increasesIOD=[-1,0,1].map(width=>{const at=opening=>measuredLipChart(rows.find(r=>r.width===width&&r.opening===opening)),closedGap=contact?0:at(0).gapIOD;return [0,...[.5,1].map(o=>at(o).gapIOD-closedGap)];});
 data.centresIOD=[-1,0,1].map(()=>[0,0,0]);
 data.oUpperContours=[0,.5,1].map(opening=>{
  const row=rows.find(r=>r.width===-1&&r.opening===opening),c=contact&&opening===0?{frame:featureFrame([row.vision.regions.outerLips[13],row.vision.regions.outerLips[7]].toSorted((a,b)=>a[0]-b[0]),0,1)}:measuredLipChart(row),sourceEye=canthalFrame(row),scale=Math.hypot(c.frame[2],c.frame[3])/Math.hypot(...sourceEye.slice(2)),x=[0,.1,.2,.3,.4,.45,.5];
  // A closed trace is one observed curve, not the detector's two false edges.
  // Undo its common chart only to express these material ordinates in the
  // retained source mouth frame. Open photographs retain their exact boundary.
  const closedY=u=>toFeaturePoint(fromFeaturePoint(toFeaturePoint(fromFeaturePoint(contact.sample({width:-1,u}),contact.referenceFrame),referenceEye),sourceEye),c.frame)[1];
  const centre=contact&&opening===0?closedY(0):measuredLipBounds(c,0).reduce((a,b)=>a+b)/2;
  const upper=q=>contact&&opening===0?closedY(q):measuredLipBounds(c,q)[0];
  return {opening,sourceRgbSha256:row.rgb.sha256,x,upperHalfIOD:x.map(q=>Math.max(0,centre-(upper(q)+upper(-q))/2)*scale)};
 });
 return check(data);
}

/** Opt into the reader's established articulation domain without modifying raw
 * photo measurements, bindings or coverage admission thresholds. */
export function registerReaderAperture(profile,openingResponse){
 return check({...structuredClone(profile),kind:READER_ORAL_CALIBRATION,readerApertureSourceSha256:SPEECH_APERTURE_SOURCE_SHA256},openingResponse);
}

/** Preserve the measured source centres in one canthal D chart. The runtime
 * evaluates their photo-phase interpolation once and subtracts articulation
 * using its actual pose-neutral surface, rather than fitting a residual grid. */
export function registerSubjectOralCentres(profile,rows,_sample,{referenceFrame,closedContact,openingResponse}={}){
 need(usesReaderAperture(profile),'Reader aperture required for canthal centre registration');
 check(profile,openingResponse);
 need(Array.isArray(rows)&&rows.length===9&&profile.sourceBindings.every(binding=>{
  const found=rows.filter(row=>row.width===binding.width&&row.opening===binding.opening);
  return found.length===1&&found[0].rgb?.sha256===binding.sourceRgbSha256;
 }),'Common centre source observations differ');
 const neutral=rows.find(r=>r.reference);
 need(neutral&&neutral.rgb.sha256===profile.referenceRgbSha256,'Common centre requires the approved reference');
 need(Array.isArray(referenceFrame)&&referenceFrame.length===4&&referenceFrame.every(v=>typeof v==='number'&&Number.isFinite(v)),'Common centre requires its exact mouth reference frame');
 const referenceEye=canthalFrame(neutral);
 const contact=closedContact?compileObservedClosedContact(closedContact,{referenceRgbSha256:profile.referenceRgbSha256,referenceFrame,referenceCanthalFrame:Array.from(referenceEye),sourceBindings:rows.filter(r=>r.opening===0).map(r=>({width:r.width,opening:r.opening,sourceRgbSha256:r.rgb.sha256}))}):null;
 const centresHeadY=[-1,0,1].map(width=>[0,.5,1].map(opening=>{
  if(contact&&opening===0)return contact.sample({width,u:0})[1];
  const row=rows.find(r=>r.width===width&&r.opening===opening);need(row,'Missing common centre observation');
  const sourceEye=canthalFrame(row),centre=measuredLipChart(row).centre;
  return toFeaturePoint(fromFeaturePoint(toFeaturePoint(centre,sourceEye),referenceEye),referenceFrame)[1];
 }));
 const data={...structuredClone(profile),kind:CANTHAL_READER_ORAL_CALIBRATION,centreRegistration:{kind:POSE_RELATIVE_ORAL_CENTRE,coordinateFrameKind:'canthi-registered-mouth-chart-v1',referenceFrame:[...referenceFrame],centresHeadY}};
 delete data.centresIOD;return check(data,openingResponse);
}

/** Place the independently photographed incisal edge in the neutral head's
 * eye-registered chart. Visible crown height is material support; using that
 * whole height as a resting attachment incorrectly lowers the upper arch. */
export function measuredDonorUpperAttachment(donor,neutral,rig){
 const sourceEye=canthalFrame(donor.measuredRow),targetEye=canthalFrame(neutral),e=donor.evidence;
 const sourcePoint=fromFeaturePoint([0,e.upperIncisalY],e.frame),aligned=fromFeaturePoint(toFeaturePoint(sourcePoint,sourceEye),targetEye);
 const frame=compileLocalFeatures(rig).routes.get('0:jawOpen').features[0].frames[0],local=toFeaturePoint(aligned,frame);
 need(Number.isFinite(local[1])&&Math.abs(local[1])<.4,'Unobservable independent upper attachment');
 return {kind:'canthi-registered-donor-incisal-v1',targetY:local[1],sourceRgbSha256:donor.measuredRow.rgb.sha256,referenceRgbSha256:neutral.rgb.sha256,sourcePoint,alignedPoint:aligned,sourceEye:Array.from(sourceEye),referenceEye:Array.from(targetEye),manualOffset:false};
}

/** The texture extractor already found this photographic skin/vermilion
 * transition. Transfer only its reliable inward Y displacement, preserving
 * the measured cavity and any unresolved column. Never infer a missing edge. */
export function observedOuterSupportOffset(row,branch,x,support){
 if(!support||row.reference)return 0;
 const frame=sourceLipFrame(row),s=support[branch===0?'upper':'lower'];
 need(s?.kind==='photometric-outer-vermilion-support-v1'&&s.sourceColourChanged===false&&s.maximumSearchPx===10&&s.maximumThicknessFraction===.9,'Unknown outer lip support evidence');
 need(Array.isArray(s.sourceFrame)&&s.sourceFrame.length===4&&s.sourceFrame.every((v,i)=>Number.isFinite(v)&&Math.abs(v-frame[i])<1e-4),'Outer lip support frame mismatch');
 need(Array.isArray(s.sourceX)&&s.sourceX.length===256&&Array.isArray(s.deltaY)&&s.deltaY.length===256&&Array.isArray(s.geometryFallbackColumnIndices),'Incomplete outer lip support');
 const length=Math.hypot(...frame.slice(2));
 need(s.sourceX.every(Number.isFinite)&&s.deltaY.every(v=>Number.isFinite(v)&&Math.abs(v)*length<=10+1e-7&&(branch===0?v>=-1e-10:v<=1e-10))&&s.geometryFallbackColumnIndices.every(i=>Number.isInteger(i)&&i>=0&&i<256),'Invalid outer lip displacement');
 // Only local brackets are consumed: collapsed remote corner samples are
 // irrelevant, but a fold or uncertain bracket cannot invent a correction.
 let bracket=-1;
 for(let i=0;i<255;i++)if(s.sourceX[i]<=x&&x<s.sourceX[i+1]){if(bracket!==-1)throw Error('Folded outer lip support');bracket=i;}
 if(bracket<0||s.geometryFallbackColumnIndices.includes(bracket)||s.geometryFallbackColumnIndices.includes(bracket+1))return 0;
 const t=(x-s.sourceX[bracket])/(s.sourceX[bracket+1]-s.sourceX[bracket]);return s.deltaY[bracket]*(1-t)+s.deltaY[bracket+1]*t;
}
/** The lip material already maps corresponding outer landmarks into the
 * neutral chart. Shape measurements must use those same horizontal addresses,
 * rather than projecting the source-photo X directly onto the live face. */
export function registeredUpperSourceX(reference,source,x){
 need(reference?.length===11&&Number.isFinite(x)&&reference.every((p,i)=>p?.length===2&&p.every(Number.isFinite)&&(!i||p[0]>reference[i-1][0])),'Unobservable upper lip correspondence');
 const graph=registeredLipSourceGraph(source);
 // Rolled commissures can double back outside the central material profile.
 // Keep the photographed landmark correspondence, but never address that
 // ambiguous return or extrapolate the retained central branch.
 need(x>=reference[graph.start][0]&&x<=reference[graph.end][0]||!graph.trimmed,'Unobservable terminal lip correspondence');
 if(x<=reference[0][0])return source[0][0];if(x>=reference[10][0])return source[10][0];
 let i=0;while(x>reference[i+1][0])i++;
 const t=(x-reference[i][0])/(reference[i+1][0]-reference[i][0]),q=source[i][0]*(1-t)+source[i+1][0]*t;
 need(!graph.trimmed||q>Math.max(source[0][0],source[graph.start][0])&&q<Math.min(source[10][0],source[graph.end][0]),'Ambiguous terminal lip correspondence');return q;
}
/** Only terminal returns may leave the central single-valued material graph.
 * No landmark is moved or sorted; an interior fold remains unobservable. */
function registeredLipSourceGraph(source){
 need(source?.length===11&&source.every(p=>p?.length===2&&p.every(Number.isFinite)),'Unobservable upper lip correspondence');
 const start=source[1][0]<=source[0][0]?1:0,end=source[10][0]<=source[9][0]?9:10,points=source.slice(start,end+1);
 need(points.every((p,i)=>!i||p[0]>points[i-1][0]),'Unobservable interior lip correspondence');
 return{points,start,end,trimmed:start!==0||end!==10};
}
export function deriveObservedLipThickness(profile,rows,{spatial=false,outerSupport,upperReference,closedContact,closedContactEvidence}={}){
 need(upperReference===undefined||spatial&&Array.isArray(upperReference.outer20)&&upperReference.outer20.length===20,'Spatial reference chart required');
 const registered=upperReference!==undefined,referenceUpper=upperReference?.outer20.slice(0,11),referenceLower=upperReference&&[upperReference.outer20[0],...upperReference.outer20.slice(11).toReversed(),upperReference.outer20[10]];
 need(!closedContact||registered&&spatial,'Physical lip profiles require both registered material branches');
 const referenceEye=closedContact?canthalFrame(rows.find(r=>r.reference)):null;
 const contact=closedContact?compileObservedClosedContact(closedContact,{referenceRgbSha256:profile.referenceRgbSha256,referenceFrame:upperReference.frame,referenceCanthalFrame:Array.from(referenceEye),sourceBindings:rows.filter(r=>r.opening===0).map(r=>({width:r.width,opening:0,sourceRgbSha256:r.rgb.sha256}))}):null;
 const chartFor=row=>contact&&row.opening===0?{frame:sourceLipFrame(row)}:measuredLipChart(row);
 // Native contact -> common canthal chart -> this source's canthal chart ->
 // retained source mouth frame. Vision closed inner edges are not consumed.
 const boundsFor=(row,c,x)=>{
  if(!contact||row.opening!==0)return measuredLipBounds(c,x);
  const registration=closedContactEvidence?.observations.find(o=>o.sourceRgbSha256===row.rgb.sha256)?.axisRegistration;
  const domain=registration?.detectorDomain;
  // Material columns are still in the detector frame. Convert their address
  // into the reviewed commissure parameter before sampling the same seam.
  const u=domain?(x-domain[0])/(domain[1]-domain[0])-.5:x;
  const common=fromFeaturePoint(contact.sample({width:row.width,u}),contact.referenceFrame),native=fromFeaturePoint(toFeaturePoint(common,referenceEye),canthalFrame(row)),local=toFeaturePoint(native,c.frame);
  need(Math.abs(local[0]-x)<1e-5,'Physical contact source abscissa differs');return[local[1],local[1]];
 };
 let supports;
 if(outerSupport!==undefined){
  need(spatial&&Array.isArray(outerSupport),'Spatial outer lip evidence required');
  const expected=rows.filter(r=>!r.reference&&!r.observedExternalLipBoundary?.fullContourReviewed).map(r=>r.rgb.sha256);
  need(outerSupport.length===expected.length&&new Set(outerSupport.map(r=>r.sourceRgbSha256)).size===expected.length&&outerSupport.every(r=>expected.includes(r.sourceRgbSha256)),'Outer lip support is not bound to the pose photographs');
  supports=new Map(outerSupport.map(r=>[r.sourceRgbSha256,r]));
 }
 const data={kind:contact?OBSERVED_LIP_MATERIAL_PROFILE_KIND:spatial?(registered?OBSERVED_LIP_REGISTERED_SHAPE_KIND:OBSERVED_LIP_SHAPE_KIND):'observed-lip-thickness-v1',referenceRgbSha256:profile.referenceRgbSha256,sourceBindings:profile.sourceBindings,...(spatial?{x:[...OBSERVED_LIP_CONTOUR_X]}:{})};
 if(contact)data.materialCoordinates=observedLipMaterialCoordinates(upperReference,closedContact);
 for(const [key,branch,sign]of [['upperIOD',0,1],['lowerIOD',1,-1]])data[key]=[-1,0,1].map(width=>[0,.5,1].map(opening=>{
  const row=rows.find(r=>r.width===width&&r.opening===opening),c=chartFor(row),outer=row.mouth.outer20.points.map(p=>toFeaturePoint(p,c.frame));
  const measuredBranch=branch===0?outer.slice(0,11):[outer[0],...outer.slice(11).toReversed(),outer[10]];
  const useRegistered=registered&&(contact||branch===0||c.reviewed);
  const materialBranch=useRegistered?registeredLipSourceGraph(measuredBranch).points:measuredBranch;
  const sample=address=>{
   const x=useRegistered?registeredUpperSourceX(branch===0?referenceUpper:referenceLower,measuredBranch,address):address;
   const outside=spatial?sampleLipCurve(materialBranch,x):featureBounds(outer,x)[branch];
   const correction=observedOuterSupportOffset(row,branch,x,supports?.get(row.rgb.sha256));
   const value=sign*(boundsFor(row,c,x)[branch]-outside-correction)*Math.hypot(c.frame[2],c.frame[3])/Math.hypot(...canthalFrame(row).slice(2));
   need(Number.isFinite(value)&&value>0&&value<=.4,'Unobservable measured vermilion thickness');return value;
  };
  return spatial?OBSERVED_LIP_CONTOUR_X.map(sample):sample(0);
 }));
 if(spatial)data.upperInnerOffsetIOD=[-1,0,1].map(width=>[0,.5,1].map(opening=>{
  const row=rows.find(r=>r.width===width&&r.opening===opening),c=chartFor(row),scale=Math.hypot(c.frame[2],c.frame[3])/Math.hypot(...canthalFrame(row).slice(2));
  const sourceUpper=row.mouth.outer20.points.slice(0,11).map(p=>toFeaturePoint(p,c.frame));
  const sourceX=x=>registered?registeredUpperSourceX(referenceUpper,sourceUpper,x):x,centre=boundsFor(row,c,sourceX(0))[0];
  return OBSERVED_LIP_CONTOUR_X.map(x=>(boundsFor(row,c,sourceX(x))[0]-centre)*scale);
 }));
 return data;
}
