import {seoCalibratedRegistration} from './seo-runtime-identity.mjs';
import {observedControlForAngles} from './angular-controls.mjs';

/** Align observed maxillary materials before blending their photographic RGB.
 * Without registration, the upper teeth retain their source coordinates.
 */
export function upperDentalShifts(registration,nodes,out=new Float32Array(6),targetOverride){
 out.fill(0);
 if(!registration)return out;
 const target=targetOverride??nodes.reduce((sum,node)=>sum+registration.targetY[Math.floor(node.layer/9)]*node.weight,0);
 nodes.forEach((node,i)=>{out[i]=registration.sourceY[Math.floor(node.layer/9)]-target;});
 return out;
}

/** Keep the maxillary datum independent of lateral photograph selection.
 * A yaw changes the head projection and lip occlusion, not the vertical
 * attachment of the upper tooth row. Keep the measured pitch calibration
 * (including the reduced exposure looking up) at yaw zero.
 */
export function upperDentalTargetAtPitch(registration,anchors,calibration,pitch){
 registration=seoCalibratedRegistration(registration);
 if(!registration)return undefined;
 const c=observedControlForAngles({yaw:0,pitch},calibration,{independentAxes:true});
 for(const ids of calibration.triangles){
  const [a,b,d]=ids.map(i=>calibration.controlNodes[i]);
  const ax=b[0]-a[0],ay=b[1]-a[1],bx=d[0]-a[0],by=d[1]-a[1],dx=c.yaw-a[0],dy=c.pitch-a[1],det=ax*by-ay*bx;
  const v=(dx*by-dy*bx)/det,w=(ax*dy-ay*dx)/det,weights=[1-v-w,v,w];
  if(Math.min(...weights)<-1e-7)continue;
  let target=0,total=0;
  for(let i=0;i<3;i++){
   const index=anchors.findIndex(a=>a.index===ids[i]),weight=Math.max(0,weights[i]);
   target+=registration.targetY[Math.max(0,index)]*weight;total+=weight;
  }
  return target/total;
 }
 throw new RangeError('Unobservable upper dental pitch datum');
}
