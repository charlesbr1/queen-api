import {readJson,fileRecord,canonical} from '../photo-pipeline/lib/files.mjs';
import fs from 'node:fs/promises';
import {toFeaturePoint} from '../nodal2d/authoring-features.mjs';

const need=(v,m)=>{if(!v)throw new Error(m);};
const same=(a,b)=>canonical(a)===canonical(b);
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function validateTopology(points){
 need(points[0][0]<points[10][0],'Ordered left/right material junctions required');
 const area=points.reduce((sum,p,i)=>{const q=points[(i+1)%20];return sum+p[0]*q[1]-q[0]*p[1];},0);
 need(area>0,'Clockwise native material outline required');
 const on=(a,b,p)=>Math.abs(cross(a,b,p))<1e-8&&p.every((v,i)=>v>=Math.min(a[i],b[i])-1e-8&&v<=Math.max(a[i],b[i])+1e-8);
 for(let i=0;i<20;i++){
  const a=points[i],b=points[(i+1)%20];need(Math.hypot(a[0]-b[0],a[1]-b[1])>1e-7,'Distinct outer material landmarks required');
  for(let j=i+2;j<20;j++){
   if(i===0&&j===19)continue;const c=points[j],d=points[(j+1)%20];
   need(!(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)&&![on(a,b,c),on(a,b,d),on(c,d,a),on(c,d,b)].some(Boolean),'External material outline intersects itself');
  }
 }
}
async function pngSize(record){
 const bytes=await fs.readFile(record.path);
 need(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.subarray(12,16).toString()==='IHDR','Native external lip PNG required');
 return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
}

/** A reviewed native contour refines the material boundary only. The raw
 * detector row, inner aperture, frame, landmarks and photographs stay intact.
 * The same derived points feed texture preparation and runtime registration. */
export function applyReviewedExternalLip(row,boundary){
 need(boundary?.kind==='reviewed-native-external-lip-points-v1'&&boundary.sourceRgbSha256===row.rgb.sha256,'External lip/photo mismatch');
 const points=boundary.points768;
 need(points?.length===20&&points.every(p=>p?.length===2&&p.every(v=>Number.isFinite(v)&&v>=-.5&&v<768)),'Twenty finite external lip material landmarks required');
 validateTopology(points);
 need(row.mouth?.outer20?.points?.length===20&&!row.observedExternalLipBoundary,'Raw external lip landmarks required');
 const result=structuredClone(row);
 result.observedExternalLipBoundary=structuredClone(boundary);
 result.mouth.outer20={...result.mouth.outer20,points:structuredClone(points),local:points.map(p=>toFeaturePoint(p,row.mouth.frame))};
 result.mouth.outerWidthPx=Math.hypot(points[10][0]-points[0][0],points[10][1]-points[0][1]);
 return result;
}

export async function loadReviewedExternalLipCatalog(file,rows,{referenceRgbSha256}={}){
 const catalog=await readJson(file),c=catalog.value,records=[catalog.record];
 need(c.kind==='reviewed-native-external-lip-catalog-v1'&&Array.isArray(c.observations)&&c.observations.length>0,'Reviewed external lip catalogue required');
 const bySha=new Map(rows.map(r=>[r.rgb.sha256,r])),boundaries=[],seen=new Set();
 for(const entry of c.observations){
  const row=bySha.get(entry.sourceRgbSha256);
  need(row&&!seen.has(entry.sourceRgbSha256),'Unique acquired external lip source required');seen.add(entry.sourceRgbSha256);
  const reference=row.view===0&&row.reference;
  need(reference ? entry.referenceMaterialOnly===true&&referenceRgbSha256===row.rgb.sha256 : !Object.hasOwn(entry,'referenceMaterialOnly'),
   'Approved base cannot be replaced; reference material geometry must bind the same approved image');
  const trace=await readJson(entry.contour.path,{expected:entry.contour}),review=await readJson(entry.review.path,{expected:entry.review}),normalization=await readJson(entry.normalization.path,{expected:entry.normalization});
  records.push(trace.record,review.record,normalization.record);const t=trace.value,r=review.value,n=normalization.value;
  need(t.kind==='observed-native-external-lip-landmarks-v1'&&t.sourceRgbSha256===row.rgb.sha256&&t.coordinateConvention==='pixel-centres'&&typeof t.fullContourReviewed==='boolean'&&t.points?.length===20&&t.size?.length===2&&t.size.every(v=>Number.isInteger(v)&&v>=2)&&t.points.every(p=>p?.length===2&&p.every((v,i)=>Number.isFinite(v)&&v>=0&&v<t.size[i])),'Bound native external material landmarks required');
  need(r.kind==='observed-native-external-lip-review-v1'&&same(r.contour,entry.contour)&&same(r.native,t.native)&&r.boundaryVisuallyReviewed===true&&r.innerBoundaryUnchanged===true&&r.materialColumnCorrespondencePreserved===true,'External lip landmarks require visual and correspondence review');
  if(reference){
   need(t.fullContourReviewed&&r.userApproval?.sha256&&r.tracePanels?.sha256,
    'Explicit approval of the complete neutral material outline required');
   const [approval,panels]=await Promise.all([r.userApproval,r.tracePanels].map(proof=>readJson(proof.path,{expected:proof})));
   need(same(panels.value.native,t.native)&&same(panels.value.external20,t.points),
    'Neutral material outline must match the reviewed native points');
   need(Object.values(approval.value.sources??{}).some(source=>same(source.evidence,r.tracePanels)&&same(source.native,t.native)),
    'Neutral material outline must match an approved source');
   records.push(approval.record,panels.record);
  }
  need(n.schema==='queen.assisted-photo-normalization.v1'&&n.operation==='square-lanczos-to-768-v1'&&same(n.source,t.native)&&n.output.sha256===row.rgb.sha256&&n.originalPreserved===true&&n.creativeRetouch===false,'External lip normalization differs');
  for(const record of [t.native,r.overlay,n.output])records.push(await fileRecord(record.path,{expected:record}));
  need(same(await pngSize(t.native),t.size)&&t.size[0]===t.size[1]&&same(await pngSize(n.output),[768,768]),'Native external lip PNG dimensions differ from normalization');
  const points768=t.points.map(p=>p.map((v,i)=>(v+.5)*768/t.size[i]-.5));
  const boundary={kind:'reviewed-native-external-lip-points-v1',sourceRgbSha256:row.rgb.sha256,points768,fullContourReviewed:t.fullContourReviewed,contour:trace.record,review:review.record,normalization:normalization.record,native:t.native};
  applyReviewedExternalLip(row,boundary);boundaries.push(boundary);
 }
 const map=new Map(boundaries.map(b=>[b.sourceRgbSha256,b]));
 return {rows:rows.map(r=>map.has(r.rgb.sha256)?applyReviewedExternalLip(r,map.get(r.rgb.sha256)):r),boundaries,records,evidence:{kind:'reviewed-native-external-lips-v1',catalog:catalog.record,sourceRgbSha256s:[...seen],rawMeasurementsUnchanged:true,innerBoundariesUnchanged:true,sourceColourChanged:false,sharedAtlasAndRuntime:true}};
}
