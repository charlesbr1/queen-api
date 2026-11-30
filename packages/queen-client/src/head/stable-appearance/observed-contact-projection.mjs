import {compileObservedClosedContact,closedContactApertureIncrease,roundContourPreservingAperture,physicalContactBounds,preparePhysicalContactBounds} from './observed-closed-contact.mjs';
import {preparePhotographicAperture,usesPoseRelativeOralCentre} from './observed-oral-calibration.mjs';
import {fromFeaturePoint,toFeaturePoint} from '../nodal2d/local-features.mjs';
import {pchipSlopes,pchipSample} from './mouth-bank-lower-lip.mjs';
import {localC1Sample} from './local-c1.mjs';

const need=(v,m)=>{if(!v)throw new RangeError(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
export function observedContactBindings(bank,referenceCanthalFrame){
 need(usesPoseRelativeOralCentre(bank?.observedOralCalibration),'Physical contact requires common canthal calibration');
 return {referenceRgbSha256:bank.referenceRgbSha256,referenceFrame:bank.anchors[0].reference.frame,
  referenceCanthalFrame:Array.from(referenceCanthalFrame),sourceBindings:bank.observedOralCalibration.sourceBindings.filter(r=>r.opening===0)};
}
export function compileBankObservedContact(bank,referenceCanthalFrame){
 return bank?.observedClosedContact?compileObservedClosedContact(bank.observedClosedContact,observedContactBindings(bank,referenceCanthalFrame)):null;
}

// A rendered frame projects the same physical contact for the mandible and
// the display. Only this scalar photo inverse is independent of their pose.
// Include all nine source values in the exact key: mutable callers cannot
// reuse a phase after changing calibration. Two entries retain width-zero and
// expressive requests without accumulating animation history.
const photoPhaseCache=new WeakMap();

/** Material phase uses the same physical increment as the live aperture,
 * including its measured first-positive-anchor join. No texture is stretched. */
export function contactPhotoOpening(profile,opening,width){
 need(usesPoseRelativeOralCentre(profile),'Physical contact requires common canthal calibration');
 const desired=closedContactApertureIncrease(opening,width);
 if(opening<=0)return opening;
 const rows=profile.increasesIOD;
 const key=Array.isArray(rows)&&rows.length===3&&rows.every(r=>Array.isArray(r)&&r.length===3)?[opening,width,...rows[0],...rows[1],...rows[2]]:null;
 const entries=key?photoPhaseCache.get(profile):null;
 const hit=entries?.find(e=>key.every((v,i)=>Object.is(v,e.key[i])));
 if(hit)return hit.phase;
 const sample=preparePhotographicAperture(rows,width);
 need(desired<=sample(1)+1e-12,'Physical aperture exceeds measured photograph coverage');
 let lo=0,hi=1;
 for(let i=0;i<48;i++){const m=(lo+hi)/2;if(sample(m)<desired)lo=m;else hi=m;}
 const phase=(lo+hi)/2;
 if(key){const next=entries??[];next.unshift({key,phase});if(next.length>2)next.pop();photoPhaseCache.set(profile,next);}
 return phase;
}

/** Evaluate a single physical seam. Its paired branch is the SAME value;
 * reversing PCHIP arithmetic must never create a numerical cavity at contact. */
export function observedContactBounds(contour,x,contact=false){
 if(!contact)return physicalContactBounds(contour,x);
 const xs=Array.from({length:5},(_,k)=>contour[k*2]),ys=Array.from({length:5},(_,k)=>contour[k*2+1]);
 need(finite(x)&&x>=xs[0]&&x<=xs[4],'Unobservable closed-contact contour');
 const y=pchipSample(xs,ys,pchipSlopes(xs,ys),x);return[y,y];
}

/** Prepare the same physical seam once while a projection samples its fixed
 * pose. Owned arrays prevent a caller's later contour mutation from leaking. */
export function prepareObservedContactBounds(contour,contact=false){
 if(!contact)return preparePhysicalContactBounds(contour);
 need(contour?.length===16&&Array.from(contour).every(v=>finite(v)&&Math.abs(v)<=4),'Invalid physical aperture bounds');
 const xs=Array.from({length:5},(_,k)=>contour[k*2]),ys=Array.from({length:5},(_,k)=>contour[k*2+1]);
 need(xs.every((v,i)=>i===0||v>xs[i-1]),'Unobservable closed-contact contour');
 const slopes=pchipSlopes(xs,ys);
 const into=(x,out)=>{need(finite(x)&&x>=xs[0]&&x<=xs[4],'Unobservable closed-contact contour');const y=pchipSample(xs,ys,slopes,x);out[0]=y;out[1]=y;return out;};
 const sample=x=>into(x,[0,0]);Object.defineProperty(sample,'into',{value:into});return sample;
}

/** Resolved shape of the retained first positive V1 anchor on the CURRENT
 * posed closed datum. Used only when a smaller positive increment is lost by
 * the old pair of Float32 edges. It supplies a shape, never a minimum gap. */
export function projectFirstPositiveContact(contact,{profile,width,referenceInner8,referenceOpen8,referenceIOD,target,rest,projectNeutralSpeechPoint,rotateOralVector}){
 const frame=contact.referenceFrame,length=Math.hypot(frame[2],frame[3]),nativeGap=(referenceOpen8[6][1]-referenceOpen8[2][1])-(referenceInner8[6][1]-referenceInner8[2][1]),gain=closedContactApertureIncrease(.1,width)*referenceIOD/length/nativeGap,live=new Float32Array(16);
 need(finite(gain)&&gain>0&&gain<=1,'First positive source is outside the retained native rig');
 for(let k=0;k<8;k++){
  const d=referenceOpen8[k].map((v,i)=>(v-referenceInner8[k][i])*gain),vector=rotateOralVector([d[0]*frame[2]-d[1]*frame[3],d[1]*frame[2]+d[0]*frame[3],0]),den=target[2]*target[2]+target[3]*target[3];
  live[k*2]=rest[k*2]+(vector[0]*target[2]+vector[1]*target[3])/den;live[k*2+1]=rest[k*2+1]+(vector[1]*target[2]-vector[0]*target[3])/den;
 }
 return projectObservedContact(contact,{profile,opening:.1,width,referenceInner8,target,rest,live,projectNeutralSpeechPoint,rotateOralVector}).contour;
}

/** Reference material coordinates remain untouched. The photographed contact
 * is placed on the closed articulation surface in the CURRENT pose (including
 * its real negative seal compression; positive opening removed). Width
 * displacements and opening displacements are anatomical tangent vectors;
 * the surface's articulation origin is not applied a second time.
 *
 * The five retained reference abscissae sample the native contact trace. This
 * is the same bounded eight-point representation as the live renderer, not a
 * claim that its PCHIP exactly reproduces every dense annotation point. */
export function projectObservedContact(contact,{profile,opening,width,referenceInner8,target,rest,live,projectNeutralSpeechPoint,rotateOralVector}){
 need(contact&&usesPoseRelativeOralCentre(profile)&&referenceInner8?.length===8&&target?.length===4&&rest?.length===16&&live?.length===16,'Invalid physical contact projection');
 need(Array.from(referenceInner8).every(p=>p?.length===2&&Array.from(p).every(finite))&&profile.centreRegistration?.centresHeadY?.length===3&&Array.from(profile.centreRegistration.centresHeadY).every(row=>row?.length===3&&Array.from(row).every(v=>finite(v)&&Math.abs(v)<=4)),'Invalid physical contact source geometry');
 need([...target,...rest,...live].every(finite)&&typeof projectNeutralSpeechPoint==='function'&&typeof rotateOralVector==='function','Invalid physical contact projection coordinates');
 const frame=contact.referenceFrame,closed=new Float32Array(16),neutralClosed=new Float32Array(16),referenceContact=new Float32Array(16);
 for(let k=0;k<5;k++){
  const u=referenceInner8[k][0],d=contact.sample({width:0,u}),w=contact.sample({width,u});
  referenceContact.set(d,k*2);if(k>0&&k<4)referenceContact.set(d,(8-k)*2);
  const origin=projectNeutralSpeechPoint(fromFeaturePoint(d,frame)),dx=w[0]-d[0],dy=w[1]-d[1];
  const vector=rotateOralVector([dx*frame[2]-dy*frame[3],dx*frame[3]+dy*frame[2],0]);
  need(origin?.length===2&&vector?.length===2&&[...origin,...vector].every(finite),'Invalid posed physical seam');
  const p=toFeaturePoint(origin.map((v,i)=>v+vector[i]),target);
  const neutral=toFeaturePoint(origin,target);neutralClosed.set(neutral,k*2);if(k>0&&k<4)neutralClosed.set(neutral,(8-k)*2);
  closed.set(p,k*2);if(k>0&&k<4)closed.set(p,(8-k)*2);
 }
 const atContact=opening<=0,input=Array.from(closed,(v,i)=>v+(atContact?0:live[i]-rest[i]));
 const rounded=roundContourPreservingAperture(input,{opening,width,contact:atContact});
 const phase=Math.max(0,contactPhotoOpening(profile,opening,width));
 // Open photographic centres are measured relative to this SAME closed
 // datum at each source width. At phase zero all three residuals are zero,
 // so no older Vision gap/closed-centre table can displace the contact.
 const residuals=profile.centreRegistration.centresHeadY.map((row,i)=>{
  const y0=contact.sample({width:i-1,u:0})[1];
  return localC1Sample([0,.5,1],[0,row[1]-y0,row[2]-y0],phase,.04,true);
 });
 const sourceDeltaHeadY=localC1Sample([-1,0,1],residuals,width,.08);
 const closedCentre=observedContactBounds(closed,0,true)[0],closedScreen=fromFeaturePoint([0,closedCentre],target);
 const displacement=rotateOralVector([-sourceDeltaHeadY*frame[3],sourceDeltaHeadY*frame[2],0]);
 const targetScreen=closedScreen.map((v,i)=>v+displacement[i]),targetLocal=toFeaturePoint(targetScreen,target)[1];
 const before=observedContactBounds(rounded.contour,0,rounded.contact),preShiftCentreLocal=(before[0]+before[1])/2;
 const centreShift=atContact?0:targetLocal-preShiftCentreLocal;
 need(finite(centreShift)&&Math.abs(centreShift)<=2,'Unresolved physical contact centre');
 return {contour:rounded.contour,closedContour:closed,neutralClosedContour:neutralClosed,referenceContactContour:referenceContact,referenceContactCentre:observedContactBounds(referenceContact,0,true)[0],contact:rounded.contact,quantizedContact:rounded.quantizedContact??false,centreShift,phase,sourceDeltaHeadY,
  closedCentre,targetScreen,targetLocal,preShiftCentreLocal,beforeGap:rounded.beforeGap,afterGap:rounded.afterGap,roundingGain:rounded.roundingGain};
}
