import fs from 'node:fs/promises';
import {fileRecord,readJson,canonical} from '../photo-pipeline/lib/files.mjs';

const need=(v,m)=>{if(!v)throw Error(m);};
const same=(a,b)=>canonical(a)===canonical(b);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),keys.sort());
const record=r=>need(exact(r,['path','sha256','bytes'])&&typeof r.path==='string'&&/^[a-f0-9]{64}$/.test(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0,'Bound lip boundary file required');
const interp=(p,x)=>{if(x<=p[0][0])return p[0][1];if(x>=p.at(-1)[0])return p.at(-1)[1];let i=0;while(x>p[i+1][0])i++;const t=(x-p[i][0])/(p[i+1][0]-p[i][0]);return p[i][1]*(1-t)+p[i+1][1]*t;};

/** Dense photographed boundary. Outside its own domain both branches meet at
 * the same observed commissure; no opening is extrapolated to the outer frame. */
export function reviewedBoundaryBounds(branches,x){
 need(Number.isFinite(x),'Finite lip boundary address required');
 return branches.map(p=>interp(p,x));
}
export function reviewedCavityBranches(row){
 const b=row.observedCavityBoundary;if(b===undefined)return null;
 need(exact(b,['kind','sourceRgbSha256','contour','review','normalization','nativeSize','upper768','lower768'])&&b.kind==='reviewed-native-cavity-chart-v1'&&b.sourceRgbSha256===row.rgb.sha256&&row.opening>0&&!row.reference,'Reviewed boundary/photo mismatch');
 [b.contour,b.review,b.normalization].forEach(record);
 need(Array.isArray(b.nativeSize)&&b.nativeSize.length===2&&b.nativeSize.every(v=>Number.isInteger(v)&&v>=2&&v<=16384),'Invalid native cavity dimensions');
 const branches=[b.upper768,b.lower768];
 for(const p of branches)need(Array.isArray(p)&&p.length>=3&&p.length<=512&&p.every((q,i)=>Array.isArray(q)&&q.length===2&&q.every(v=>Number.isFinite(v)&&v>=-.5&&v<768)&&(!i||q[0]>p[i-1][0])),'Ordered reviewed cavity boundary required');
 need(same(branches[0][0],branches[1][0])&&same(branches[0].at(-1),branches[1].at(-1)),'Reviewed cavity commissures differ');
 const xs=[...new Set(branches.flatMap(p=>p.map(q=>q[0])))].sort((a,b)=>a-b);
 need(xs.slice(1,-1).every(x=>interp(branches[1],x)>interp(branches[0],x)),'Reviewed cavity boundary crosses');
 return branches;
}

/** All open frontal observations must use their own reviewed native contour.
 * Raw measurements and the three closed seams are copied without alteration. */
export async function loadReviewedLipBoundaryCatalog(file,rawRows){
 const records=[],seen=new Map();
 async function checked(r,json=false){record(r);const old=seen.get(r.path);need(!old||same(old,r),'Conflicting lip boundary file binding');
  if(json){const d=await readJson(r.path,{expected:r});if(!old){records.push(d.record);seen.set(r.path,d.record);}return d.value;}
  const d=await fileRecord(r.path,{expected:r,limit:64*1024*1024});if(!old){records.push(d);seen.set(r.path,d);}return d;
 }
 const catalog=await readJson(file);records.push(catalog.record);seen.set(catalog.record.path,catalog.record);
 const c=catalog.value;
 need(exact(c,['kind','observations'])&&c.kind==='reviewed-native-lip-boundary-catalog-v1'&&Array.isArray(c.observations),'Reviewed native lip boundary catalogue required');
 need(Array.isArray(rawRows)&&rawRows.length===9&&rawRows.every(r=>r.observedCavityBoundary===undefined)&&[-1,0,1].every(w=>[0,.5,1].every(o=>rawRows.filter(r=>r.width===w&&r.opening===o).length===1)),'Complete raw frontal lip grid required');
 const open=rawRows.filter(r=>r.opening>0),bySha=new Map(open.map(r=>[r.rgb.sha256,r]));
 need(c.observations.length===6&&bySha.size===6&&new Set(c.observations.map(r=>r.sourceRgbSha256)).size===6,'Six unique reviewed open lip boundaries required');
 const derived=new Map();
 for(const entry of c.observations){
  need(exact(entry,['sourceRgbSha256','contour','review','normalization'])&&bySha.has(entry.sourceRgbSha256),'Foreign reviewed lip observation');
  const contour=await checked(entry.contour,true),review=await checked(entry.review,true),normalization=await checked(entry.normalization,true);
  need(exact(contour,['kind','native','sourceRgbSha256','size','coordinateConvention','interpolation','upper','lower','uncertaintyPx','annotationMethod'])&&contour.kind==='observed-native-cavity-contour-v1'&&contour.sourceRgbSha256===entry.sourceRgbSha256&&contour.coordinateConvention==='pixel-centres'&&contour.interpolation==='piecewise-linear'&&contour.annotationMethod==='visual-native-boundary-trace'&&typeof contour.uncertaintyPx==='number'&&Number.isFinite(contour.uncertaintyPx)&&contour.uncertaintyPx>0&&contour.uncertaintyPx<=4,'Invalid native lip contour');
  need(Array.isArray(contour.size)&&contour.size.length===2&&contour.size.every(v=>Number.isInteger(v)&&v>=2&&v<=16384),'Invalid native lip dimensions');
  for(const branch of [contour.upper,contour.lower])need(Array.isArray(branch)&&branch.length>=3&&branch.length<=512&&branch.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every((v,j)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<contour.size[j])&&(!i||p[0]>branch[i-1][0])),'Finite ordered native lip coordinates required');
  need(review.kind==='observed-native-cavity-boundary-review-v1'&&same(review.native,contour.native)&&same(review.contour,entry.contour)&&review.boundaryVisuallyReviewed===true&&review.photographedEnamelPreserved===true,'Native lip contour requires bound visual review');
  need(normalization.schema==='queen.assisted-photo-normalization.v1'&&normalization.operation==='square-lanczos-to-768-v1'&&same(normalization.source,contour.native)&&normalization.output?.sha256===entry.sourceRgbSha256&&normalization.originalPreserved===true&&normalization.creativeRetouch===false,'Native lip normalization differs');
  await checked(contour.native);await checked(review.overlay);await checked(normalization.output);await checked(normalization.helper);
  const bytes=await fs.readFile(contour.native.path);
  need(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.subarray(12,16).toString()==='IHDR'&&same([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],contour.size)&&contour.size[0]===contour.size[1],'Native lip PNG size differs');
  const nativeSize=contour.size,boundary={kind:'reviewed-native-cavity-chart-v1',sourceRgbSha256:entry.sourceRgbSha256,contour:entry.contour,review:entry.review,normalization:entry.normalization,nativeSize,
   upper768:contour.upper.map(p=>p.map((v,i)=>(v+.5)*768/nativeSize[i]-.5)),lower768:contour.lower.map(p=>p.map((v,i)=>(v+.5)*768/nativeSize[i]-.5))};
  const row={...bySha.get(entry.sourceRgbSha256),observedCavityBoundary:boundary};reviewedCavityBranches(row);derived.set(entry.sourceRgbSha256,boundary);
 }
 const rows=structuredClone(rawRows);for(const row of rows)if(row.opening>0)row.observedCavityBoundary=structuredClone(derived.get(row.rgb.sha256));
 const evidence={kind:'reviewed-native-lip-boundaries-v1',catalog:catalog.record,sourceRgbSha256s:open.map(r=>r.rgb.sha256),closedSeamsUnchanged:true,rawMeasurementsUnchanged:true,frameConvention:'vision-outer-commissures',boundaryDomain:'photographed-commissures-zero-aperture-outside',fileRecords:records};
 return {rows,evidence,records};
}
