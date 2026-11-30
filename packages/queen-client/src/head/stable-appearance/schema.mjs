import {validateObservedHairCrown} from './observed-hair-crown.mjs';
import {validateSpeechOpeningResponse} from './speech-opening-response.mjs';
// Portable authoring contract. A valid archive is not a visual acceptance.
import {observedControlForAngles} from './angular-controls.mjs';
import {validateMouthBank} from './mouth-bank-schema.mjs';
import {validateHairTurnContours,validateLeftCrownContour,validateRearHairHinge,validateShortSideHairContour} from './hair-volume.mjs';

export const LIMITS=Object.freeze({archive:96*1024*1024,manifest:256*1024,photos:16,vertices:16384,triangles:32768,size:768});
export const RENDERING_V2=Object.freeze({geometry:'reference-depth-v1',appearance:'reference-photo-v1',features:'surface-attached-reference-v1'});
export const RENDERING_V4=Object.freeze({geometry:'continuous-reference-depth-v1',appearance:'bounded-native-lateral-v1',features:'surface-attached-reference-v2'});
export function need(value,message){if(!value)throw new RangeError(message);}
function exact(v,keys){need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing stable-appearance property');}
function point(p,n,bound){need(Array.isArray(p)&&p.length===n&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=bound),'Invalid finite coordinates');}
/** One local, opaque round-mouth observation. No head or eye replacement. */
export function validateNativeMouth(m,referenceRgbSha256){
 exact(m,['kind','frame','points','imageSha256','referenceRgbSha256','evidenceSha256']);
 need(m.kind==='round-v1'&&[m.imageSha256,m.referenceRgbSha256,m.evidenceSha256].every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)),'Invalid native mouth lineage');
 need(m.referenceRgbSha256===referenceRgbSha256,'Native mouth reference mismatch');
 point(m.frame,4,768);const [cx,cy,fx,fy]=m.frame;
 need(cx>=0&&cy>=0&&cx<=768&&cy<=768&&fx>=8&&Math.hypot(fx,fy)<=256,'Invalid native mouth frame');
 need(Array.isArray(m.points)&&m.points.length===8,'Invalid native mouth contour');
 for(const p of m.points){point(p,2,.501);need(Math.abs(p[1])<=.45,'Native mouth contour outside support');}
 const upper=m.points.slice(0,5),lower=[m.points[0],m.points[7],m.points[6],m.points[5],m.points[4]];
 need(upper[0][0]===-.5&&upper[4][0]===.5&&upper[0][1]===0&&upper[4][1]===0,'Native mouth corners must define its frame');
 for(const branch of [upper,lower])need(branch.slice(1).every((p,i)=>p[0]-branch[i][0]>.001),'Unordered native mouth contour');
 const y=(branch,x)=>{for(let i=1;i<5;i++)if(x<=branch[i][0]){const a=branch[i-1],b=branch[i];return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);}return 0;};
 // Piecewise linear branches: checking their combined knots proves that they
 // never cross, rather than relying on a sparse pixel/sample grid.
 for(const [x] of m.points)need(y(lower,x)-y(upper,x)>=-1e-8,'Crossed native mouth contour');
 const aperture=y(lower,0)-y(upper,0);need(aperture>=.015&&aperture<=.15,'Native round mouth aperture outside bounds');
 for(const [x,z] of m.points){const px=cx+x*fx-z*fy,py=cy+x*fy+z*fx;need(px>=0&&px<=768&&py>=0&&py<=768,'Native mouth outside photograph');}
 return m;
}
export function validateManifest(m){
 exact(m,['schema','version','diagnostic','productionAccepted','size','vertices','triangles','nodes','controlTriangles','calibration','nativeIris','nativeIrisRadii','nativeNose','sources',...([2,3,4,5].includes(m?.version)?['rendering']:[]),...([3,4,5].includes(m?.version)?['nativeMouth']:[]),...([4,5].includes(m?.version)?['motionRig']:[]),...(m?.version===5?['mouthBank']:[]),...(Object.hasOwn(m??{},'hairAppearance')?['hairAppearance']:[]),...(Object.hasOwn(m??{},'faceAppearance')?['faceAppearance']:[]),...(Object.hasOwn(m??{},'hairVolume')?['hairVolume']:[]),...(Object.hasOwn(m??{},'forelock')?['forelock']:[])]);
 need(m.schema==='queen.face.stable-appearance'&&[1,2,3,4,5].includes(m.version)&&m.diagnostic===true&&m.productionAccepted===false,'Unsupported stable-appearance contract');
 if(m.version>=2){const expected=m.version>=4?RENDERING_V4:RENDERING_V2;exact(m.rendering,Object.keys(expected));need(Object.entries(expected).every(([k,v])=>m.rendering[k]===v),'Unsupported reference surface rendering');}
 need(JSON.stringify(m.size)==='[768,768]','Unsupported stable-appearance dimensions');
 need(Number.isInteger(m.vertices)&&m.vertices>=4&&m.vertices<=LIMITS.vertices&&Number.isInteger(m.triangles)&&m.triangles>=2&&m.triangles<=LIMITS.triangles,'Geometry resource limit');
 need(Array.isArray(m.nodes)&&m.nodes.length>=5&&m.nodes.length<=LIMITS.photos,'Appearance count limit');
 for(const p of m.nodes){point(p,2,1);need(Math.abs(p[0])+Math.abs(p[1])<=1,'Appearance outside control diamond');}
 need(JSON.stringify(m.nodes.slice(0,5))==='[[0,0],[-1,0],[0,-1],[1,0],[0,1]]'&&new Set(m.nodes.map(p=>p.join(','))).size===m.nodes.length,'Canonical native observations required');
 need(Array.isArray(m.controlTriangles)&&m.controlTriangles.length<=30,'Control topology limit');
 const control=new Float32Array(m.nodes.flat()),ct=new Uint32Array(m.controlTriangles.flat());
 need(m.controlTriangles.every(t=>Array.isArray(t)&&t.length===3&&t.every(i=>Number.isInteger(i)&&i>=0&&i<m.nodes.length)),'Invalid control indices');
 validateDisk(control,ct,m.nodes.length,'diamond');
 const c=m.calibration;exact(c,['requestedDegreesPerUnit','nativeRelativeYawPitch','controlNodes','triangles',...(Object.hasOwn(c,'speechOpeningResponse')?['speechOpeningResponse']:[]),...(Object.hasOwn(c,'canthalClosure')?['canthalClosure']:[])]);validateSpeechOpeningResponse(c.speechOpeningResponse);exact(c.requestedDegreesPerUnit,['yaw','pitch']);
 if(Object.hasOwn(c,'canthalClosure'))need(['observed-closed-corner-v1','photographic-open-corner-v2','photographic-lash-join-v3'].includes(c.canthalClosure),'Invalid canthal closure mode');
 need(Object.values(c.requestedDegreesPerUnit).every(x=>Number.isFinite(x)&&x>0&&x<=24),'Invalid angular amplitude');
 need(JSON.stringify(c.controlNodes)===JSON.stringify(m.nodes.slice(0,5))&&JSON.stringify(c.triangles)==='[[0,1,2],[0,2,3],[0,3,4],[0,4,1]]','Invalid native angle topology');
 need(Array.isArray(c.nativeRelativeYawPitch)&&c.nativeRelativeYawPitch.length===5,'Missing native angle measurements');
 for(const p of c.nativeRelativeYawPitch)point(p,2,90);
 need(c.nativeRelativeYawPitch[0].every(x=>x===0),'Angles must be relative to reference');
 for(const t of c.triangles){const a=c.nativeRelativeYawPitch[t[1]],b=c.nativeRelativeYawPitch[t[2]];need(a[0]*b[1]-a[1]*b[0]>1e-6,'Folded angular calibration');}
 for(const [yaw,pitch] of m.nodes.slice(0,5))observedControlForAngles({yaw,pitch},c);
 need(Array.isArray(m.nativeIris)&&m.nativeIris.length===5&&Array.isArray(m.nativeIrisRadii)&&m.nativeIrisRadii.length===5&&Array.isArray(m.nativeNose)&&m.nativeNose.length===5,'Missing native feature measurements');
 for(let i=0;i<5;i++){
  need(Array.isArray(m.nativeIris[i])&&m.nativeIris[i].length===2&&Array.isArray(m.nativeIrisRadii[i])&&m.nativeIrisRadii[i].length===2,'Invalid iris measurements');
  for(const p of m.nativeIris[i]){point(p,2,768);need(p.every(x=>x>=0),'Iris outside photograph');}
  need(m.nativeIrisRadii[i].every(x=>Number.isFinite(x)&&x>=1&&x<=64),'Invalid iris radius');
  need(Array.isArray(m.nativeNose[i])&&m.nativeNose[i].length>=3&&m.nativeNose[i].length<=32,'Invalid nose protection contour');
  for(const p of m.nativeNose[i]){point(p,2,768);need(p.every(x=>x>=0),'Nose outside photograph');}
 }
 need(Array.isArray(m.sources)&&m.sources.length===m.nodes.length,'Missing photograph lineage');
 for(const s of m.sources){exact(s,['kind','rgbSha256','evidenceSha256']);need(['native-photo','derived-flux-face-repair'].includes(s.kind)&&/^[a-f0-9]{64}$/.test(s.rgbSha256)&&/^[a-f0-9]{64}$/.test(s.evidenceSha256),'Invalid photograph lineage');}
 need(m.sources.slice(0,5).every(s=>s.kind==='native-photo'),'Native reference lineage required');
 if(m.version===3||m.version>=4&&m.nativeMouth!==null)validateNativeMouth(m.nativeMouth,m.sources[0].rgbSha256);
 if(m.version>=4){
  const r=m.motionRig;exact(r,['kind','imageSha256','evidenceSha256','landmarks',...(Object.hasOwn(r??{},'depthFitVertexCount')?['depthFitVertexCount']:[]),...(Object.hasOwn(r??{},'lateralDepth')?['lateralDepth']:[]),...(Object.hasOwn(r??{},'surfaceDepth')?['surfaceDepth']:[])]);
  if(Object.hasOwn(r,'surfaceDepth')){
   const d=r.surfaceDepth;exact(d,['kind','entries','gain','evidenceSha256']);need(!Object.hasOwn(r,'lateralDepth'),'Conflicting depth profiles');need(d.kind==='shared-reference-depth-v1','Unsupported shared depth');need(typeof d.evidenceSha256==='string'&&/^[a-f0-9]{64}$/.test(d.evidenceSha256),'Invalid shared depth lineage');need(Number.isFinite(d.gain)&&d.gain>=.8&&d.gain<=1.8,'Invalid shared depth gain');
   need(Array.isArray(d.entries)&&d.entries.length>0&&d.entries.length<=m.vertices,'Invalid shared depth resources');
   for(let i=0;i<d.entries.length;i++){const e=d.entries[i];point(e,2,m.vertices);need(Number.isInteger(e[0])&&e[0]>=0&&e[0]<m.vertices&&Math.abs(e[1])<=.35&&(i===0||e[0]>d.entries[i-1][0]),'Invalid shared depth entry');}
  }
  if(Object.hasOwn(r,'lateralDepth')){
   const d=r.lateralDepth;exact(d,['kind','entries','evidenceSha256']);need(typeof d.evidenceSha256==='string'&&/^[a-f0-9]{64}$/.test(d.evidenceSha256),'Invalid lateral depth lineage');need(d.kind==='measured-lateral-depth-v1','Unsupported lateral depth correction');
   need(Array.isArray(d.entries)&&d.entries.length>0&&d.entries.length<=m.vertices,'Invalid lateral depth resources');
   for(let i=0;i<d.entries.length;i++){const e=d.entries[i];point(e,2,m.vertices);need(Number.isInteger(e[0])&&e[0]>=0&&e[0]<m.vertices&&Math.abs(e[1])<=.35&&(i===0||e[0]>d.entries[i-1][0]),'Invalid lateral depth entry');}
  }
  if(Object.hasOwn(r,'depthFitVertexCount'))need(Number.isInteger(r.depthFitVertexCount)&&r.depthFitVertexCount>=4&&r.depthFitVertexCount<=m.vertices,'Invalid depth fitting vertex support');
  need(r.kind==='measured-face-motion-v1'&&r.imageSha256===m.sources[0].rgbSha256&&/^[a-f0-9]{64}$/.test(r.evidenceSha256),'Invalid motion rig lineage');
  need(Array.isArray(r.landmarks)&&r.landmarks.length===478,'Missing measured face motion landmarks');
  for(const p of r.landmarks){point(p,3,1);need(p[0]>=0&&p[1]>=0,'Motion landmark outside photograph');}
 }
 const mouthBankTiles=m.version===5?validateMouthBank(m.mouthBank,m.sources,c.speechOpeningResponse).tiles:0;
 const hairPhotos=Object.hasOwn(m,'hairAppearance')?validateHairAppearance(m.hairAppearance,m):0;
 const facePhotos=Object.hasOwn(m,'faceAppearance')?validateFaceAppearance(m.faceAppearance,m):0;
 const volumePhotos=Object.hasOwn(m,'hairVolume')?validateHairVolume(m.hairVolume,m):0;
 const rimPhotos=m.hairVolume?.rimBlend?1:0;
 const fiberPhotos=m.hairVolume?.fiberRegistration?1:0;
 const forelockChunks=Object.hasOwn(m,'forelock')?validateForelock(m.forelock,m):0;
 return {photos:m.nodes.length,vertices:m.vertices,triangles:m.triangles,chunkCount:7+m.nodes.length+(m.nativeMouth?1:0)+mouthBankTiles+hairPhotos+facePhotos+volumePhotos+rimPhotos+fiberPhotos*2+forelockChunks,maskBytes:768*768*(1+m.nodes.length),mouthBankTiles,hairPhotos,facePhotos,volumePhotos,rimPhotos,fiberPhotos,forelockChunks};
}

/** Two contour-registered hair materials in the frontal surface chart. Their
 * alpha is a local blend mask; the original photograph owns the silhouette. */
export function validateHairAppearance(h,m){
 need(m.version===5&&!!m.motionRig?.surfaceDepth,'Hair appearance requires a shared-depth v5 head');
 exact(h,['kind','referenceRgbSha256','evidenceSha256','gain','views']);
 need(h.kind==='registered-hair-v1'&&h.referenceRgbSha256===m.sources[0].rgbSha256&&typeof h.evidenceSha256==='string'&&/^[a-f0-9]{64}$/.test(h.evidenceSha256),'Invalid hair appearance lineage');
 need(Number.isFinite(h.gain)&&h.gain>0&&h.gain<=1,'Invalid hair appearance gain');
 need(Array.isArray(h.views)&&h.views.length===2,'Two lateral hair materials required');
 for(const [i,v]of h.views.entries()){
  exact(v,['index','imageSha256']);need(v.index===[1,3][i]&&typeof v.imageSha256==='string'&&/^[a-f0-9]{64}$/.test(v.imageSha256),'Invalid lateral hair material');
 }
 return 2;
}

/** Visibility-masked lateral skin materials; alpha only controls blending. */
export function validateFaceAppearance(h,m){
 need(m.version===5&&!!m.motionRig?.surfaceDepth,'Face appearance requires a shared-depth v5 head');
 exact(h,['kind','referenceRgbSha256','evidenceSha256','gain','views']);
 need(h.kind==='registered-face-v1'&&h.referenceRgbSha256===m.sources[0].rgbSha256&&typeof h.evidenceSha256==='string'&&/^[a-f0-9]{64}$/.test(h.evidenceSha256),'Invalid face appearance lineage');
 need(Number.isFinite(h.gain)&&h.gain>0&&h.gain<=1,'Invalid face appearance gain');
 need(Array.isArray(h.views)&&h.views.length===2,'Two lateral face materials required');
 for(const [i,v]of h.views.entries()){
  exact(v,['index','imageSha256']);need(v.index===[1,3][i]&&typeof v.imageSha256==='string'&&/^[a-f0-9]{64}$/.test(v.imageSha256),'Invalid lateral face material');
 }
 return 2;
}

/** A separate, rounded rear hair layer; the original head remains in front. */
export function validateHairVolume(h,m){
 need(m.version===5&&!!m.motionRig?.surfaceDepth,'Hair volume requires a shared-depth v5 head');
 const optional=['terminalCaps','upperCapClosure','rimBlend','fiberRegistration','leftLateralScale','rightLateralScale','shortSideContour','leftCrownContour','turnContours','angularMatte','rearHinge','observedCrown'];
 exact(h,['kind','referenceRgbSha256','evidenceSha256','fadeYawDegrees','depthOffsets','views',...optional.filter(key=>Object.hasOwn(h??{},key))]);
 if(Object.hasOwn(h,'observedCrown'))need(validateObservedHairCrown(h.observedCrown,m.sources)&&!h.leftCrownContour&&!h.turnContours,'Invalid observed bilateral hair crown');
 if(Object.hasOwn(h,'rearHinge'))need(!h.angularMatte&&h.fiberRegistration&&validateRearHairHinge(h.rearHinge),'Invalid rear hair hinge');
 if(Object.hasOwn(h,'leftLateralScale'))need(Number.isFinite(h.leftLateralScale)&&h.leftLateralScale>=0&&h.leftLateralScale<=1,'Invalid left rear hair scale');
 if(Object.hasOwn(h,'rightLateralScale'))need(Number.isFinite(h.rightLateralScale)&&h.rightLateralScale>=0&&h.rightLateralScale<=1,'Invalid right rear hair scale');
 if(Object.hasOwn(h,'shortSideContour'))need(validateShortSideHairContour(h.shortSideContour),'Invalid short-side hair contour');
 if(Object.hasOwn(h,'leftCrownContour'))need(validateLeftCrownContour(h.leftCrownContour),'Invalid left crown contour');
 if(Object.hasOwn(h,'turnContours'))need(validateHairTurnContours(h.turnContours),'Invalid hair turn contours');
 if(Object.hasOwn(h,'angularMatte')){
  const matte=h.angularMatte;
  exact(matte,['kind','imageSha256','yawSign','curve']);
  need(!h.turnContours&&matte.kind==='angular-hair-coverage-v1'&&/^[a-f0-9]{64}$/.test(matte.imageSha256)&&
   (matte.yawSign===1||matte.yawSign===-1)&&Array.isArray(matte.curve)&&matte.curve.length===2&&
   matte.curve.every(x=>Number.isFinite(x)&&x>=.2&&x<=1),'Invalid angular hair matte');
 }
 need(h.kind==='layered-hair-volume-v1'&&h.referenceRgbSha256===m.sources[0].rgbSha256&&typeof h.evidenceSha256==='string'&&/^[a-f0-9]{64}$/.test(h.evidenceSha256),'Invalid hair volume lineage');
 need(Number.isFinite(h.fadeYawDegrees)&&h.fadeYawDegrees>=.25&&h.fadeYawDegrees<=8,'Invalid hair volume fade');
 need(Array.isArray(h.depthOffsets)&&h.depthOffsets.length===m.vertices&&h.depthOffsets.every(d=>Number.isFinite(d)&&d>=0&&d<=.35)&&h.depthOffsets.some(d=>d>0),'Invalid hair volume depth field');
 need(Array.isArray(h.views)&&h.views.length===2,'Two hair volume materials required');
 for(const [i,v]of h.views.entries()){
  exact(v,['index','imageSha256']);need(v.index===[1,3][i]&&typeof v.imageSha256==='string'&&/^[a-f0-9]{64}$/.test(v.imageSha256),'Invalid hair volume material');
 }
 if(Object.hasOwn(h,'upperCapClosure'))need(h.upperCapClosure===true&&h.terminalCaps?.length===1,'Invalid upper cap closure');
 if(Object.hasOwn(h,'terminalCaps')){
  const caps=h.terminalCaps;need(Array.isArray(caps)&&caps.length>0&&caps.length<=2,'Invalid terminal hair caps');
  const sides=new Set();
  for(const box of caps){
   need(Array.isArray(box)&&box.length===5&&box.every(Number.isInteger),'Invalid observed hair cap');
   const [x,y,w,z,side]=box;need(x>=0&&y>=0&&w>0&&z>0&&x+w<=768&&y+z<=768&&Math.abs(side)===1&&!sides.has(side),'Invalid hair cap extent');sides.add(side);
  }
 }
 if(Object.hasOwn(h,'rimBlend')){
  const r=h.rimBlend;exact(r,['kind','imageSha256','gain','fullYawDegrees']);
  need(r.kind==='outer-hair-rim-v1'&&typeof r.imageSha256==='string'&&/^[a-f0-9]{64}$/.test(r.imageSha256),'Invalid hair rim lineage');
  need(Number.isFinite(r.gain)&&r.gain>0&&r.gain<=1&&Number.isFinite(r.fullYawDegrees)&&r.fullYawDegrees>=h.fadeYawDegrees&&r.fullYawDegrees<=24,'Invalid hair rim transition');
 }
 if(Object.hasOwn(h,'fiberRegistration')){
  const f=h.fiberRegistration;exact(f,['kind','imageSha256','fieldSha256','gain']);
  need(f.kind==='projected-fiber-registration-v1'&&[f.imageSha256,f.fieldSha256].every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)),'Invalid hair fiber lineage');
  need(Number.isFinite(f.gain)&&f.gain>0&&f.gain<=1,'Invalid hair fiber gain');
 }
 return 2;
}

/** Two factored materials and one bounded binary depth field. */
export function validateForelock(f,m){
 need(m.version===5&&!!m.motionRig?.surfaceDepth,'Forelock requires a shared-depth v5 head');
 exact(f,['kind','referenceRgbSha256','evidenceSha256','depthSha256','underlaySha256','foregroundSha256']);
 need(f.kind==='observed-forelock-v1'&&f.referenceRgbSha256===m.sources[0].rgbSha256&&[f.evidenceSha256,f.depthSha256,f.underlaySha256,f.foregroundSha256].every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)),'Invalid forelock lineage');
 return 3;
}
export function validateForelockDepth(depth,n){
 need(depth instanceof Float32Array&&depth.length===n&&depth.every(z=>Number.isFinite(z)&&z>=-.05&&z<=0)&&depth.some(z=>z<0),'Invalid forelock depth');
}

/** One consistently oriented disk, no holes/unused vertices/overlapping cells.
 * Positive determinants and a simple fixed boundary certify a disk embedding. */
export function validateDisk(points,indices,n,domain='square'){
 need(points.length===n*2&&indices.length%3===0,'Invalid mesh dimensions');
 const edges=new Map(),used=new Set(),unique=new Set();let area=0;
 const onBoundary=(a,b)=>domain==='square'?((a[0]===b[0]&&(a[0]===0||a[0]===1))||(a[1]===b[1]&&(a[1]===0||a[1]===1))):[[-1,-1],[-1,1],[1,-1],[1,1]].some(([x,y])=>Math.abs(x*a[0]+y*a[1]-1)<1e-7&&Math.abs(x*b[0]+y*b[1]-1)<1e-7);
 for(let i=0;i<indices.length;i+=3){
  const ids=Array.from(indices.subarray(i,i+3));need(ids.every(id=>Number.isInteger(id)&&id>=0&&id<n)&&new Set(ids).size===3,'Invalid geometry index');
  const key=ids.slice().sort((a,b)=>a-b).join(',');need(!unique.has(key),'Duplicate geometry triangle');unique.add(key);
  const [a,b,c]=ids.map(id=>[points[id*2],points[id*2+1]]),det=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);need(det>0,'Folded neutral mesh');area+=det;
  for(let k=0;k<3;k++){const a=ids[k],b=ids[(k+1)%3],key=Math.min(a,b)+':'+Math.max(a,b),list=edges.get(key)??[];list.push([a,b]);edges.set(key,list);used.add(a);}
 }
 const boundary=[];
 for(const list of edges.values()){
  need(list.length<=2,'Nonmanifold geometry');
  if(list.length===2)need(list[0][0]===list[1][1]&&list[0][1]===list[1][0],'Inconsistent geometry orientation');
  else{const [a,b]=list[0];need(onBoundary([points[a*2],points[a*2+1]],[points[b*2],points[b*2+1]]),'Hole or incorrect canvas boundary');boundary.push(a,b);}
 }
 need(used.size===n&&n-edges.size+indices.length/3===1&&Math.abs(area-(domain==='square'?2:4))<1e-5,'Mesh does not cover its domain once');
 return [...new Set(boundary)];
}

/** Exact-real quadratic area minimum on each complete interpolation simplex.
 * Uses Float32 inputs in Float64 arithmetic; not a GPU rounding certificate. */
export function certifyFields(fields,indices,n,cells){
 let minimum=Infinity;
 const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
 for(const cell of cells)for(let k=0;k<indices.length;k+=3){
  const uv=cell.map(layer=>{const p=[0,1,2].map(j=>{const off=(layer*n+indices[k+j])*2;return [fields[off]*768,fields[off+1]*768];});return [[p[1][0]-p[0][0],p[1][1]-p[0][1]],[p[2][0]-p[0][0],p[2][1]-p[0][1]]];});
  const q=uv.map((a,i)=>uv.map((b,j)=>(cross(a[0],b[1])+cross(b[0],a[1]))/2));
  let value=Math.min(q[0][0],q[1][1],q[2][2]);
  for(const [i,j] of [[0,1],[1,2],[2,0]]){const a=q[i][i]+q[j][j]-2*q[i][j],b=2*(q[i][j]-q[i][i]),t=-b/(2*a);if(a>0&&t>0&&t<1)value=Math.min(value,q[i][i]+b*t+a*t*t);}
  const a=q[1][1]+q[0][0]-2*q[0][1],b=q[2][2]+q[0][0]-2*q[0][2],c=q[1][2]+q[0][0]-q[0][1]-q[0][2],d=q[0][1]-q[0][0],e=q[0][2]-q[0][0],det=a*b-c*c;
  if(Math.abs(det)>1e-12){const s=(c*e-b*d)/det,t=(c*d-a*e)/det;if(s>0&&t>0&&s+t<1)value=Math.min(value,q[0][0]+2*d*s+2*e*t+a*s*s+2*c*s*t+b*t*t);}
  need(value>.01,'Appearance geometry folds or degenerates between observations');minimum=Math.min(minimum,value);
 }
 return {minimumArea:minimum,flips:0,shaderRoundingCertified:false};
}

export function validateGeometry(m,{reference,source,target,indices}){
 const n=m.vertices,k=m.nodes.length;
 need(reference instanceof Float32Array&&reference.length===n*2&&source instanceof Float32Array&&source.length===k*n*2&&target instanceof Float32Array&&target.length===k*n*2&&indices instanceof Uint32Array&&indices.length===m.triangles*3,'Geometry payload length mismatch');
 for(const f of [reference,source,target])need(f.every(x=>Number.isFinite(x)&&x>=0&&x<=1),'Nonfinite or out-of-canvas geometry');
 const boundary=validateDisk(reference,indices,n);
 need(reference.every((x,i)=>x===source[i]&&x===target[i]),'Neutral appearance must preserve reference geometry');
 for(const f of [source,target])for(let layer=0;layer<k;layer++)for(const id of boundary)for(let d=0;d<2;d++)need(f[(layer*n+id)*2+d]===reference[id*2+d],'Moving canvas boundary');
 return {source:certifyFields(source,indices,n,m.controlTriangles),target:certifyFields(target,indices,n,m.controlTriangles)};
}
