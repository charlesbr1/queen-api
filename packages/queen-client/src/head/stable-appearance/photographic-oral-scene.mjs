import {validateUpperArcadeProjection} from './upper-arcade-material.mjs';
import {validateBuccalBoundary} from './observed-buccal-support.mjs';
import {validateOralAnatomicalOwnership} from './observed-oral-ownership.mjs';
/** Observed oral scene in one measured head chart. Subject photographs and calibration are data. */
const need=(p,m)=>{if(!p)throw new RangeError(m);};
const vector=(v,n,label)=>need(Array.isArray(v)&&v.length===n&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=4),`Finite bounded ${label} required`);
const exact=(v,required,optional=[])=>need(v&&typeof v==='object'&&!Array.isArray(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k)),'Unknown or missing oral scene property');
export const ORAL_SCENE_MAX_RGBA_BYTES=64*1024*1024;
const sha=v=>need(typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),'Bound observation SHA256 required');
export const isPhotographicOralScene=value=>['photographic-oral-scene-v1','photographic-oral-scene-v2','photographic-oral-scene-v3'].includes(value?.kind);
const isSupport=o=>o?.role==='support';
const isBuccal=o=>o?.role==='buccal';
const isArticulated=o=>o&&!isSupport(o)&&!isBuccal(o);
export function canonicalUpperObservation(scene){
 if(!scene?.anatomicalOwnership)return null;
 const by=new Map(scene.observations.map(o=>[o.id,o])),front=scene.views.find(v=>v.pose[0]===0&&v.pose[1]===0),upper=front&&by.get(front.support?.upper);
 return upper?.wholeUpperArcade&&scene.views.every(v=>by.get(v.support?.upper)?.wholeUpperArcade)?upper:null;
}
export function canonicalLowerObservation(scene){
 if(!scene?.lowerLipRegistration)return null;
 const front=scene.views.find(v=>v.pose.every(q=>q===0));
 return scene.observations.find(o=>o.id===front?.canonicalObservation)??null;
}
/** Complete native enamel uses the rigid maxilla even in archives that retain
 * a historical per-view warp. Partial observations keep their legacy path. */
export function usesLegacyUpperProjection(scene){return !!scene?.upperArcadeProjection&&!canonicalUpperObservation(scene);}
export function validatePhotographicOralScene(scene){
 need(isPhotographicOralScene(scene),'Photographic oral scene required');exact(scene,['kind','baseRgbSha256','coordinateFrame','observations','views'],['upperArcadeProjection','anatomicalOwnership','softTissueTransport','lowerLipRegistration']);sha(scene.baseRgbSha256);
 if(scene.lowerLipRegistration){
  const data=scene.lowerLipRegistration;
  exact(data,['kind','samples','frontVisibleSpan','evidenceSha256'],['maximumWidthExposure','frontEnamelSpan']);sha(data.evidenceSha256);
  need(scene.kind==='photographic-oral-scene-v3'&&data.kind==='incisal-to-wet-lip-v1'&&data.samples?.length===5,'Bound lower lip registration required');
  for(const row of data.samples){
   need(Array.isArray(row)&&row.length===2,'Two measured lower lip offsets required');
   for(const offset of row)need(Array.isArray(offset)&&offset.length===3&&offset.every(Number.isFinite)&&Math.abs(offset[0])<=.3&&offset[1]>=-.3&&offset[1]<0&&offset[2]>0&&offset[2]<1,'Measured lower incisal offset outside its wet edge');
  }
  vector(data.frontVisibleSpan,2,'frontal lower visibility');
  need(data.frontVisibleSpan[0]<data.frontVisibleSpan[1],'Nonempty frontal lower visibility required');
  if(data.frontEnamelSpan){
   vector(data.frontEnamelSpan,4,'frontal lower enamel coverage');
   need(data.frontEnamelSpan.every((x,i)=>x>=data.frontVisibleSpan[0]&&x<=data.frontVisibleSpan[1]&&(!i||x>data.frontEnamelSpan[i-1])),
    'Lower enamel coverage must stay within the photographed span');
  }
  if(data.maximumWidthExposure){
   need(Array.isArray(data.maximumWidthExposure)&&data.maximumWidthExposure.length<=10,'Bounded maximum width dental observations required');
   const keys=new Set();
   for(const row of data.maximumWidthExposure){
    exact(row,['view','width','depth','fraction'],['halfOpening']);
    const validExposure=({depth,fraction})=>Number.isFinite(depth)&&depth>=0&&depth<=.3&&
     Number.isFinite(fraction)&&fraction>=0&&fraction<1&&(depth===0)===(fraction===0);
    need(Number.isInteger(row.view)&&row.view>=0&&row.view<5&&[-1,1].includes(row.width)&&validExposure(row),'Invalid maximum width dental observation');
    if(Object.hasOwn(row,'halfOpening')){
     exact(row.halfOpening,['depth','fraction']);need(validExposure(row.halfOpening),'Invalid half opening dental observation');
    }
    const key=row.view+':'+row.width;
    need(!keys.has(key),'Duplicate maximum width dental observation');keys.add(key);
   }
  }
 }
 if(Object.hasOwn(scene,'softTissueTransport'))need(scene.kind==='photographic-oral-scene-v3'&&scene.softTissueTransport==='live-native-aperture-v1','Unknown native soft tissue transport');
 exact(scene.coordinateFrame,['kind','evidenceSha256']);
 need(scene.coordinateFrame?.kind==='canthi-registered-mouth-chart-v1','Common measured head chart required');
 sha(scene.coordinateFrame.evidenceSha256);
 need(Array.isArray(scene.observations)&&scene.observations.length>=2&&scene.observations.length<=64,'Bounded observations required');
 const v3=scene.kind==='photographic-oral-scene-v3',v2=v3||scene.kind==='photographic-oral-scene-v2',by=new Map();let rgbaBytes=0,articulated=0;
 for(const [imageRef,o] of scene.observations.entries()){
  const support=v2&&isSupport(o),buccal=v3&&isBuccal(o),common=['id','sourceRgbSha256','generationSha256','evidenceSha256','texture',...(!buccal?['registration']:[])];
  exact(o,buccal?[...common,'role','viewPose','boundary','admissibleRegionEvidenceSha256']:support?[...common,'role','viewPose','plate','admissibleRegionEvidenceSha256']:[...common,'upperEdgePoints','partition',...(v2?['role']:[])],[...(support&&v3?['wholeUpperArcade']:support||buccal?[]:['visibility']),'nativeChartSha256']);if(o.nativeChartSha256!==undefined)sha(o.nativeChartSha256);
  if(v2)need(o.role===(buccal?'buccal':support?'support':'articulated'),'Explicit oral observation role required');
  need(typeof o.id==='string'&&o.id.length>0&&o.id.length<=128&&!by.has(o.id),'Unique observation id required');by.set(o.id,o);sha(o.sourceRgbSha256);sha(o.generationSha256);sha(o.evidenceSha256);
  const t=o.texture;exact(t,['imageRef','width','height','bounds','coordinateConvention','premultiplied'],['imageSha256']);need(t?.imageRef===imageRef,'Dense ordered oral image references required');if(t.imageSha256!==undefined)sha(t.imageSha256);need(t&&Number.isInteger(t.width)&&Number.isInteger(t.height)&&t.width>1&&t.height>1&&t.width<=2048&&t.height<=2048,'Bounded observed texture required');vector(t.bounds,4,'texture bounds');need(t.bounds.every(v=>Math.abs(v)<=4),'Bounded head-chart texture required');need(t.bounds[2]>t.bounds[0]&&t.bounds[3]>t.bounds[1]&&t.coordinateConvention==='outer-texel-edges'&&t.premultiplied===true,'Explicit texture UV convention required');
  rgbaBytes+=t.width*t.height*4;need(rgbaBytes<=ORAL_SCENE_MAX_RGBA_BYTES,'Observed oral image resource limit');
  if(support){need(o.plate==='upper'||o.plate==='lower','Observed support plate required');vector(o.viewPose,2,'support view');need(o.viewPose.every(x=>Math.abs(x)<=1),'Bounded acquired support view required');vector(o.registration,2,'support incisal registration');sha(o.admissibleRegionEvidenceSha256);
   if(Object.hasOwn(o,'wholeUpperArcade')){const a=o.wholeUpperArcade;need(v3&&o.plate==='upper','Whole arcade requires an upper source in scene v3');exact(a,['kind','lowerBoundary','contactPoints','evidenceSha256']);need(a.kind==='single-observed-upper-arcade-v1','Explicit exclusive upper arcade ownership required');sha(a.evidenceSha256);for(const [key,min,max]of[['lowerBoundary',2,128],['contactPoints',5,5]]){const points=a[key];need(Array.isArray(points)&&points.length>=min&&points.length<=max,'Bounded observed upper arcade curve required');for(let i=0;i<points.length;i++){vector(points[i],2,'upper arcade point');need(i===0||points[i][0]>points[i-1][0],'Ordered upper arcade curve required');need(points[i][0]>=t.bounds[0]&&points[i][0]<=t.bounds[2]&&points[i][1]>=t.bounds[1]&&points[i][1]<=t.bounds[3],'Upper arcade curve leaves its photograph');}}for(const p of a.contactPoints){const cut=oralSceneCurveAt(a.lowerBoundary,p[0]);need(cut!==null&&p[1]<=cut,'Upper arcade boundary cuts a measured incisal contact');}}
   continue;}
  if(buccal){vector(o.viewPose,2,'buccal view');need(o.viewPose.every(x=>Math.abs(x)<=1),'Bounded acquired buccal view required');sha(o.admissibleRegionEvidenceSha256);validateBuccalBoundary(o.boundary);for(const p of Object.values(o.boundary))for(const q of p)need(q[0]>=t.bounds[0]&&q[0]<=t.bounds[2]&&q[1]>=t.bounds[1]&&q[1]<=t.bounds[3],'Buccal source boundary leaves acquired texture');continue;}
  articulated++;
  if(o.visibility!==undefined){exact(o.visibility,['upperTeeth','lowerTeeth','tongue','palate']);need(Object.values(o.visibility).every(v=>typeof v==='boolean'),'Explicit observed visibility required');}
  exact(o.registration,['upper','lower']);exact(o.partition,['upper','lower','evidenceSha256'],['reviewSha256']);if(o.partition.reviewSha256!==undefined)sha(o.partition.reviewSha256);
  need(Array.isArray(o.upperEdgePoints)&&o.upperEdgePoints.length===5,'Five measured incisal contact points required');for(let i=0;i<5;i++){vector(o.upperEdgePoints[i],2,'incisal contact');need(i===0||o.upperEdgePoints[i][0]>o.upperEdgePoints[i-1][0],'Ordered incisal points required');}
  for(const key of['upper','lower']){vector(o.registration[key],2,'dental registration');const c=o.partition[key];need(Array.isArray(c)&&c.length>=2&&c.length<=1024,'Bounded measured partition grid required');for(let i=0;i<c.length;i++){vector(c[i],2,'partition point');need(c[i].every(v=>Math.abs(v)<=4),'Bounded partition coordinates required');need(i===0||c[i][0]>c[i-1][0],'Strictly ordered partition x required');}sha(o.partition.evidenceSha256);}
  const u=o.partition.upper,l=o.partition.lower;need(u.length===l.length,'Matching partition grid required');const step=u[1][0]-u[0][0];for(let i=0;i<u.length;i++)need(Math.abs(u[i][0]-l[i][0])<1e-10&&Math.abs(u[i][0]-u[0][0]-i*step)<1e-10,'Common uniform head-chart partition grid required');
 }
 need(Array.isArray(scene.views)&&scene.views.length>0&&scene.views.length<=16,'Measured oral views required');
 need(articulated>=2,'Paired articulated observations required');
 const views=new Set(),usedSupport=new Set(),usedBuccal=new Set();
 for(const v of scene.views){exact(v,['pose','canonicalObservation','upperAttachment','lowerAttachmentSamples','tissueTrack',...(v2?['support']:[]),...(v3?['buccalObservation']:[])],['upperAttachmentEvidenceSha256']);vector(v.pose,2,'view pose');need(v.pose.every(x=>Math.abs(x)<=1),'Bounded normalized view pose required');const key=v.pose.join(',');need(!views.has(key),'Duplicate acquired oral view');views.add(key);need(isArticulated(by.get(v.canonicalObservation)),'Canonical dental observation missing');vector(v.upperAttachment,2,'upper attachment');if(v.upperAttachmentEvidenceSha256!==undefined)sha(v.upperAttachmentEvidenceSha256);
  if(v3){const o=by.get(v.buccalObservation);need(isBuccal(o)&&o.viewPose.every((x,i)=>x===v.pose[i]),'Buccal support must match its acquired view');usedBuccal.add(o.id);}
  if(v2){exact(v.support,['upper','lower']);for(const plate of['upper','lower']){const id=v.support[plate];if(id===null)continue;const o=by.get(id);need(isSupport(o)&&o.plate===plate&&o.viewPose.every((x,i)=>x===v.pose[i]),'Support must match its observed plate and acquired view');usedSupport.add(id);}}
  need(Array.isArray(v.lowerAttachmentSamples)&&v.lowerAttachmentSamples.length>=1&&v.lowerAttachmentSamples.length<=16,'Measured lower attachment samples required');let prior=-Infinity;for(const s of v.lowerAttachmentSamples){exact(s,['opening','point','evidenceSha256']);need(Number.isFinite(s.opening)&&s.opening>=0&&s.opening<=1&&s.opening>prior,'Ordered observed jaw states required');vector(s.point,2,'lower attachment');sha(s.evidenceSha256);prior=s.opening;}
  const track=v.tissueTrack;exact(track,['control','samples']);need(track?.control==='tongueTip'&&Array.isArray(track.samples)&&track.samples.length===2,'Paired observed tissue track required');need(track.samples[0].command===0&&Number.isFinite(track.samples[1].command)&&track.samples[1].command>0&&track.samples[1].command<=1,'Explicit tissue command endpoints required');for(const s of track.samples){exact(s,['command','observation']);need(isArticulated(by.get(s.observation)),'Tissue observation missing');}need(track.samples[0].observation!==track.samples[1].observation,'Distinct observed tissue endpoints required');
 }
 for(const o of by.values()){if(isSupport(o))need(usedSupport.has(o.id),'Unreferenced oral support observation');if(isBuccal(o))need(usedBuccal.has(o.id),'Unreferenced buccal observation');}
 if(scene.upperArcadeProjection)validateUpperArcadeProjection(scene.upperArcadeProjection,scene);
 if(scene.anatomicalOwnership){need(v3,'Anatomical ownership requires scene v3');validateOralAnatomicalOwnership(scene.anatomicalOwnership,scene);}
 if(scene.lowerLipRegistration)need(canonicalUpperObservation(scene)&&canonicalLowerObservation(scene)&&scene.views.length===5&&scene.views.every(v=>
  scene.anatomicalOwnership.lowerArcades.some(r=>r.observation===v.support?.lower)&&
  v.lowerAttachmentSamples.length===2&&v.lowerAttachmentSamples[0].opening===.5&&v.lowerAttachmentSamples[1].opening===1),
  'Lower lip registration requires both acquired jaw states and the rigid maxilla');
 return scene;
}
export function oralSceneCurveAt(knots,x){
 if(!Number.isFinite(x)||x<knots[0][0]||x>knots.at(-1)[0])return null;
 for(let i=0;i<knots.length-1;i++)if(x<=knots[i+1][0]){const[a,ya]=knots[i],[b,yb]=knots[i+1];return ya+(yb-ya)*(x-a)/(b-a);}return knots.at(-1)[1];
}
export function photographicOralSceneFrame(scene,viewIndex,openingSamples,command){
 validatePhotographicOralScene(scene);
 return oralSceneFrame(scene,new Map(scene.observations.map(o=>[o.id,o])),viewIndex,openingSamples,command);
}
function oralSceneFrame(scene,by,viewIndex,openingSamples,command){
 need(Number.isInteger(viewIndex)&&viewIndex>=0&&viewIndex<scene.views.length,'Acquired oral view required');need(Number.isFinite(command)&&command>=0&&command<=1,'Finite tongue command in [0,1] required');
 need(Array.isArray(openingSamples)&&openingSamples.length>0&&openingSamples.length<=27,'Bounded jaw contributions required');
 const view=scene.views[viewIndex],total=openingSamples.reduce((s,o)=>{need(Number.isFinite(o.opening)&&o.opening>=0&&o.opening<=1&&Number.isFinite(o.weight)&&o.weight>=0&&o.weight<=1,'Finite pose contribution required');return s+o.weight;},0);need(Number.isFinite(total)&&total>0,'Observed jaw contribution required');
 const lower=[0,0],lipOffsets=scene.lowerLipRegistration?.samples[viewIndex],lowerLipOffset=lipOffsets?[0,0,0]:undefined;
 for(const s of openingSamples){
  if(!s.weight)continue;
  const index=view.lowerAttachmentSamples.findIndex(t=>Math.abs(t.opening-s.opening)<1e-9);
  need(index>=0,'Unacquired jaw target cannot be inferred');
  for(let i=0;i<2;i++){
   lower[i]+=view.lowerAttachmentSamples[index].point[i]*s.weight/total;
  }
  if(lowerLipOffset)for(let i=0;i<3;i++)lowerLipOffset[i]+=lipOffsets[index][i]*s.weight/total;
 }
 const project=id=>{const observation=by.get(id),upperShift=view.upperAttachment.map((v,i)=>v-observation.registration.upper[i]),lowerShift=lower.map((v,i)=>v-observation.registration.lower[i]);need([...upperShift,...lowerShift].every(v=>Number.isFinite(v)&&Math.abs(v)<=4),'Bounded measured plate translation required');return{observation,upperShift,lowerShift};};
 const support={};if(view.support)for(const plate of['upper','lower']){const observation=by.get(view.support[plate]),target=plate==='upper'?view.upperAttachment:lower;support[plate]=observation?{observation,shift:target.map((x,i)=>x-observation.registration[i])}:null;if(support[plate])vector(support[plate].shift,2,'support translation');}
 return {kind:scene.kind,viewIndex,...(scene.anatomicalOwnership?{anatomicalOwnership:scene.anatomicalOwnership}:{}),canonical:project(view.canonicalObservation),...(view.buccalObservation?{buccal:{observation:by.get(view.buccalObservation)}}:{}),tissues:view.tissueTrack.samples.map(s=>project(s.observation)),...(view.support?{support}:{}),...(support.upper?.observation.wholeUpperArcade?{upperPlateOwner:support.upper.observation.id}:{}),tissueWeight:Math.max(0,Math.min(1,command/view.tissueTrack.samples[1].command)),upperAttachment:view.upperAttachment.slice(),lowerAttachment:lower,...(lowerLipOffset?{lowerLipOffset}:{}),qualityAccepted:false};
}
export function oralSceneSupportSourcePoint(point,support){vector(point,2,'support target');if(!support)return null;vector(support.shift,2,'support translation');const source=point.map((x,i)=>x-support.shift[i]);return oralSceneTextureUV(source,support.observation.texture)?source:null;}
export function compositeOralSceneSupport(canonical,support){for(const pixel of[canonical,support])need(Array.isArray(pixel)&&pixel.length===4&&pixel.every(x=>Number.isFinite(x)&&x>=0&&x<=1)&&pixel.slice(0,3).every(x=>x<=pixel[3]),'Unit premultiplied oral pixels required');return canonical.map((x,i)=>x+(1-canonical[3])*support[i]);}
export function photographicOralSceneSamples(point,frame){
 vector(point,2,'head point');const c=frame.canonical,upper=point.map((v,i)=>v-c.upperShift[i]),lower=point.map((v,i)=>v-c.lowerShift[i]);
 const owner=frame.upperPlateOwner?frame.support?.upper:null;
 need(!frame.upperPlateOwner||owner?.observation.id===frame.upperPlateOwner,'Whole upper arcade owner is missing');
 const ownerPoint=owner?point.map((x,i)=>x-owner.shift[i]):null;
 const lowerRule=frame.anatomicalOwnership?.lowerArcades.find(r=>r.observation===frame.support?.lower?.observation.id),lowerOwner=lowerRule?frame.support.lower:null,lowerPoint=lowerOwner?point.map((x,i)=>x-lowerOwner.shift[i]):lower;
 const a=owner?oralSceneCurveAt(owner.observation.wholeUpperArcade.lowerBoundary,ownerPoint[0]):oralSceneCurveAt(c.observation.partition.upper,upper[0]),b=oralSceneCurveAt(lowerRule?.upperBoundary??c.observation.partition.lower,lowerPoint[0]);
 // A canonical photo's partition only describes that photo. Independently
 // acquired plate support retains its own semantic mask and global datum.
 // Missing canonical curves must not discard those observed pixels.
 if(a===null||b===null)return{upper,lower,upperWeight:0,lowerWeight:0,tissues:[],outsidePartitionDomain:true,independentSupports:['upper','lower'].flatMap(plate=>{const support=frame.support?.[plate],p=oralSceneSupportSourcePoint(point,support);return p?[{plate,observation:support.observation.id,point:p}]:[];})};
 const top=a+(owner?owner.shift[1]:c.upperShift[1]),bottom=b+(lowerOwner?lowerOwner.shift[1]:c.lowerShift[1]),upperWeight=point[1]<=top?1:0,lowerWeight=point[1]>=bottom?1:0;
 const tissues=[];if(bottom>top&&!upperWeight&&!lowerWeight){const t=(point[1]-top)/(bottom-top);for(let i=0;i<2;i++){const p=frame.tissues[i],x=point[0]-(p.upperShift[0]*(1-t)+p.lowerShift[0]*t),u=oralSceneCurveAt(p.observation.partition.upper,x),l=oralSceneCurveAt(frame.anatomicalOwnership?.cavityDomains.find(r=>r.observation===p.observation.id)?.lowerBoundary??p.observation.partition.lower,x);tissues.push({observation:p.observation.id,point:u!==null&&l!==null&&l>u?[x,u*(1-t)+l*t]:null,weight:i?frame.tissueWeight:1-frame.tissueWeight});}}
 return{upper:ownerPoint??upper,lower:lowerPoint,...(lowerOwner?{lowerPlateOwner:lowerOwner.observation.id,canonicalLowerFallback:false}:{}),upperWeight,lowerWeight,tissues,targetCuts:[top,bottom],outsidePartitionDomain:false,...(owner?{upperPlateOwner:owner.observation.id,canonicalUpperFallback:false}:{})};
}
export function oralSceneTextureUV(point,texture){vector(point,2,'texture sample');const[a,b,c,d]=texture.bounds;if(point[0]<a||point[1]<b||point[0]>c||point[1]>d)return null;return[(point[0]-a)/(c-a),(point[1]-b)/(d-b)];}

/** The lip bank supplies measured jaw-state weights, never oral pixels.
 * View changes are explicit observations; their perceptual continuity still
 * requires qualification, independently of material/support validity. */
export function photographicOralSceneForMouthBank(scene,bank,nodes,command,options={}){
 return oralSceneForMouthBank(scene,bank,nodes,command,options);
}

/** Own and validate static source data once. Frames and the GPU material share
 * this exact frozen scene, while every live command and weight stays checked.
 * The public mutable-input helpers above retain their full validation. */
export function compilePhotographicOralSceneForMouthBank(scene,bank){
 const snapshot=structuredClone(scene);
 validatePhotographicOralScene(snapshot);
 const freeze=value=>{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;};
 freeze(snapshot);
 const lookup=[];
 for(const anchor of bank.anchors)for(const node of anchor.nodes)lookup.push(Object.freeze({anchor:anchor.index,opening:node.opening}));
 Object.freeze(lookup);
 const context={lookup,by:new Map(snapshot.observations.map(o=>[o.id,o]))};
 return Object.freeze({scene:snapshot,sample:(nodes,command,options={})=>oralSceneForMouthBank(snapshot,null,nodes,command,options,context)});
}
function oralSceneForMouthBank(scene,bank,nodes,command,{opticalWeights=null,materialPhases=null}={},context=null){
 need(Array.isArray(nodes)&&nodes.length<=27,'Bounded lip pose contributions required');
 const poses=[[0,0],[-1,0],[0,-1],[1,0],[0,1]],lookup=context?.lookup??[];
 if(!context)for(const anchor of bank.anchors)for(const node of anchor.nodes)lookup.push({anchor:anchor.index,opening:node.opening});
 const active=[];const masses=new Map(),layers=new Set();
 for(const node of nodes){
  const source=lookup[node.layer];
  need(Number.isInteger(node.layer)&&source&&!layers.has(node.layer)&&Number.isFinite(node.weight)&&node.weight>=0&&node.weight<=1,'Valid lip pose contribution required');layers.add(node.layer);
  if(source.opening<=0||node.weight===0)continue;
  active.push({...source,weight:node.weight});masses.set(source.anchor,(masses.get(source.anchor)??0)+node.weight);
 }
 if(!active.length)return null;
 if(opticalWeights!==null){
  need(Array.isArray(opticalWeights)&&opticalWeights.length===5&&opticalWeights.every(w=>Number.isFinite(w)&&w>=0&&w<=1),'Bounded acquired optical view weights required');
  for(let view=0;view<5;view++)need((opticalWeights[view]>0)===masses.has(view),'Positive photographic phase does not cover its optical view');
  for(const view of masses.keys())masses.set(view,opticalWeights[view]);
 }
 need(masses.size<=3,'At most three acquired oral views can contribute');
 const total=[...masses.values()].reduce((a,b)=>a+b,0);
 const contributions=[...masses].sort((a,b)=>a[0]-b[0]).map(([anchor,mass])=>{
  const pose=poses[anchor],viewIndex=scene.views.findIndex(v=>v.pose.every((x,i)=>x===pose[i]));
  need(viewIndex>=0,'The selected mouth view has no acquired oral scene');
  return {anchor,weight:mass/total,frame:context?oralSceneFrame(scene,context.by,viewIndex,active.filter(r=>r.anchor===anchor),command):photographicOralSceneFrame(scene,viewIndex,active.filter(r=>r.anchor===anchor),command)};
 });
 // Every source is registered to the same interpolated rigid attachment.
 // Blending untranslated plates would produce two spatially separated arches.
 // The photographs themselves remain unchanged; contour/texture agreement
 // between acquired angles still needs a separate visual qualification.
 const upperAttachment=[0,0],lowerAttachment=[0,0];
 for(const {weight,frame} of contributions)for(let i=0;i<2;i++){
  upperAttachment[i]+=weight*frame.upperAttachment[i];lowerAttachment[i]+=weight*frame.lowerAttachment[i];
 }
 for(const c of contributions){const f=c.frame,move=p=>({...p,upperShift:p.upperShift.map((v,i)=>v+upperAttachment[i]-f.upperAttachment[i]),lowerShift:p.lowerShift.map((v,i)=>v+lowerAttachment[i]-f.lowerAttachment[i])});
  const support={};if(f.support)for(const plate of['upper','lower']){const p=f.support[plate],target=plate==='upper'?upperAttachment:lowerAttachment,old=plate==='upper'?f.upperAttachment:f.lowerAttachment;support[plate]=p?{...p,shift:p.shift.map((x,i)=>x+target[i]-old[i])}:null;}
  c.frame={...f,canonical:move(f.canonical),tissues:f.tissues.map(move),...(f.support?{support}:{}),upperAttachment,lowerAttachment};
 }
 // A rigid maxilla has one photographic dentition. Optical skin/view weights
 // must not average different crown silhouettes or turn enamel translucent.
 // The existing head projection and live lip aperture supply its pose and
 // occlusion; the common measured attachment remains completely unchanged.
 const upper=canonicalUpperObservation(scene),lower=canonicalLowerObservation(scene);
 if(upper){
  for(const c of contributions)c.frame={...c.frame,support:{...c.frame.support,upper:{observation:upper,shift:upperAttachment.map((x,i)=>x-upper.registration[i])}},upperPlateOwner:upper.id};
 }
 if(lower){
  for(const c of contributions)c.frame={...c.frame,support:{...c.frame.support,lower:{observation:lower,shift:lowerAttachment.map((x,i)=>x-lower.registration.lower[i])}},lowerPlateOwner:lower.id};
 }
 const dominant=contributions.reduce((a,b)=>b.weight>a.weight?b:a);
 const front=lower?scene.views.findIndex(v=>v.pose.every(q=>q===0)):-1;
 return {...dominant.frame,contributions,...(front>=0?{canonicalUpperDatum:scene.views[front].upperAttachment,lowerReferenceFractions:scene.lowerLipRegistration.samples[front].map(r=>r[2]),maximumWidthExposure:scene.lowerLipRegistration.maximumWidthExposure}:{}),viewSelection:{kind:opticalWeights===null?'registered-acquired-view-blend':'registered-optical-mass-view-blend',anchor:dominant.anchor,weights:contributions.map(c=>({anchor:c.anchor,weight:c.weight})),...(materialPhases?{materialPhases}:{}),transitionQualified:false}};
}

/** Register the entire acquired oral scene to the same CLOSED, width-neutral
 * datum as the posed live lip geometry. Native angular photos can place that
 * datum differently even after canthal registration. Both rigid arches, soft
 * tissue, source partitions and contact probes receive this one translation.
 * It depends on closed commissures, never on missing alpha or a tooth edge. */
export function registerOralSceneClosedOrigin(frame,{targetOrigin,sourceOrigins}){
 if(!frame)return null;
 need(Array.isArray(targetOrigin)&&targetOrigin.length===2&&targetOrigin.every(v=>Number.isFinite(v)&&Math.abs(v)<=4)&&Array.isArray(sourceOrigins)&&sourceOrigins.length===5&&Array.isArray(frame.contributions)&&frame.contributions.length>0,'Bound closed oral origins and optical contributions required');
 const source=[0,0],contributions=frame.contributions;let total=0;
 for(const c of contributions){const p=sourceOrigins[c.anchor];need(Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=4)&&Number.isFinite(c.weight)&&c.weight>0&&c.weight<=1,'Missing acquired closed oral origin');source.forEach((_,i)=>source[i]+=c.weight*p[i]);total+=c.weight;}
 need(total>0,'Positive closed-origin optical mass required');source.forEach((_,i)=>source[i]/=total);
 const delta=targetOrigin.map((v,i)=>v-source[i]);need(delta.every(v=>Number.isFinite(v)&&Math.abs(v)<=4),'Closed oral origin exceeds the common chart');
 const point=p=>p.map((v,i)=>v+delta[i]),material=m=>({...m,upperShift:point(m.upperShift),lowerShift:point(m.lowerShift)}),move=f=>({...f,upperAttachment:point(f.upperAttachment),lowerAttachment:point(f.lowerAttachment),canonical:material(f.canonical),tissues:f.tissues.map(material),...(f.support?{support:Object.fromEntries(Object.entries(f.support).map(([key,p])=>[key,p?{...p,shift:point(p.shift)}:null]))}:{})});
 return {...move(frame),contributions:contributions.map(c=>({...c,frame:move(c.frame)})),closedOriginRegistration:{kind:'posed-closed-commissure-oral-origin-v1',sourceOrigin:source,targetOrigin:[...targetOrigin],delta,sourceOrigins:sourceOrigins.map(p=>p?.slice()??null),independentPlateTranslation:false,sourcePixelsChanged:false,anatomyAccepted:false}};
}

/** One mandibular translation for the photographed enamel and its tissue
 * attachment. The live lip contour contributes only its measured centre. */
export function registerOralSceneLowerLip(frame,wetCentre,upperIncisalY,opening,photoOpening=opening,width=0,maximumOpening=1){
 if(!frame?.lowerLipOffset)return frame;
 vector(wetCentre,2,'live lower wet centre');
 need(Number.isFinite(upperIncisalY)&&Number.isFinite(opening)&&opening>0&&opening<=1,'Live lower registration requires an open mouth and an observed maxilla');
 const phase=Math.min(1,opening/.5),gain=phase*phase*(3-2*phase);
 const observed=i=>frame.contributions.reduce((n,c)=>n+c.weight*c.frame.lowerLipOffset[i],0);
 const available=Math.max(0,wetCentre[1]-upperIncisalY);
 const t=Math.max(0,Math.min(1,(photoOpening-.5)*2));
 const [small,large]=frame.lowerReferenceFractions??[observed(2),observed(2)];
 const fraction=Math.min(observed(2),small+(large-small)*t);
 const baseExposure=Math.min(-observed(1),available*fraction);
 const spread=Math.abs(width),open=Math.max(0,Math.min(1,(opening-.5)/(maximumOpening-.5)));
 const widthBlend=spread*spread*(3-2*spread),openingBlend=open*open*(3-2*open);
 let exposure=baseExposure;
 for(const row of frame.maximumWidthExposure??[]){
  if(row.width!==Math.sign(width))continue;
  const weight=frame.contributions.find(c=>c.frame.viewIndex===row.view)?.weight??0;
  const peak=Math.min(row.depth,available*row.fraction);
  if(row.halfOpening){
   const half=Math.min(row.halfOpening.depth,available*row.halfOpening.fraction);
   exposure+=weight*widthBlend*(half+(peak-half)*openingBlend-baseExposure);
  }else exposure+=weight*widthBlend*openingBlend*(peak-baseExposure);
 }
 const visible=exposure*gain;
 const delta=[wetCentre[0]+gain*observed(0)-frame.lowerAttachment[0],wetCentre[1]-visible-frame.lowerAttachment[1]];
 vector(delta,2,'mandibular translation');
 const point=p=>p.map((v,i)=>v+delta[i]),material=m=>({...m,lowerShift:point(m.lowerShift)});
 const move=f=>({...f,lowerAttachment:point(f.lowerAttachment),canonical:material(f.canonical),tissues:f.tissues.map(material),
  support:{...f.support,lower:{...f.support.lower,shift:point(f.support.lower.shift)}}});
 return {...move(frame),contributions:frame.contributions.map(c=>({...c,frame:move(c.frame)})),lowerLipRegistration:{wetCentre,upperIncisalY,visible,delta}};
}

