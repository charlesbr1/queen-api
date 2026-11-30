import {localC1Sample} from './local-c1.mjs';
import {innerBoundsPchip} from './mouth-bank-head-chart.mjs';
import {featureFrame,fromFeaturePoint,toFeaturePoint} from '../nodal2d/local-features.mjs';

export const POSE_RELATIVE_ORAL_CENTRE='canthal-pose-relative-oral-centres-v1';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const need=(value,message)=>{if(!value)throw Error(message);};
export function validatePoseRelativeOralCentre(data,referenceFrame){
 const keys=['kind','coordinateFrameKind','referenceFrame','centresHeadY'];
 need(data&&Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k))&&data.kind===POSE_RELATIVE_ORAL_CENTRE&&data.coordinateFrameKind==='canthi-registered-mouth-chart-v1','Invalid pose-relative oral centre contract');
 need(Array.isArray(data.referenceFrame)&&data.referenceFrame.length===4&&Array.from(data.referenceFrame).every(v=>finite(v)&&Math.abs(v)<=1536)&&Math.hypot(...data.referenceFrame.slice(2))>1,'Invalid oral centre reference frame');
 need(Array.isArray(data.centresHeadY)&&data.centresHeadY.length===3&&Array.from(data.centresHeadY).every(row=>Array.isArray(row)&&row.length===3&&Array.from(row).every(v=>finite(v)&&Math.abs(v)<=4)),'Invalid measured oral centres');
 if(referenceFrame!==undefined)need(referenceFrame?.length===4&&Array.from(referenceFrame).every((v,i)=>finite(v)&&v===data.referenceFrame[i]),'Oral centre reference frame differs');
 return data;
}

/** Photographic displacement from D is transported from the actual neutral
 * articulation surface in the current pose. Only articulation is compensated;
 * yaw/pitch/roll/brow movement is retained. Both aperture edges receive the same
 * centre shift, without altering measured gap or any dental material. */
export function projectPoseRelativeOralCentre(data,{photoOpening,width,referenceFrame,referenceInner8,target,live,projectNeutralSpeechPoint,rotateOralVector}){
 validatePoseRelativeOralCentre(data,referenceFrame);
 need(finite(photoOpening)&&photoOpening>=-.160001&&photoOpening<=1&&finite(width)&&Math.abs(width)<=1,'Invalid oral centre command');
 need(Array.isArray(referenceInner8)&&referenceInner8.length===8&&Array.from(referenceInner8).every(p=>p?.length===2&&Array.from(p).every(finite))&&target?.length===4&&Array.from(target).every(finite)&&live?.length===16&&Array.from(live).every(finite),'Invalid oral centre projection input');
 need(typeof projectNeutralSpeechPoint==='function'&&typeof rotateOralVector==='function','Current-pose neutral projection required');
 const phase=Math.max(0,photoOpening),sourceY=localC1Sample([-1,0,1],data.centresHeadY.map(row=>localC1Sample([0,.5,1],row,phase,.04,true)),width,.08),sourceDeltaHeadY=sourceY-data.centresHeadY[1][0];
 const neutralPoints=referenceInner8.map(p=>projectNeutralSpeechPoint(fromFeaturePoint(p,referenceFrame)));
 need(neutralPoints.every(p=>p?.length===2&&Array.from(p).every(finite)),'Invalid neutral speech projection');
 const neutralFrame=featureFrame([neutralPoints[0],neutralPoints[4]],0,1);
 need(Math.hypot(...neutralFrame.slice(2))>1e-6,'Collapsed neutral mouth frame');
 const neutralContour=neutralPoints.map(p=>toFeaturePoint(p,neutralFrame)),neutralBounds=innerBoundsPchip(neutralContour,0),neutralScreen=fromFeaturePoint([0,(neutralBounds[0]+neutralBounds[1])/2],neutralFrame);
 const posedDisplacement=rotateOralVector([-sourceDeltaHeadY*referenceFrame[3],sourceDeltaHeadY*referenceFrame[2],0]);
 need(posedDisplacement?.length===2&&Array.from(posedDisplacement).every(finite),'Invalid anatomical tangent transport');
 const targetScreen=neutralScreen.map((v,i)=>v+posedDisplacement[i]),targetLocal=toFeaturePoint(targetScreen,target)[1],bounds=innerBoundsPchip(live,0),preShiftCentreLocal=(bounds[0]+bounds[1])/2,centreShift=targetLocal-preShiftCentreLocal;
 need(finite(centreShift)&&Math.abs(centreShift)<=2,'Unresolved measured centre projection');
 return{centreShift,phase,sourceY,sourceDeltaHeadY,neutralFrame:Array.from(neutralFrame),neutralScreen,posedDisplacement:Array.from(posedDisplacement),targetScreen,targetLocal,preShiftCentreLocal};
}
