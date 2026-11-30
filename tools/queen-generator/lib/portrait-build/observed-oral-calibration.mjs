import {validateObservedOralCalibration} from '../../../../packages/queen-client/src/head/stable-appearance/observed-oral-calibration.mjs';
import {innerBoundsPchip} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
export function applyObservedOralCalibration(metadata,rows,recipe){
 if(recipe==null)return null;
 if(recipe.kind!=='observed-oral-calibration-recipe-v1'||recipe.referenceRgbSha256!==metadata.anchors[0].referenceRgbSha256||!Array.isArray(recipe.sourceBindings)||recipe.sourceBindings.length!==9)throw Error('Unbound observed oral calibration recipe');
 for(const b of recipe.sourceBindings){const row=rows.find(r=>r.width===b.width&&r.opening===b.opening);if(!row||row.rgb.sha256!==b.sourceRgbSha256)throw Error('Observed oral recipe photograph differs');}
 const data=deriveObservedOralCalibration(metadata,rows);
 const registration=metadata.upperDentalRegistration,delta=registration.sourceY[0]-registration.targetY[0];registration.targetY=registration.targetY.map(v=>v+delta);metadata.observedOralCalibration=data;if(recipe.posteriorDonor)metadata.posteriorDonor=structuredClone(recipe.posteriorDonor);return{sourceBindings:recipe.sourceBindings,datumShift:delta,photoOpeningAndCentre:true};
}

/** Derive the existing reader contract directly from the nine qualified native
 * lip observations. No review weight, donor teeth or reference archive enters
 * this calibration. The reader validator enforces monotonicity and lineage.
 */
export function deriveObservedOralCalibration(metadata,rows){
 const referenceRgbSha256=metadata.anchors[0].referenceRgbSha256;
 const reference=rows.filter(r=>r.reference);
 if(reference.length!==1||reference[0].width!==0||reference[0].opening!==0||reference[0].rgb.sha256!==referenceRgbSha256)throw Error('One bound neutral lip reference required');
 const sourceBindings=[];
 for(const width of [-1,0,1])for(const opening of [0,.5,1]){
  const found=rows.filter(r=>r.width===width&&r.opening===opening);
  if(found.length!==1)throw Error('Nine unique lip observations required');
  sourceBindings.push({width,opening,sourceRgbSha256:found[0].rgb.sha256});
 }
 const data={kind:'observed-oral-calibration-v1',referenceRgbSha256:referenceRgbSha256,sourceBindings:sourceBindings,increasesIOD:[],centresIOD:[]};
 for(const width of[-1,0,1]){const rs=[0,.5,1].map(opening=>rows.find(r=>r.width===width&&r.opening===opening));const gaps=[],centres=[];
 for(const r of rs){const iod=Math.hypot(...commonCanthalFrame(r.landmarks).slice(2));if(!(iod>50&&iod<500))throw Error('Unobservable native oral frame');gaps.push(r.mouth.centralOpeningPx/iod);const q=r.mouth.innerPatch8.local;centres.push((q[2][1]+q[6][1])/2*Math.hypot(r.mouth.frame[2],r.mouth.frame[3])/iod);}
 // Aperture is the increase over this subject's own closed photograph.
 const closed=rs[0].mouth.centralOpeningPx;data.increasesIOD.push(rs.map((r,i)=>i?(r.mouth.centralOpeningPx-closed)/Math.hypot(...commonCanthalFrame(r.landmarks).slice(2)):0));data.centresIOD.push(centres.map(v=>v-centres[0]));}
 data.oUpperContours=[0,.5,1].map(opening=>{const row=rows.find(r=>r.width===-1&&r.opening===opening),points=row.mouth.innerPatch8.local,b=innerBoundsPchip(points,0),centre=(b[0]+b[1])/2,iod=Math.hypot(...commonCanthalFrame(row.landmarks).slice(2)),scale=Math.hypot(row.mouth.frame[2],row.mouth.frame[3])/iod,x=[0,.1,.2,.3,.4,.45,.5];return{opening,sourceRgbSha256:row.rgb.sha256,x,upperHalfIOD:x.map(q=>Math.max(0,centre-(innerBoundsPchip(points,q)[0]+innerBoundsPchip(points,-q)[0])/2)*scale)};});

 validateObservedOralCalibration(data,{referenceRgbSha256,anchors:[{nodes:sourceBindings}]});
 return data;
}
