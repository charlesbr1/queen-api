import {fromFeaturePoint,toFeaturePoint} from '../nodal2d/local-features.mjs';

/** One common rigid photographic chart for every oral view, plate, partition,
 * tongue and contact probe. Acquired angular photographs already contain their
 * optical pose. Blend their canthal chart with the retained frontal projection
 * using the actual angular mass; source view angles never become engine poses.
 * No photo alpha, incisal coordinate or independent tooth displacement enters.
 */
export function canthalOralChart({referenceFrame,referenceCanthalFrame,currentCanthalFrame,baseline,angularMass}){
 const finite=v=>typeof v==='number'&&Number.isFinite(v),need=(v,m)=>{if(!v)throw new RangeError(m);};
 need(finite(angularMass)&&angularMass>=0&&angularMass<=1+Number.EPSILON*4&&baseline?.x?.length===3&&baseline?.y?.length===3&&[...baseline.x,...baseline.y].every(finite),'Invalid canthal oral projection mass');
 if(angularMass===0)return {chart:baseline,diagnostic:null};
 need([referenceFrame,referenceCanthalFrame,currentCanthalFrame].every(f=>f?.length===4&&Array.from(f).every(finite)&&Math.hypot(...f.slice(2))>1),'Measured oral canthal frames required');
 const point=p=>toFeaturePoint(fromFeaturePoint(toFeaturePoint(p,currentCanthalFrame),referenceCanthalFrame),referenceFrame),a=point([0,0]),b=point([1,0]),c=point([0,1]);
 const observed={x:[b[0]-a[0],c[0]-a[0],a[0]],y:[b[1]-a[1],c[1]-a[1],a[1]]},chart=Object.fromEntries(['x','y'].map(axis=>[axis,observed[axis].map((v,i)=>baseline[axis][i]+angularMass*(v-baseline[axis][i]))]));
 const determinant=chart.x[0]*chart.y[1]-chart.x[1]*chart.y[0];
 need([...chart.x,...chart.y].every(finite)&&determinant>0,'Canthal oral chart folds or overflows');
 return {chart,diagnostic:{kind:'shared-canthal-oral-chart-v1',angularMass,determinant,baseline:{x:Array.from(baseline.x),y:Array.from(baseline.y)},observed,independentToothShift:false,alphaChanged:false,anatomyAccepted:false}};
}
