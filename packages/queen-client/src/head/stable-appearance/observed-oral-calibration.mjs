export function usesNativeNarrowAperture(data,width){return data?.kind==='observed-narrow-oral-calibration-v2'&&width<0;}
import {pchipSlopes,pchipSample} from './mouth-bank-lower-lip.mjs';
import {innerBoundsPchip} from './mouth-bank-head-chart.mjs';
import {lipProfileContourDomain,symmetricLipProfileBounds} from './lip-profile-domain.mjs';
import {speechORoundingWeight,speechRoundingWeight} from './speech-rounding.mjs';
import {speechApertureIncrease,speechApertureOpeningDerivative,SPEECH_APERTURE_SOURCE_SHA256} from './speech-aperture.mjs';
import {localC1Sample,prepareLocalC1Sampler} from './local-c1.mjs';
import {validatePoseRelativeOralCentre} from './pose-relative-oral-centre.mjs';
import {validateSpeechOpeningResponse} from './speech-opening-response.mjs';

export const READER_ORAL_CALIBRATION='reader-aperture-oral-calibration-v3';
export const CANTHAL_READER_ORAL_CALIBRATION='canthal-reader-oral-calibration-v4';
export function usesPoseRelativeOralCentre(data){return data?.kind===CANTHAL_READER_ORAL_CALIBRATION;}
export function usesReaderAperture(data){return data?.kind===READER_ORAL_CALIBRATION||usesPoseRelativeOralCentre(data);}

/** Photographs measure material coverage; they do not redefine speech controls.
 * Invert their measured aperture with a bounded search. Never stretch a deficient
 * observation to manufacture support. Existing v1/v2 archives retain their exact
 * interpretation. Canthal v4 centres are measured in the common head chart and
 * projected relative to the neutral articulation of the current head pose. */
export function observedPhotoOpening(data,opening,width){
 if(!usesReaderAperture(data))return opening;
 const desired=speechApertureIncrease(opening,width)-speechApertureIncrease(0,width);
 if(opening<=0)return opening;
 const sample=preparePhotographicAperture(data.increasesIOD,width);
 const maximum=sample(1);
 if(desired>maximum+1e-12)throw Error('Reader aperture exceeds measured photograph coverage');
 let lo=0,hi=1;
 for(let i=0;i<48;i++){const middle=(lo+hi)/2;if(sample(middle)<desired)lo=middle;else hi=middle;}
 return (lo+hi)/2;
}

/** The measured photographic grid, independently of reader amplitude policy.
 * A single inverse search holds width and all three source curves fixed. */
export function preparePhotographicAperture(increasesIOD,width){
 if(!Number.isFinite(width)||Math.abs(width)>1)throw Error('Invalid calibrated oral request');
 const rows=increasesIOD.map(row=>prepareLocalC1Sampler([0,.5,1],row,.04,true));
 return opening=>{
  if(!Number.isFinite(opening)||opening<-.160001||opening>1)throw Error('Invalid calibrated oral request');
  return localC1Sample([-1,0,1],rows.map(sample=>sample(opening)),width,.08);
 };
}

// Retain both endpoint velocities without letting a shallow native plateau
// make the short Hermite join overshoot. Blend towards monotone rational
// Hermite before the cubic leaves its sufficient monotonicity bound; the
// blend itself is smooth across widths and retains both endpoint slopes.
function restJoin(x,h,y0,y1,m0,m1){
 const t=x/h,a=2*(y0-y1)+h*(m0+m1),b=3*(y1-y0)-h*(2*m0+m1),c=h*m0;
 const secant=(y1-y0)/h;
 if(secant<=0)return y0;
 const cubic=y0+((a*t+b)*t+c)*t,norm=(m0*m0+m1*m1)/(secant*secant);
 if(norm<=8)return cubic;
 const u=t*(1-t),rational=y0+(y1-y0)*(secant*t*t+m0*u)/(secant+(m0+m1-2*secant)*u);
 const blend=Math.min(1,norm-8),weight=blend*blend*(3-2*blend);
 return cubic*(1-weight)+rational*weight;
}
export function observedAperture(data,opening,width){
 if(!data||usesReaderAperture(data)||(data.kind==='observed-narrow-oral-calibration-v2'&&width>=0))return speechApertureIncrease(opening,width);
 if(!Number.isFinite(opening)||opening<-.160001||opening>1||!Number.isFinite(width)||Math.abs(width)>1)throw Error('Invalid calibrated oral request');
 const sample=row=>localC1Sample([0,.5,1],row,opening,.04,true);
 const native=localC1Sample([-1,0,1],data.increasesIOD.map(sample),width,.08);
 if(data.kind==='observed-narrow-oral-calibration-v2'){
  if(opening<=0||opening===1)return speechApertureIncrease(opening,width);
  const endpoint=localC1Sample([-1,0,1],data.increasesIOD.map(row=>row[2]),width,.08);
  if(!(endpoint>0))throw Error('Unobservable native narrow aperture endpoint');
  const gain=speechRoundingWeight(width);
  const rest=speechApertureIncrease(0,width);
  const scale=(speechApertureIncrease(1,width)-rest)/endpoint;
  if(opening<.04){
   const h=.04,nativeEnd=localC1Sample([-1,0,1],data.increasesIOD.map(row=>row[1]*2*h),width,.08);
   const end=speechApertureIncrease(h,width)*(1-gain)+(rest+scale*nativeEnd)*gain;
   const endSlope=speechApertureOpeningDerivative(h,width)*(1-gain)+scale*nativeEnd/h*gain;
   return restJoin(opening,h,rest,end,speechApertureOpeningDerivative(0,width),endSlope);
  }
  return speechApertureIncrease(opening,width)*(1-gain)+(rest+scale*native)*gain;
 }
 return native;
}
export function observedBasisOpening(data,opening,width){if(!data||usesReaderAperture(data)||opening<=0||(data.kind==='observed-narrow-oral-calibration-v2'&&width>=0))return opening;if(data.kind==='observed-narrow-oral-calibration-v2'&&opening===1)return opening;const desired=observedAperture(data,opening,width);let lo=0,hi=1;for(let i=0;i<48;i++){const m=(lo+hi)/2;if(speechApertureIncrease(m,width)<desired)lo=m;else hi=m;}return(lo+hi)/2;}

export function observedCentre(data,opening,width){if(!data||data.kind==='observed-narrow-oral-calibration-v2'||usesPoseRelativeOralCentre(data))return undefined;const proxy={increasesIOD:data.centresIOD};return observedAperture(proxy,opening,width);}

export function observedODrapeKnots(knots,data,opening,width,scale,live,photoOpeningOverride){
 if(!data?.oUpperContours)return knots;
 const gain=speechORoundingWeight(opening,width);
 if(photoOpeningOverride!==undefined&&(!Number.isFinite(photoOpeningOverride)||photoOpeningOverride<-.160001||photoOpeningOverride>1))throw Error('Invalid observed O material phase');
 const photoOpening=photoOpeningOverride??observedPhotoOpening(data,opening,-1);
 const contours=data.oUpperContours,os=contours.map(c=>c.opening),xs=contours[0].x;
 const sample=x=>{const ys=xs.map((_,i)=>{const v=contours.map(c=>c.upperHalfIOD[i]);return pchipSample(os,v,pchipSlopes(os,v,0),Math.max(0,photoOpening));});return pchipSample(xs,ys,pchipSlopes(xs,ys,0,0),x);};
 const points=Array.from({length:8},(_,i)=>[live[i*2],live[i*2+1]]),domain=lipProfileContourDomain(points);
 const pose={contourDomain:domain,bounds:x=>innerBoundsPchip(points,x)};
 const centre=pose.bounds(0).reduce((a,b)=>a+b)/2,half=(domain[1]-domain[0])/2;
 // The displacement is symmetric (the shader reads abs(x)), whereas the
 // photographed contact need not be centred. Its support is the intersection
 // of both observed sides. Resample the existing residual on this smaller
 // domain; never move or extrapolate the physical contour.
 const radius=Math.min(.5,-domain[0],domain[1]);
 const baseX=[],baseY=[],baseSlope=[];
 for(let i=0;i<7;i++){baseX.push(knots[i*3]);baseY.push(knots[i*3+1]);baseSlope.push(knots[i*3+2]);}
 const values=[],abscissae=[];
 for(let i=0;i<7;i++){
  // Store the actual upload abscissa before sampling: Float32 round-up must
  // not turn an interior query into an out-of-domain query at the endpoint.
  knots[i*3]=baseX[i]*radius/.5;const x=knots[i*3];abscissae.push(x);
  if(i===6){values.push(0);continue;}
  const pair=symmetricLipProfileBounds(pose,x);
  if(pair===null)throw Error('Observed drape knot escaped its contour domain');
  const [upper,lower]=pair[1],observed=centre-sample(x/half*.5)*scale;
  const correction=Math.max(0,Math.min((lower-upper)*.5,observed-upper))*gain;
  values.push(pchipSample(baseX,baseY,baseSlope,x)+correction);
 }
 // The endpoint has a measured support position, zero value and zero slope.
 // The matching GPU endpoint guard prevents polynomial extrapolation beyond it.
 const slopes=pchipSlopes(abscissae,values,0,0);
 for(let i=0;i<7;i++){knots[i*3+1]=values[i];knots[i*3+2]=slopes[i];}
 return knots;
}

export function validateObservedOralCalibration(data,bank,openingResponse){
 if(data===undefined)return;
 const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);const exact=(value,keys)=>{if(!value||typeof value!=='object'||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw Error('Unexpected observed oral calibration field');};exact(data,['kind','referenceRgbSha256','sourceBindings','increasesIOD',usesPoseRelativeOralCentre(data)?'centreRegistration':'centresIOD','oUpperContours',...(usesReaderAperture(data)?['readerApertureSourceSha256']:[])]);const seen=new Set();
 if(!['observed-oral-calibration-v1','observed-narrow-oral-calibration-v2',READER_ORAL_CALIBRATION,CANTHAL_READER_ORAL_CALIBRATION].includes(data.kind)||data.referenceRgbSha256!==bank.referenceRgbSha256||!Array.isArray(data.sourceBindings)||data.sourceBindings.length!==9)throw Error('Invalid observed oral calibration lineage');
 for(const r of data.sourceBindings){exact(r,['width','opening','sourceRgbSha256']);const key=r.width+':'+r.opening;if(![-1,0,1].includes(r.width)||![0,.5,1].includes(r.opening)||seen.has(key))throw Error('Invalid observed oral source grid');seen.add(key);const node=bank.anchors[0].nodes.find(n=>n.width===r.width&&n.opening===r.opening);if(!node||!hash(r.sourceRgbSha256)||node.sourceRgbSha256!==r.sourceRgbSha256)throw Error('Observed oral calibration source differs');}
 if(!Array.isArray(data.oUpperContours)||data.oUpperContours.length!==3)throw Error('Missing native O contours');for(const [i,c] of data.oUpperContours.entries()){exact(c,['opening','sourceRgbSha256','x','upperHalfIOD']);if(c.opening!==[0,.5,1][i])throw Error('Invalid native O sample order');const b=data.sourceBindings.find(b=>b.width===-1&&b.opening===c.opening);if(!b||b.sourceRgbSha256!==c.sourceRgbSha256||!Array.isArray(c.x)||c.x.length!==7||![0,.1,.2,.3,.4,.45,.5].every((v,i)=>c.x[i]===v)||!Array.isArray(c.upperHalfIOD)||c.upperHalfIOD.length!==7||c.upperHalfIOD.some(v=>!Number.isFinite(v)||v<0||v>.2))throw Error('Invalid native O contour provenance');}
 if(usesPoseRelativeOralCentre(data)){if(!bank.anchors[0].reference?.frame)throw Error('Missing oral centre bank reference');validatePoseRelativeOralCentre(data.centreRegistration,bank.anchors[0].reference.frame);}
 for(const key of ['increasesIOD',...(usesPoseRelativeOralCentre(data)?[]:['centresIOD'])]){if(!Array.isArray(data[key])||data[key].length!==3||data[key].some(row=>!Array.isArray(row)||row.length!==3||row[0]!==0||row.some(v=>!Number.isFinite(v)||Math.abs(v)>.4)))throw Error('Invalid observed oral calibration samples');}
 if(data.increasesIOD.some(row=>row[1]<0||row[2]<row[1]))throw Error('Non-monotone observed oral aperture');
 if(usesReaderAperture(data)){
  if(data.readerApertureSourceSha256!==SPEECH_APERTURE_SOURCE_SHA256)throw Error('Reader aperture measurement lineage differs');
  const maximum=validateSpeechOpeningResponse(openingResponse)?.maximum??1;
  for(let i=0;i<=200;i++)observedPhotoOpening(data,maximum,-1+i/100);
 }
 if(data.kind==='observed-narrow-oral-calibration-v2'&&!(data.increasesIOD[0][2]>0&&data.increasesIOD[1][2]>0))throw Error('Unobservable native narrow aperture endpoint');
}
