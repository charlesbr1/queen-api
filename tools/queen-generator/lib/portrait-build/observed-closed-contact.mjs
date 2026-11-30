import fs from 'node:fs/promises';
import {fileRecord,readJson,canonical,sha} from '../photo-pipeline/lib/files.mjs';
import {featureFrame,toFeaturePoint,fromFeaturePoint} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {OBSERVED_CLOSED_CONTACT,CLOSED_CONTACT_WIDTH_INTERPOLATION,validateObservedClosedContact} from '../../../../packages/queen-client/src/head/stable-appearance/observed-closed-contact.mjs';

const need=(v,m)=>{if(!v)throw Error(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const same=(a,b)=>canonical(a)===canonical(b);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),keys.slice().sort());
const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const record=r=>need(exact(r,['path','sha256','bytes'])&&typeof r.path==='string'&&hash(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0,'Bound closed-contact file required');
function nativeSize(bytes){
 need(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.subarray(12,16).toString()==='IHDR','Closed contact requires a native PNG');
 return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
}
function mouthFrame(row){
 const p=row.vision?.regions?.outerLips;
 need(Array.isArray(p)&&p.length>=14&&[p[7],p[13]].every(q=>Array.isArray(q)&&q.length===2&&q.every(finite)),'Closed-contact source mouth frame required');
 return featureFrame([p[13],p[7]].toSorted((a,b)=>a[0]-b[0]),0,1);
}

/** Native annotations are replayed into the same canthal head chart as the
 * oral photographs. No caller-supplied normalized/head coordinates are used.
 * A bound visual review establishes a visible contact-shadow proxy, with its
 * uncertainty; it is not an archive-level visual or phonetic acceptance. */
export async function loadObservedClosedContactCatalog(file,rows,{referenceFrame}={}){
 need(Array.isArray(rows)&&rows.length===9&&[-1,0,1].every(w=>[0,.5,1].every(o=>rows.filter(r=>r.width===w&&r.opening===o).length===1)),'Complete closed-contact source grid required');
 const closed=[-1,0,1].map(w=>rows.find(r=>r.width===w&&r.opening===0)),neutral=closed[1];
 need(neutral.reference===true&&closed.every(r=>hash(r.rgb?.sha256))&&new Set(closed.map(r=>r.rgb.sha256)).size===3,'Approved neutral and distinct closed photographs required');
 need(Array.isArray(referenceFrame)&&referenceFrame.length===4&&referenceFrame.every(v=>finite(v)&&Math.fround(v)===v),'Exact closed-contact reference frame required');
 const referenceCanthalFrame=Array.from(commonCanthalFrame(neutral.landmarks));
 const records=[],seen=new Map();
 async function checked(r,json=false){
  record(r);const previous=seen.get(r.path);need(!previous||same(previous,r),'Conflicting closed-contact file binding');
  const result=json?await readJson(r.path,{expected:r}):await fileRecord(r.path,{expected:r,limit:64*1024*1024}),actual=json?result.record:result;
  if(!previous){records.push(actual);seen.set(actual.path,actual);}return json?result.value:actual;
 }
 async function checkedPngSize(r){
  await checked(r);const bytes=await fs.readFile(r.path);
  need(bytes.length===r.bytes&&sha(bytes)===r.sha256,'Closed-contact PNG changed while being read');
  return nativeSize(bytes);
 }
 const input=await readJson(file),catalog=input.value;records.push(input.record);seen.set(input.record.path,input.record);
 need(exact(catalog,['kind','baseRgbSha256','coordinateFrameKind','observations'])&&catalog.kind==='observed-native-closed-contact-catalog-v1'&&catalog.baseRgbSha256===neutral.rgb.sha256&&catalog.coordinateFrameKind==='canthi-registered-mouth-chart-v1'&&Array.isArray(catalog.observations)&&catalog.observations.length===3,'Invalid native closed-contact catalogue');
 const observations=[],replay=[];
 for(const [i,entry] of catalog.observations.entries()){
  const row=closed[i];
  need(exact(entry,['width','sourceRgbSha256','trace','review','normalization'])&&entry.width===i-1&&entry.sourceRgbSha256===row.rgb.sha256,'Closed-contact catalogue/source differs');
  const trace=await checked(entry.trace,true),review=await checked(entry.review,true),normalization=await checked(entry.normalization,true);
  need(exact(trace,['kind','native','sourceRgbSha256','size','coordinateConvention','interpolation','pointDefinition','points','uncertaintyNativePx'])&&trace.kind==='observed-native-closed-contact-trace-v1'&&trace.sourceRgbSha256===entry.sourceRgbSha256&&trace.coordinateConvention==='pixel-centres'&&trace.interpolation==='piecewise-linear'&&trace.pointDefinition==='visible-contact-shadow-centre','Invalid native closed-contact trace');
  need(Array.isArray(trace.size)&&trace.size.length===2&&trace.size.every(n=>Number.isInteger(n)&&n>=2&&n<=8192)&&trace.size[0]===trace.size[1],'Invalid native closed-contact size');
  need(finite(trace.uncertaintyNativePx)&&trace.uncertaintyNativePx>0&&trace.uncertaintyNativePx<=trace.size[0],'Explicit native contact uncertainty required');
  need(Array.isArray(trace.points)&&trace.points.length>=5&&trace.points.length<=1024&&Array.from(trace.points).every((p,j)=>Array.isArray(p)&&p.length===2&&Array.from(p).every((v,k)=>finite(v)&&v>=0&&v<trace.size[k])&&(!j||p[0]>trace.points[j-1][0])),'Finite ordered native contact points required');
  need(review.kind==='observed-native-closed-contact-review-v1'&&same(review.trace,entry.trace)&&same(review.native,trace.native)&&review.contactVisuallyReviewed===true&&review.noVisibleCavity===true&&review.pointDefinition===trace.pointDefinition&&review.uncertaintyNativePx===trace.uncertaintyNativePx&&typeof review.commissuresCertified==='boolean','Bound visual closed-contact review required');
  need(normalization.schema==='queen.assisted-photo-normalization.v1'&&normalization.operation==='square-lanczos-to-768-v1'&&same(normalization.source,trace.native)&&normalization.output?.sha256===entry.sourceRgbSha256&&normalization.originalPreserved===true&&normalization.creativeRetouch===false,'Closed-contact normalization differs');
  const sourceSize=await checkedPngSize(trace.native),normalizedSize=await checkedPngSize(normalization.output);
  await checked(review.overlay);await checked(normalization.helper);
  need(same(sourceSize,trace.size)&&same(normalizedSize,[768,768]),'Closed-contact image dimensions differ');
  const sourceCanthalFrame=Array.from(commonCanthalFrame(row.landmarks)),sourceMouthFrame=Array.from(mouthFrame(row));
  const points=trace.points.map(p=>{
   const q=p.map((v,k)=>(v+.5)*768/trace.size[k]-.5),u=toFeaturePoint(q,sourceMouthFrame)[0];
   const aligned=fromFeaturePoint(toFeaturePoint(q,sourceCanthalFrame),referenceCanthalFrame),head=toFeaturePoint(aligned,referenceFrame);
   return [u,...head];
  });
  const detectorDomain=[points[0][0],points.at(-1)[0]];
  let axisRegistration;
  if(detectorDomain[0]>-.5||detectorDomain[1]<.5){
   const binding=review.mobileBoundary;
   need(binding,'Closed-contact source does not cover the declared mouth axis');
   const mobile=await checked(binding.trace,true),visual=await checked(binding.review,true);
   need(mobile.kind==='observed-native-mobile-labial-boundary-v1'&&mobile.contact===true&&
    same(mobile.native,trace.native)&&mobile.sourceRgbSha256===trace.sourceRgbSha256&&
    same(mobile.size,trace.size)&&same(mobile.upper,trace.points)&&same(mobile.lower,trace.points)&&
    visual.kind==='observed-native-mobile-labial-review-v1'&&same(visual.trace,binding.trace)&&
    same(visual.native,trace.native)&&visual.commissuresVisuallyReviewed===true&&
    visual.commissureUncertaintyNativePx===mobile.commissureUncertaintyNativePx,
    'Closed-contact axis requires the same visually reviewed mobile commissures');
   const uncertainty=mobile.commissureUncertaintyNativePx;
   const detectorLength=Math.hypot(...sourceMouthFrame.slice(2))*trace.size[0]/768;
   const axialResidualsNativePx=detectorDomain.map((u,i)=>Math.abs(u-(i-.5))*detectorLength);
   need(finite(uncertainty)&&uncertainty>0&&uncertainty<=4&&axialResidualsNativePx.every(d=>d<=uncertainty),
    'Closed-contact commissures disagree with detector coverage beyond measured uncertainty');
   const [left,right]=detectorDomain;
   for(const p of points)p[0]=(p[0]-left)/(right-left)-.5;
   axisRegistration={kind:'reviewed-commissure-abscissa-v1',detectorDomain,axialResidualsNativePx,binding};
  }
  observations.push({width:entry.width,sourceRgbSha256:entry.sourceRgbSha256,nativeSha256:trace.native.sha256,evidenceSha256:entry.trace.sha256,reviewSha256:entry.review.sha256,nativeSize:trace.size.slice(),uncertaintyNativePx:trace.uncertaintyNativePx,points});
  replay.push({width:entry.width,sourceRgbSha256:entry.sourceRgbSha256,trace:entry.trace,review:entry.review,normalization:entry.normalization,sourceCanthalFrame,sourceMouthFrame,nativePointCount:trace.points.length,commissuresCertified:review.commissuresCertified,...(axisRegistration?{axisRegistration}:{})});
 }
 const descriptor={kind:OBSERVED_CLOSED_CONTACT,baseRgbSha256:neutral.rgb.sha256,coordinateFrame:{kind:catalog.coordinateFrameKind,referenceFrame:referenceFrame.slice(),referenceCanthalFrame},interpolation:CLOSED_CONTACT_WIDTH_INTERPOLATION,observations};
 const bindings={referenceRgbSha256:neutral.rgb.sha256,referenceFrame,referenceCanthalFrame,sourceBindings:closed.map(r=>({width:r.width,opening:r.opening,sourceRgbSha256:r.rgb.sha256}))};
 validateObservedClosedContact(descriptor,bindings);
 const evidence={kind:'native-closed-contact-authoring-v1',catalog:input.record,coordinateConvention:'native-pixel-centres→768-pixel-centres→source-canthi→reference-canthi→reference-mouth-frame',observations:replay,rawMeasurementsUnchanged:true,referenceTextureContourChanged:false,photoPixelsChanged:false,visualAcceptance:'trace review only; complete rendered portrait remains separately qualified',fileRecords:records};
 return {descriptor,evidence,records};
}
