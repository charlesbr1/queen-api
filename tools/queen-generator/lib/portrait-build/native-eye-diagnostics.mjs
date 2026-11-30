/** Descriptive screen-space cues from existing Vision landmarks. Head pose,
 * occlusion and detector errors affect these values. They are not calibrated
 * gaze angles or acceptance criteria, and never change photograph selection. */
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const mean=ps=>ps.reduce((a,p)=>[a[0]+p[0]/ps.length,a[1]+p[1]/ps.length],[0,0]);
function eye(regions,side){
 const contour=regions?.[side+'Eye'],pupils=regions?.[side+'Pupil'];
 if(!Array.isArray(contour)||contour.length!==6||!contour.every(point))return {side,status:'unavailable',reason:'eye-contour-unavailable'};
 const a=contour[0],b=contour[3],midpoint=mean([a,b]);let axis=[b[0]-a[0],b[1]-a[1]];
 if(axis[0]<0||axis[0]===0&&axis[1]<0)axis=axis.map(n=>-n);
 const span=Math.hypot(...axis);
 if(span<4)return {side,status:'unavailable',reason:'eye-corners-degenerate'};
 const geometry={side,midpoint,span};
 if(!Array.isArray(pupils)||pupils.length!==1||!pupils.every(point))return {...geometry,status:'unavailable',reason:'single-pupil-unavailable'};
 const d=[pupils[0][0]-midpoint[0],pupils[0][1]-midpoint[1]],u=axis.map(n=>n/span);
 return {...geometry,status:'available',pupilAlongEyeWidths:(d[0]*u[0]+d[1]*u[1])/span,pupilDownEyeWidths:(-d[0]*u[1]+d[1]*u[0])/span};
}
function cues(vision){
 const eyes=['left','right'].map(side=>eye(vision?.regions,side)),size=vision?.imageSize;
 const validSize=Array.isArray(size)&&size.length===2&&size.every(n=>Number.isFinite(n)&&n>0);
 let framing={status:'unavailable',reason:validSize?'eye-corners-unavailable':'image-size-unavailable'};
 if(validSize&&eyes.every(e=>e.midpoint)){
  const [a,b]=eyes.map(e=>e.midpoint),distance=Math.hypot(b[0]-a[0],b[1]-a[1]),midpoint=mean([a,b]);
  if(distance>=4)framing={status:'available',eyeSeparationOverImageWidth:distance/size[0],eyeMidpointOverImage:[midpoint[0]/size[0],midpoint[1]/size[1]]};
  else framing={status:'unavailable',reason:'eye-separation-degenerate'};
 }
 return {eyes:eyes.map(({midpoint,span,...e})=>e),framing};
}
export function nativeEyeDiagnostics(view,reference){
 const original=cues(reference),candidate=cues(view),pupilChanges=[];
 for(let i=0;i<2;i++){
  const a=original.eyes[i],b=candidate.eyes[i];
  if(a.status==='available'&&b.status==='available')pupilChanges.push({side:b.side,alongEyeWidths:b.pupilAlongEyeWidths-a.pupilAlongEyeWidths,downEyeWidths:b.pupilDownEyeWidths-a.pupilDownEyeWidths});
 }
 const available=original.framing.status==='available'&&candidate.framing.status==='available';
 return {schema:'queen.native-eye-diagnostics.v1',original,candidate,pupilChanges,
  relativeEyeSeparation:available?candidate.framing.eyeSeparationOverImageWidth/original.framing.eyeSeparationOverImageWidth:null,
  calibratedGazeAngles:false,usedForSelection:false,visualAccepted:false};
}
