import {NATIVE_LABIAL_ATTACHMENT} from './labial-attachment.mjs';
import {validateObservedLipThickness} from './observed-lip-thickness.mjs';
import {validatePreparedOralMaterial} from './prepared-oral-material.mjs';
import {isPhotographicOralMaterial} from './photographic-oral-material.mjs';
import {isPhotographicOralScene} from './photographic-oral-scene.mjs';
import {validateObservedOralCalibration} from './observed-oral-calibration.mjs';
import {validateObservedClosedContact} from './observed-closed-contact.mjs';
import {observedContactBindings} from './observed-contact-projection.mjs';
import {validateObservedMobileLabial} from './observed-mobile-labial.mjs';
import {validateCommissuralTissue} from './observed-commissural-tissue.mjs';
// Portable, self-contained native oral material. Geometry remains owned by the
// measured face rig; these registered tiles cannot replace the head photograph.
import {compileLocalFeatures} from '../nodal2d/local-features.mjs';
export const MOUTH_BANK_LIMITS=Object.freeze({anchors:5,nodesPerAnchor:9,tiles:45,tileSize:256,tileBytes:1024*1024});
export const MOUTH_BANK_LAYOUT=Object.freeze({kind:'native-mouth-bank-v1',version:1,layout:'oral-three-band-v1',tileSize:256,xRange:Object.freeze([-.65,.65]),oralDepth:.65});
// V2 keeps both lip bands unchanged. Its oral band uses a fixed rectangle in
// the neutral mouth/head frame, independent of the animated inner lip contour.
export const MOUTH_BANK_LAYOUT_V2=Object.freeze({kind:'native-mouth-bank-v2',version:2,layout:'oral-three-band-head-v2',tileSize:256,xRange:Object.freeze([-.65,.65]),oralDepth:.65,oralOrigin:-.25});
const need=(value,message)=>{if(!value)throw new RangeError(message);};
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function exact(value,keys){need(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing mouth bank property');}
function point(value,length,bound){need(Array.isArray(value)&&value.length===length&&value.every(v=>Number.isFinite(v)&&Math.abs(v)<=bound),'Invalid finite mouth bank coordinates');}
function lowerLipBend(profile,kind='symmetric-lower-lip-bend-v1'){
 exact(profile,['kind','openings','widths','x','valuesIOD']);
 need(profile.kind===kind,'Unsupported mouth bank lip profile');
 for(const [key,expected] of [['openings',[0,.1,.2,.25,.35,.5,.75,1]],['widths',[-1,0,1]],['x',[0,.1,.2,.3,.4,.45,.5]]]){
  const axis=profile[key];need(Array.isArray(axis)&&axis.length===expected.length&&expected.every((v,i)=>axis[i]===v),'Invalid mouth bank lower lip bend axis');
 }
 need(Array.isArray(profile.valuesIOD)&&profile.valuesIOD.length===3,'Invalid mouth bank lower lip bend dimensions');
 for(const rows of profile.valuesIOD){
  need(Array.isArray(rows)&&rows.length===8,'Invalid mouth bank lower lip bend dimensions');
  for(let opening=0;opening<8;opening++){
   const row=rows[opening];need(Array.isArray(row)&&row.length===7,'Invalid mouth bank lower lip bend dimensions');
   for(let x=0;x<7;x++){
    const value=row[x];need(Number.isFinite(value)&&value>=0&&value<=.1,'Invalid mouth bank lower lip bend value');
    need((opening!==0&&x!==0&&x!==6)||value===0,'Mouth bank lower lip bend must preserve neutral, centre and corners');
   }
  }
 }
}
function lowerLipThickness(profile){
 exact(profile,['kind','openings','widths','valuesIOD']);
 need(profile.kind==='lower-lip-thickness-v1','Unsupported mouth bank lower lip thickness');
 for(const [key,expected]of [['openings',[.5,.75,1]],['widths',[-1,0,1]]]){
  need(Array.isArray(profile[key])&&profile[key].length===3&&expected.every((v,i)=>profile[key][i]===v),'Invalid mouth bank lower lip thickness axis');
 }
 need(Array.isArray(profile.valuesIOD)&&profile.valuesIOD.length===3,'Invalid mouth bank lower lip thickness dimensions');
 for(const row of profile.valuesIOD){
  need(Array.isArray(row)&&row.length===3,'Invalid mouth bank lower lip thickness dimensions');
  for(const v of row)need(Number.isFinite(v)&&v>=-.08&&v<=.04,'Invalid mouth bank lower lip thickness value');
  need(row[0]===0&&row[1]===0,'Lower lip thickness must preserve measured moderate openings');
 }
}
function upperLipLift(profile){
 exact(profile,['kind','openings','widths','valuesIOD']);
 need(profile.kind==='measured-upper-lip-lift-v1','Unsupported mouth bank upper lip lift');
 for(const [key,expected]of [['openings',[0,.5,1]],['widths',[-1,0,1]]])need(Array.isArray(profile[key])&&profile[key].length===3&&expected.every((v,i)=>profile[key][i]===v),'Invalid upper lip lift axis');
 need(Array.isArray(profile.valuesIOD)&&profile.valuesIOD.length===3,'Invalid upper lip lift dimensions');
 for(const row of profile.valuesIOD){point(row,3,.16);need(row.every(v=>v>=0)&&row[0]===0,'Upper lip lift must preserve rest');}
}
function contour(points,count,frame,runtime=true){
 need(Array.isArray(points)&&points.length===count,'Incomplete mouth bank reference contour');
 for(const p of points){point(p,2,1.5);const [cx,cy,fx,fy]=frame,x=cx+p[0]*fx-p[1]*fy,y=cy+p[0]*fy+p[1]*fx;need(x>=0&&x<=768&&y>=0&&y<=768,'Mouth bank contour outside photograph');}
 if(!runtime)return;
 const middle=count/2,upper=points.slice(0,middle+1),lower=[points[0],...points.slice(middle+1).reverse(),points[middle]];
 for(const branch of [upper,lower])need(branch.slice(1).every((p,i)=>p[0]-branch[i][0]>1e-7),'Unordered mouth bank reference contour');
 const y=(branch,x)=>{for(let i=1;i<branch.length;i++)if(x<=branch[i][0]){const a=branch[i-1],b=branch[i];return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);}return branch.at(-1)[1];};
 // Both branches are piecewise linear. Their combined knots include every
 // possible extremum of their separation, including asymmetric native views.
 for(const [x] of points)need(y(lower,x)-y(upper,x)>=-1e-8,'Crossed mouth bank reference contour');
}
export function validateMouthBank(bank,sources,openingResponse){
 const layout=bank?.version===1?MOUTH_BANK_LAYOUT:bank?.version===2?MOUTH_BANK_LAYOUT_V2:null;
 need(layout,'Unsupported mouth bank version');
 const extra=layout.version===2?['oralOrigin']:[];
 const hasLowerLipBend=layout.version===2&&Object.hasOwn(bank,'lowerLipBend');
 const hasObservedLipThickness=layout.version===2&&Object.hasOwn(bank,'observedLipThickness');
 const hasLowerLipThickness=layout.version===2&&Object.hasOwn(bank,'lowerLipThickness');
 const hasUpperLipDrape=layout.version===2&&Object.hasOwn(bank,'upperLipDrape');
 const hasUpperLipLift=layout.version===2&&Object.hasOwn(bank,'upperLipLift');
 const hasUpperRegistration=layout.version===2&&Object.hasOwn(bank,'upperDentalRegistration');
 const hasMandible=layout.version===2&&Object.hasOwn(bank,'mandibularPlane');
 const hasObservedOral=Object.hasOwn(bank,'observedOralCalibration'),hasPosteriorDonor=Object.hasOwn(bank,'posteriorDonor');const hasPrepared=Object.hasOwn(bank,'preparedMaterials');
 const hasClosedContact=Object.hasOwn(bank,'observedClosedContact');
 const hasMobileLabial=Object.hasOwn(bank,'observedMobileLabial');
 const hasCommissuralTissue=Object.hasOwn(bank,'commissuralTissue');
 const hasAttachment=layout.version===2&&Object.hasOwn(bank,'labialAttachment');
 const hasUpperCurve=layout.version===2&&Object.hasOwn(bank,'maxillaryCurve');
 exact(bank,['kind','version','layout','tileSize','xRange','oralDepth',...extra,...(hasLowerLipBend?['lowerLipBend']:[]),...(hasLowerLipThickness?['lowerLipThickness']:[]),...(hasObservedLipThickness?['observedLipThickness']:[]),...(hasUpperLipDrape?['upperLipDrape']:[]),...(hasUpperLipLift?['upperLipLift']:[]),...(hasUpperRegistration?['upperDentalRegistration']:[]),...(hasMandible?['mandibularPlane']:[]),...(hasUpperCurve?['maxillaryCurve']:[]),...(hasObservedOral?['observedOralCalibration']:[]),...(hasClosedContact?['observedClosedContact']:[]),...(hasMobileLabial?['observedMobileLabial']:[]),...(hasCommissuralTissue?['commissuralTissue']:[]),...(hasPosteriorDonor?['posteriorDonor']:[]),...(hasPrepared?['preparedMaterials']:[]),...(hasAttachment?['labialAttachment']:[]),'referenceRgbSha256','evidenceSha256','anchors']);
 for(const key of ['kind','version','layout','tileSize','oralDepth',...extra])need(bank[key]===layout[key],'Unsupported mouth bank layout');
 need(JSON.stringify(bank.xRange)===JSON.stringify(layout.xRange),'Unsupported mouth bank horizontal range');
 // A portrait-specific correction travels inside the v2 bank and is covered
 // by its atlas evidence hash. Absence uses the calibrated mouth path without an attachment.
 if(hasAttachment&&bank.labialAttachment?.kind===NATIVE_LABIAL_ATTACHMENT){
  const a=bank.labialAttachment;
  exact(a,['kind','sourceBox','entry','band','sourceRgbSha256','evidenceSha256','textureId','imageSha256']);
  need(Array.isArray(bank.anchors)&&a.textureId===bank.anchors.length*9&&hash(a.imageSha256)&&hash(a.evidenceSha256)&&a.sourceRgbSha256===bank.referenceRgbSha256,'Invalid native labial attachment lineage');
  point(a.sourceBox,4,768);point(a.entry,2,768);point(a.band,2,1);
  const [x0,y0,x1,y1]=a.sourceBox,[x,y]=a.entry;
  need(x0>=0&&y0>=0&&x0<x&&x<x1&&y0<y&&y<y1&&x1-x0<=64&&y1-y0<=64&&Math.abs(a.band[0])<.5&&a.band[1]>=0&&a.band[1]<=1,'Invalid native labial attachment extent');
  need(hasMobileLabial&&hasClosedContact&&isPhotographicOralScene(bank.preparedMaterials),'A native attachment requires an observed photographic lip scene');
 }else if(hasAttachment){const a=bank.labialAttachment;exact(a,['kind','points','radius','ballRadius','textureId','imageSha256','sourceBox']);need(a.textureId===bank.anchors.length*9&&hash(a.imageSha256),'Invalid attachment texture lineage');point(a.sourceBox,4,768);need(a.sourceBox[2]>a.sourceBox[0]&&a.sourceBox[3]>a.sourceBox[1],'Invalid attachment photo box');need(a.kind==='photographic-labial-attachment-v1','Unsupported labial attachment');need(Array.isArray(a.points)&&a.points.length===5,'Invalid attachment points');for(const p of a.points)point(p,2,.6);need(Number.isFinite(a.radius)&&a.radius>0&&a.radius<=.04&&Number.isFinite(a.ballRadius)&&a.ballRadius>=a.radius&&a.ballRadius<=.06,'Invalid attachment radius');}
 if(hasPrepared)validatePreparedOralMaterial(bank.preparedMaterials);
 if(hasMobileLabial)validateObservedMobileLabial(bank.observedMobileLabial,bank);
 const scene=isPhotographicOralScene(bank.preparedMaterials);
 if(hasCommissuralTissue){need(scene&&hasMobileLabial&&hasClosedContact,'Exterior tissue requires observed mobile lip geometry');validateCommissuralTissue(bank.commissuralTissue,bank);}
 const photographic=isPhotographicOralMaterial(bank.preparedMaterials)||scene;
 if(scene){
  need(layout.version===2&&bank.preparedMaterials.baseRgbSha256===bank.referenceRgbSha256,'Oral scene reference lineage mismatch');
  need(!hasPosteriorDonor,'Observed oral scene forbids a posterior donor');
 }
 if(hasLowerLipBend)lowerLipBend(bank.lowerLipBend);
 if(hasLowerLipThickness)lowerLipThickness(bank.lowerLipThickness);
 if(hasObservedLipThickness)validateObservedLipThickness(bank.observedLipThickness,bank);
 if(hasUpperLipDrape)lowerLipBend(bank.upperLipDrape,'symmetric-upper-lip-drape-v1');
 if(hasUpperLipLift)upperLipLift(bank.upperLipLift);
 need(hash(bank.referenceRgbSha256)&&hash(bank.evidenceSha256)&&bank.referenceRgbSha256===sources?.[0]?.rgbSha256,'Mouth bank reference lineage mismatch');
 need(Array.isArray(bank.anchors)&&bank.anchors.length>=1&&bank.anchors.length<=MOUTH_BANK_LIMITS.anchors,'Mouth bank anchor resource limit');
 if(hasMandible){
  const p=bank.mandibularPlane,profile=Object.hasOwn(p??{},'openingAttachmentY');exact(p,['kind','splitY','lowerY',...(profile?['openingAttachmentY']:[])]);
  need(p.kind==='shared-native-mandible-v1','Unsupported mouth bank mandibular plane');
  need([p.splitY,p.lowerY].every(v=>Number.isFinite(v)&&v>=layout.oralOrigin&&v<=layout.oralOrigin+layout.oralDepth)&&p.lowerY>=p.splitY+.005,'Invalid mouth bank mandibular partition');
  need(bank.anchors.every(a=>a?.oralPartition),'Shared mandible requires mouth bank partitions');
  if(profile){
   point(p.openingAttachmentY,3,1);
   need(p.openingAttachmentY.every((v,i,a)=>v>=p.splitY+.005&&v<=p.lowerY&&(i===0||v>=a[i-1]))&&p.openingAttachmentY[2]===p.lowerY,'Invalid mouth bank mandibular exposure');
  }
 }
 if(hasUpperCurve){
  const c=bank.maxillaryCurve;exact(c,['kind','gain']);
  need(hasMandible&&c.kind==='surface-projected-maxilla-v1'&&Number.isFinite(c.gain)&&c.gain>0&&c.gain<=1,'Invalid maxillary curve');
 }
 if(hasUpperRegistration){
  const r=bank.upperDentalRegistration,measuredRecess=Object.hasOwn(r,'recess'),measuredHeight=Object.hasOwn(r,'verticalAttachment');
  exact(r,['kind','sourceY','targetY',...(measuredRecess?['recess','recessEvidenceSha256']:[]),...(measuredHeight?['verticalAttachment']:[])]);
  if(measuredRecess)need(scene&&Number.isFinite(r.recess)&&r.recess>=0&&r.recess<=.12&&hash(r.recessEvidenceSha256),'Invalid measured maxillary recession');
  if(measuredHeight){
   const h=r.verticalAttachment;exact(h,['anchor','evidenceSha256']);
   need(scene&&bank.preparedMaterials.lowerLipRegistration&&hasClosedContact&&hasMobileLabial&&measuredRecess&&[1,3].includes(h.anchor)&&h.evidenceSha256===r.recessEvidenceSha256,
    'Vertical maxillary registration requires a bound native lateral attachment');
  }
  need(r.kind==='shared-upper-incisal-v1','Unsupported mouth bank upper dental registration');
  for(const key of ['sourceY','targetY']){point(r[key],bank.anchors.length,1);need(r[key].every(v=>v>=layout.oralOrigin&&v<=layout.oralOrigin+layout.oralDepth),'Invalid mouth bank upper dental datum');}
  need(bank.anchors.every(a=>a?.oralPartition),'Upper dental registration requires mouth bank partitions');
 }
 need(bank.anchors[0]?.index===0,'Frontal mouth bank anchor required');validateObservedOralCalibration(bank.observedOralCalibration,bank,openingResponse);if(hasClosedContact){need(scene,'Physical contact requires an observed oral scene');validateObservedClosedContact(bank.observedClosedContact,observedContactBindings(bank,bank.observedClosedContact?.coordinateFrame?.referenceCanthalFrame??[]));}if(hasPosteriorDonor){const p=bank.posteriorDonor;exact(p,['sourceAnchor','targetAnchor','sourceRgbSha256','targetRgbSha256']);need(Number.isInteger(p.sourceAnchor)&&p.sourceAnchor>=1&&p.sourceAnchor<bank.anchors.length&&p.targetAnchor===0&&hash(p.sourceRgbSha256)&&hash(p.targetRgbSha256),'Invalid posterior donor recipe');need(bank.anchors[p.sourceAnchor]?.nodes.find(n=>n.opening===1&&n.width===0)?.sourceRgbSha256===p.sourceRgbSha256&&bank.anchors[0]?.nodes.find(n=>n.opening===1&&n.width===0)?.sourceRgbSha256===p.targetRgbSha256,'Posterior donor photograph lineage differs');}
 let previous=-1;
 const ids=new Set();
 for(const anchor of bank.anchors){
  const hasPartition=layout.version===2&&anchor!=null&&Object.hasOwn(anchor,'oralPartition');
  exact(anchor,['index','referenceRgbSha256','evidenceSha256','reference','oralFallbackRgb',...(hasPartition?['oralPartition']:[]),'nodes']);
  need(Number.isInteger(anchor.index)&&anchor.index>previous&&anchor.index<5,'Mouth bank anchors must be unique and ordered');previous=anchor.index;
  need(hash(anchor.referenceRgbSha256)&&hash(anchor.evidenceSha256)&&anchor.referenceRgbSha256===sources[anchor.index]?.rgbSha256,'Mouth bank anchor lineage mismatch');
  point(anchor.oralFallbackRgb,3,1);need(anchor.oralFallbackRgb.every(v=>v>=0),'Invalid mouth bank oral fallback colour');
  // Optional v2 source measurements split the fixed maxillary material from
  // the mandibular material. Without them, the atlas uses a shared head registration.
  if(hasPartition){
   const p=anchor.oralPartition,hasCavity=Object.hasOwn(p??{},'cavityBand');exact(p,['splitY','lowerY',...(hasCavity?['cavityBand']:[])]);
   need([p.splitY,p.lowerY].every(v=>Number.isFinite(v)&&v>=layout.oralOrigin&&v<=layout.oralOrigin+layout.oralDepth)&&p.lowerY>=p.splitY+.005,'Invalid mouth bank oral partition');
   if(hasCavity){point(p.cavityBand,2,1);need(p.cavityBand[0]>=layout.oralOrigin&&p.cavityBand[1]<=layout.oralOrigin+layout.oralDepth&&p.cavityBand[1]>=p.cavityBand[0]+.005,'Invalid mouth bank cavity band');}
  }
  const r=anchor.reference;exact(r,['frame','inner8','inner20','outer20']);point(r.frame,4,768);
  const [cx,cy,fx,fy]=r.frame;need(cx>=0&&cy>=0&&cx<=768&&cy<=768&&fx>=8&&Math.hypot(fx,fy)<=256,'Invalid mouth bank reference frame');
  // The rig uses inner8 at every angle. Only the frontal dense contours define
  // the runtime material chart/projection. Other dense contours preserve raw
  // anatomical measurements: occlusion can turn a lip corner back in X, and
  // subpixel landmark noise can cross closed lips. Keep their fixed point
  // counts, finite coordinates and photo bounds without altering those values.
  contour(r.inner8,8,r.frame);contour(r.inner20,20,r.frame,anchor.index===0);contour(r.outer20,20,r.frame,anchor.index===0);
  need(Math.abs(r.inner8[0][0]+.5)<1e-8&&Math.abs(r.inner8[0][1])<1e-8&&Math.abs(r.inner8[4][0]-.5)<1e-8&&Math.abs(r.inner8[4][1])<1e-8,'Mouth bank reference corners must define its frame');
  need(Array.isArray(anchor.nodes)&&anchor.nodes.length===MOUTH_BANK_LIMITS.nodesPerAnchor,'Nine mouth bank nodes required');
  for(let index=0;index<anchor.nodes.length;index++){
   const node=anchor.nodes[index],hasLowerSource=layout.version===2&&Object.hasOwn(node??{},'lowerOralSourceRgbSha256'),hasCavitySource=layout.version===2&&Object.hasOwn(node??{},'cavitySourceRgbSha256'),hasMandibularSource=layout.version===2&&Object.hasOwn(node??{},'mandibularSourceRgbSha256');
   exact(node,['id','width','opening','imageSha256','sourceRgbSha256',...(hasLowerSource?['lowerOralSourceRgbSha256']:[]),...(hasCavitySource?['cavitySourceRgbSha256']:[]),...(hasMandibularSource?['mandibularSourceRgbSha256']:[])]);
   need(typeof node.id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(node.id)&&!ids.has(node.id),'Invalid or duplicate mouth bank node id');ids.add(node.id);
   need(node.width===[-1,0,1][Math.floor(index/3)]&&node.opening===[0,.5,1][index%3],'Mouth bank nodes must cover the canonical ordered grid');
   need(hash(node.imageSha256)&&hash(node.sourceRgbSha256),'Invalid mouth bank node lineage');
   // A separately observed mandibular material may share the existing oral
   // tile. Its source is explicit; lips and upper teeth retain their lineage.
   if(hasLowerSource)need(hasPartition&&index===5&&hash(node.lowerOralSourceRgbSha256),'Invalid mouth bank lower oral source');
   if(hasCavitySource)need(hasPartition&&anchor.oralPartition.cavityBand&&index===4&&hash(node.cavitySourceRgbSha256),'Invalid mouth bank cavity source');
   // Frontal node 8 has an otherwise unused oral band in v2. Its lip bands
   // retain sourceRgbSha256; a shared, rigid lower plane has separate lineage.
   if(hasMandibularSource)need(hasMandible&&anchor.index===0&&index===8&&hash(node.mandibularSourceRgbSha256),'Invalid mouth bank mandibular source');
   if(!photographic&&hasMandible&&anchor.index===0&&index===8)need(hasMandibularSource,'Missing mouth bank mandibular source');
   if(!photographic&&index===4&&anchor.oralPartition?.cavityBand)need(hasCavitySource,'Missing mouth bank cavity source');
   if(photographic)need(!hasLowerSource&&!hasCavitySource&&!hasMandibularSource,'Whole photographic observations forbid substituted oral regions');
   if(index===3)need(node.sourceRgbSha256===anchor.referenceRgbSha256,'Mouth bank neutral node must preserve the reference photograph');
  }
 }
 if(photographic&&!scene){
  const material=bank.preparedMaterials,nodes=bank.anchors.flatMap(a=>a.nodes);
  need(layout.version===2&&material.baseRgbSha256===bank.referenceRgbSha256,'Photographic oral reference lineage mismatch');
  need(!hasPosteriorDonor,'Photographic oral observations forbid a posterior donor');
  const observations=new Map(material.observations.map(row=>[row.tile,row]));
  const extras=new Map((material.articulators?.observations??[]).map(row=>[row.tile,row]));
  for(const [tile,node] of nodes.entries()){
   const observation=observations.get(tile);
   if(extras.has(tile)){
    need(node.opening===0&&observation,'Extra photographic interior must use an existing closed lip slot');
   }else{
    need((node.opening>0)===Boolean(observation),'Every open photographic node needs its acquired interior');
   }
   if(observation&&!extras.has(tile)){
    const anchor=bank.anchors[Math.floor(tile/MOUTH_BANK_LIMITS.nodesPerAnchor)];
    const angular=[[0,0],[-1,0],[0,-1],[1,0],[0,1]][anchor.index];
    need(observation.sourceRgbSha256===node.sourceRgbSha256&&observation.pose[0]===angular[0]&&observation.pose[1]===angular[1]&&observation.pose[2]===node.width&&observation.pose[3]===node.opening,'Photographic oral node lineage or articulation differs');
   }
  }
  need(material.observations.every(row=>row.tile<nodes.length),'Photographic oral tile outside this bank');
 }
 return {tiles:bank.anchors.length*MOUTH_BANK_LIMITS.nodesPerAnchor+(hasAttachment?1:0)};
}

/** A declared image hash cannot authorize an unrelated mouth frame. The exact
 * Q14-derived native frame and inner contour are already embedded in the rig.
 */
export function validateMouthBankRig(bank,rig){
 const plan=compileLocalFeatures(rig);
 for(const anchor of bank.anchors){
  const feature=plan.routes.get(anchor.index+':jawOpen')?.features[0];
  need(feature&&feature.frames[0].every((value,i)=>value===anchor.reference.frame[i]),'Mouth bank frame differs from native expression rig');
  need(feature.points[0].every((point,i)=>point.every((value,j)=>value===anchor.reference.inner8[i][j])),'Mouth bank inner contour differs from native expression rig');
 }
}
