/** Explicit photographic-interior contract for the compatible archive reader.
 *
 * The lower half of an existing mouth tile contains one complete observation,
 * in the existing fixed head chart. RGB, alpha, shadows and internal occlusions
 * travel together. Alpha is measured support, never inferred or filled here.
 * This module only validates metadata, selects observations and maps coordinates.
 * It does not segment, recolor, resample or modify any photographic pixel.
 */
export const PHOTOGRAPHIC_ORAL_LIMITS=Object.freeze({observations:45,contributions:6,tileSize:256});
const CHART=Object.freeze({left:-.65,right:.65,top:-.25,bottom:.4});
const SEMANTICS=Object.freeze(['upperTeeth','lowerTeeth','tongue','palate']);
const EPS=1e-7;
export const isPhotographicOralMaterial=value=>value?.kind==='photographic-oral-material-v1'||value?.kind==='photographic-oral-material-v2';
const need=(ok,message)=>{if(!ok)throw new RangeError(message);};
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const exact=(value,keys)=>need(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing photographic oral property');
const vector=(value,n)=>need(Array.isArray(value)&&value.length===n&&value.every(Number.isFinite),'Invalid finite photographic oral coordinates');
const chartPoint=point=>{vector(point,2);need(point[0]>=CHART.left&&point[0]<=CHART.right&&point[1]>=CHART.top&&point[1]<=CHART.bottom,'Photographic oral point outside chart');};

/** All coordinates are in the neutral mouth/head chart, not lip UVs.
 * A dental band is [centreX, topY, bottomY]. Its entire height translates
 * rigidly. A null band means no qualified measurement, never a predicted crown.
 * Teeth may remain photographically visible when too thin for the measurement
 * gate; visibility true then coexists with a null band. Preserve the gate failure
 * in source evidence, and retain the visible pixels without erasing/filling them.
 * Pose is [yaw, pitch, width, opening], normalized to [-1,1], opening [0,1].
 * Source evidence must additionally verify pixel support and approved-base
 * lineage; hashes here bind that evidence but cannot establish it by themselves.
 */
export function validatePhotographicOralObservation(observation){
 exact(observation,['tile','sourceRgbSha256','generationSha256','evidenceSha256','pose','supportBounds','registration','visibility']);
 need(Number.isInteger(observation.tile)&&observation.tile>=0&&observation.tile<PHOTOGRAPHIC_ORAL_LIMITS.observations,'Invalid photographic oral tile');
 for(const key of ['sourceRgbSha256','generationSha256','evidenceSha256'])need(hash(observation[key]),'Invalid photographic oral provenance');
 vector(observation.pose,4);
 need(observation.pose.slice(0,3).every(v=>v>=-1&&v<=1)&&observation.pose[3]>0&&observation.pose[3]<=1,'Invalid photographic oral pose');
 const bounds=observation.supportBounds;vector(bounds,4);chartPoint(bounds.slice(0,2));chartPoint(bounds.slice(2));
 need(bounds[2]-bounds[0]>EPS&&bounds[3]-bounds[1]>EPS,'Empty photographic oral support');
 exact(observation.visibility,SEMANTICS);
 need(SEMANTICS.every(key=>typeof observation.visibility[key]==='boolean'),'Invalid photographic oral visibility');
 exact(observation.registration,['upper','lower']);
 for(const [key,semantic] of [['upper','upperTeeth'],['lower','lowerTeeth']]){
  const band=observation.registration[key];
  need(band===null||observation.visibility[semantic],'Dental registration requires observed visibility');
  if(band===null)continue;
  vector(band,3);
  need(band[0]>=bounds[0]&&band[0]<=bounds[2]&&band[1]>=bounds[1]&&band[2]<=bounds[3]&&band[2]-band[1]>EPS,'Dental band outside observed support');
 }
 const {upper,lower}=observation.registration;
 if(upper&&lower)need(lower[1]-upper[2]>EPS,'Crossed or touching observed dental bands');
 return observation;
}

export function validatePhotographicOralMaterial(material){
 const articulated=material?.kind==='photographic-oral-material-v2';
 exact(material,['kind','baseRgbSha256','evidenceSha256','observations',...(articulated?['articulators']:[])]);
 need(isPhotographicOralMaterial(material),'Unsupported photographic oral material');
 need(hash(material.baseRgbSha256)&&hash(material.evidenceSha256),'Invalid photographic oral base lineage');
 need(Array.isArray(material.observations)&&material.observations.length>0&&material.observations.length<=PHOTOGRAPHIC_ORAL_LIMITS.observations,'Photographic oral observation limit');
 const tiles=new Set();
 for(const observation of material.observations){
  validatePhotographicOralObservation(observation);
  need(!tiles.has(observation.tile),'Duplicate photographic oral tile');tiles.add(observation.tile);
 }
 if(articulated){
  const articulators=material.articulators;exact(articulators,['kind','observations']);
  need(articulators.kind==='photographic-oral-articulators-v1','Unsupported photographic oral articulators');
  need(Array.isArray(articulators.observations)&&articulators.observations.length>0&&articulators.observations.length<=15,'Photographic articulator observation limit');
  const extras=new Set(),byTile=new Map(material.observations.map(o=>[o.tile,o]));
  for(const row of articulators.observations){
   exact(row,['tile','parentTile','control','target','gesture']);
   need(Number.isInteger(row.tile)&&row.tile>=0&&row.tile<45&&row.tile%3===0&&!extras.has(row.tile),'Invalid or duplicate photographic articulator slot');extras.add(row.tile);
   need(Number.isInteger(row.parentTile)&&row.parentTile>=0&&row.parentTile<45&&row.parentTile%3!==0&&Math.floor(row.tile/9)===Math.floor(row.parentTile/9),'Photographic articulator parent must be an open source of the same anchor');
   need(row.control==='tongueTip'&&row.gesture==='apical-contact'&&Number.isFinite(row.target)&&row.target>0&&row.target<=1,'Invalid photographic articulator command');
   const photo=byTile.get(row.tile),parent=byTile.get(row.parentTile);
   need(photo&&parent,'Missing photographic articulator or parent observation');
   need(photo.pose.every((v,i)=>v===parent.pose[i]),'Photographic articulator source pose differs from parent');
   need(photo.sourceRgbSha256!==parent.sourceRgbSha256&&photo.visibility.tongue,'Photographic articulation requires a distinct observed tongue photograph');
  }
  need(material.observations.every(o=>(o.tile%3===0)===extras.has(o.tile)),'Unbound photographic articulator slot');
 }
 return material;
}

/** Candidate weights come from the existing pose selector, not a new pose fit.
 * Zero-weight closed tiles need no observation. Every positive contribution
 * must have acquired support. No nearest-view fallback conceals a missing pose.
 * Dominant is the conservative, deterministic prototype default; it can jump
 * at selection boundaries and is not a temporal-quality claim. Registered
 * blending is opt-in and still requires visual proof of dental correspondence.
 */
export function selectPhotographicOralContributions(material,candidates,options={}){
 validatePhotographicOralMaterial(material);
 need(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(key=>['mode','requiredVisibility'].includes(key)),'Unknown photographic oral selection option');
 const {mode='dominant',requiredVisibility=[]}=options;
 need(mode==='dominant'||mode==='registered-blend','Unsupported photographic oral selection');
 need(Array.isArray(requiredVisibility)&&requiredVisibility.every(v=>SEMANTICS.includes(v))&&new Set(requiredVisibility).size===requiredVisibility.length,'Invalid required oral visibility');
 need(Array.isArray(candidates)&&candidates.length>0&&candidates.length<=PHOTOGRAPHIC_ORAL_LIMITS.contributions,'Photographic oral contribution limit');
 const byTile=new Map(material.observations.map(observation=>[observation.tile,observation]));
 const seen=new Set(),active=[];
 for(const candidate of candidates){
  exact(candidate,['tile','weight']);
  need(Number.isInteger(candidate.tile)&&candidate.tile>=0&&candidate.tile<PHOTOGRAPHIC_ORAL_LIMITS.observations&&!seen.has(candidate.tile),'Invalid or duplicate oral contribution');seen.add(candidate.tile);
  need(Number.isFinite(candidate.weight)&&candidate.weight>=0&&candidate.weight<=1,'Invalid photographic oral weight');
  if(candidate.weight===0)continue;
  const observation=byTile.get(candidate.tile);need(observation,'Missing positively weighted oral observation');
  if(requiredVisibility.some(key=>!observation.visibility[key]))continue;
  active.push({observation,weight:candidate.weight});
 }
 need(active.length>0,'No observed oral contribution meets visibility');
 active.sort((a,b)=>b.weight-a.weight||a.observation.tile-b.observation.tile);
 if(mode==='dominant')return [{...active[0],weight:1}];
 const topology=observation=>[observation.registration.upper!==null,observation.registration.lower!==null].join(',');
 need(active.every(({observation})=>topology(observation)===topology(active[0].observation)),'Cannot blend different observed dental visibility');
 const total=active.reduce((sum,row)=>sum+row.weight,0);
 return active.map(row=>({...row,weight:row.weight/total}));
}

/** Targets are {upper:[x, incisalY] | null, lower:[x, incisalY] | null}.
 * They belong to the caller's measured rig. Null matches an unqualified band,
 * even when a thin tooth remains visible in the preserved photograph.
 * When both rows are visible, only the tissue gap changes height/shear. Teeth
 * and tissue outside that gap retain a unit Jacobian. A single visible band
 * translates the complete image; with neither band, identity is the only map.
 */
export function createPhotographicOralProjection(observation,target){
 validatePhotographicOralObservation(observation);exact(target,['upper','lower']);
 const shifts=[];
 for(const [key,index] of [['upper',2],['lower',1]]){
  const band=observation.registration[key],point=target[key];
  need((band===null)===(point===null),'Target registration claims an unmeasured dental band');
  if(!band){shifts.push(null);continue;}
  chartPoint(point);shifts.push([point[0]-band[0],point[1]-band[index]]);
 }
 const [upper,lower]=shifts;
 if(upper&&lower){
  need(target.lower[1]-target.upper[1]>EPS,'Crossed or touching target dental bands');
  return {upperShift:upper,lowerShift:lower,targetGap:[target.upper[1],target.lower[1]]};
 }
 const shift=upper??lower??[0,0];
 return {upperShift:shift.slice(),lowerShift:shift.slice(),targetGap:[CHART.top,CHART.bottom]};
}

export function photographicOralSourcePoint(point,projection){
 vector(point,2);exact(projection,['upperShift','lowerShift','targetGap']);
 for(const key of ['upperShift','lowerShift','targetGap'])vector(projection[key],2);
 need(projection.targetGap[1]-projection.targetGap[0]>EPS,'Invalid photographic oral target gap');
 need([...projection.upperShift,...projection.lowerShift].every(v=>Math.abs(v)<=1.3)&&projection.targetGap[0]>=CHART.top&&projection.targetGap[1]<=CHART.bottom,'Unsafe photographic oral projection');
 need(projection.targetGap[1]-projection.targetGap[0]-projection.lowerShift[1]+projection.upperShift[1]>EPS,'Folded photographic oral tissue projection');
 const t=Math.max(0,Math.min(1,(point[1]-projection.targetGap[0])/(projection.targetGap[1]-projection.targetGap[0])));
 return point.map((v,i)=>v-((1-t)*projection.upperShift[i]+t*projection.lowerShift[i]));
}

/** Return null outside measured support; never clamp an unseen edge into enamel.
 * Tile alpha still decides actual support inside this bounding rectangle.
 * Half-texel centres prevent the oral sampler from reaching the lip half.
 */
export function photographicOralSourceUV(point,observation){
 vector(point,2);validatePhotographicOralObservation(observation);
 const [x0,y0,x1,y1]=observation.supportBounds;
 if(point[0]<x0||point[0]>x1||point[1]<y0||point[1]>y1)return null;
 return [(.5+255*(point[0]-CHART.left)/(CHART.right-CHART.left))/256,(128.5+127*(point[1]-CHART.top)/(CHART.bottom-CHART.top))/256];
}

/** Geometry-only GLSL twin. The consumer must test measured support and sample
 * existing premultiplied RGBA. No synthetic material, light, tone or alpha.
 * CPU validation of uploaded shifts/gap/bounds is mandatory.
 */
export const PHOTOGRAPHIC_ORAL_GLSL=`
vec2 photographicOralSourcePoint(vec2 point,vec4 shifts,vec2 targetGap){
 float t=clamp((point.y-targetGap.x)/(targetGap.y-targetGap.x),0.,1.);
 return point-mix(shifts.xy,shifts.zw,t);
}
bool photographicOralObserved(vec2 point,vec4 bounds){
 return all(greaterThanEqual(point,bounds.xy))&&all(lessThanEqual(point,bounds.zw));
}
vec2 photographicOralSourceUV(vec2 point){
 return vec2((.5+255.*(point.x+.65)/1.3)/256.,(128.5+127.*(point.y+.25)/.65)/256.);
}
`;
