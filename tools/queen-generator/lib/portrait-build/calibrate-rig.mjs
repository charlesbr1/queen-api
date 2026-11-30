import {compileObservedClosedContact,closedContactApertureIncrease} from '../../../../packages/queen-client/src/head/stable-appearance/observed-closed-contact.mjs';
import {projectObservedContact,observedContactBounds,contactPhotoOpening} from '../../../../packages/queen-client/src/head/stable-appearance/observed-contact-projection.mjs';
import {deriveObservedLipThickness,measuredLipChart,measuredLipBounds} from './observed-lip-registration.mjs';
import {observedLipThicknessAt} from '../../../../packages/queen-client/src/head/stable-appearance/observed-lip-thickness.mjs';
import {usesNativeNarrowAperture,usesPoseRelativeOralCentre,observedAperture,observedCentre,observedBasisOpening,observedPhotoOpening,usesReaderAperture} from '../../../../packages/queen-client/src/head/stable-appearance/observed-oral-calibration.mjs';
import {compileLocalFeatures, featureFrame, featureBounds, fromFeaturePoint, toFeaturePoint} from '../nodal2d/authoring-features.mjs';
import {compileContinuousSurface} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import {createSurfaceProjector} from '../../../../packages/queen-client/src/head/stable-appearance/surface-projection.mjs';
import {speechApertureIncrease, SPEECH_APERTURE_SOURCE_SHA256} from '../../../../packages/queen-client/src/head/stable-appearance/speech-aperture.mjs';
import {roundSpeechInnerContour,speechRoundedApertureGain} from '../../../../packages/queen-client/src/head/stable-appearance/speech-rounding.mjs';
import {speechApertureCentreResidual} from '../../../../packages/queen-client/src/head/stable-appearance/speech-aperture-centre.mjs';
import {innerBoundsPchip, mouthBankHeadChart} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {upperDentalTargetAtPitch} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-dental-registration.mjs';
import {projectPoseRelativeOralCentre} from '../../../../packages/queen-client/src/head/stable-appearance/pose-relative-oral-centre.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {lipProfileContourDomain,symmetricLipProfileBounds} from './lip-profile-domain.mjs';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=x=>{const t=clamp(x,0,1);return t*t*(3-2*t);};
const measuredChart=row=>measuredLipChart(row,{canonicalCorners:false});
const OPENINGS=[0,.1,.2,.25,.35,.5,.75,1], WIDTHS=[-1,0,1], X=[0,.1,.2,.3,.4,.45,.5];

/** Evaluate the same anatomical surface and eight-point aperture used by the
 * GPU, before material drape. This binds measurements to the animated rig;
 * native photograph framing is never used as a dental attachment coordinate.
 */
export function compileOralCalibrationSampler(manifest,geometry,rig,observed,closedContact=manifest.mouthBank?.observedClosedContact){
  const surface=compileContinuousSurface(manifest,geometry,manifest.motionRig,{independentAxes:true,
    volumetricSpeech:true,roundedSpeech:true,lowerFaceVolume:true,portraitRefinements:{volume:true,tissue:true,oralSpace:true,hairEdges:true}});
  const neutralSurface=usesPoseRelativeOralCentre(observed)?compileContinuousSurface(manifest,geometry,manifest.motionRig,{independentAxes:true,volumetricSpeech:true,roundedSpeech:true,lowerFaceVolume:true,portraitRefinements:{volume:true,tissue:true,oralSpace:true,hairEdges:true}}):null;
  const neutralProject=neutralSurface?createSurfaceProjector({...geometry,target:neutralSurface.target},manifest.vertices):null;
  let neutralKey=null;
  const selected={ids:[0,0,0],weights:[1,0,0]};
  const project=createSurfaceProjector({...geometry,target:surface.target},manifest.vertices);
  const dental=createSurfaceProjector({...geometry,target:surface.dentalTarget},manifest.vertices);
  const f=(rig.plan??compileLocalFeatures(rig)).routes.get('0:jawOpen').features[0],frame=f.frames[0];
  const lm=manifest.motionRig.landmarks;
  const contact=closedContact?compileObservedClosedContact(closedContact,{referenceRgbSha256:observed.referenceRgbSha256,referenceFrame:Array.from(frame),referenceCanthalFrame:Array.from(commonCanthalFrame(lm)),sourceBindings:observed.sourceBindings.filter(r=>r.opening===0)}):null;
  const eyes=[[33,133],[263,362]].map(([a,b])=>[(lm[a][0]+lm[b][0])*384,(lm[a][1]+lm[b][1])*384]);
  const refIOD=Math.hypot(eyes[1][0]-eyes[0][0],eyes[1][1]-eyes[0][1]);
  return ({opening,width=0,yaw=0,pitch=0})=>{
    surface.update(yaw,pitch,0,0,{opening:observedBasisOpening(observed,opening,width),width});
    const p=point=>project(point,selected);
    const target=featureFrame([[-.5,0],[.5,0]].map(q=>p(fromFeaturePoint(q,frame))),0,1);
    const projectedEyes=eyes.map(p),iod=Math.hypot(projectedEyes[1][0]-projectedEyes[0][0],projectedEyes[1][1]-projectedEyes[0][1]);
    const length=Math.hypot(target[2],target[3]);
    const gap=(f.points[1][6][1]-f.points[1][2][1])-(f.points[0][6][1]-f.points[0][2][1]);
    const requiredIncreaseIOD=contact?closedContactApertureIncrease(opening,width):observedAperture(observed,opening,width);
    const availableIncreaseIOD=gap*Math.hypot(frame[2],frame[3])/refIOD;
    const requestedGain=requiredIncreaseIOD*refIOD/Math.hypot(frame[2],frame[3])/Math.max(.00001,gap);
    const gain=clamp(requestedGain,0,1)*(observed&&observed.kind!=='observed-narrow-oral-calibration-v2'?1:speechRoundedApertureGain(width));
    // This reports the actual compiled feature's clamp, not the final rendered
    // aperture: later lip lift, drape and tissue composition still apply.
    const nativeApertureSupport={requiredIncreaseIOD,availableIncreaseIOD,requestedGain,
      appliedFeatureGain:gain,saturated:requestedGain>1,...(observed?{subjectSourceBindings:observed.sourceBindings}:{readerMeasurementSourceSha256:SPEECH_APERTURE_SOURCE_SHA256})};
    const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,rest=[],live=[];
    for(let k=0;k<8;k++){
      const point=fromFeaturePoint(f.points[0][k],frame),q=p(point);
      const d=f.points[1][k].map((v,i)=>(v-f.points[0][k][i])*gain);
      const dx=d[0]*frame[2]-d[1]*frame[3],dy=d[1]*frame[2]+d[0]*frame[3];
      rest.push(toFeaturePoint(q,target));
      live.push(toFeaturePoint([q[0]+Math.cos(a)*dx,q[1]+Math.sin(b)*Math.sin(a)*dx+Math.cos(b)*dy],target));
    }
    // NativeFeatureRenderer applies this same Float32 inner-contour step
    // after the spatial aperture displacement and before the bank is drawn.
    let rounded=Float32Array.from(live.flat()),physicalContact=null;
    if(usesPoseRelativeOralCentre(observed)){
      const closedOpening=contact?Math.min(0,opening):0,key=yaw+':'+pitch+':'+closedOpening;if(key!==neutralKey){neutralSurface.update(yaw,pitch,0,0,{opening:closedOpening,width:0,protrusion:0,jaw:0});neutralKey=key;}
    }
    const rotateOralVector=([x,y,z])=>[Math.cos(a)*x+Math.sin(a)*z,Math.sin(b)*Math.sin(a)*x+Math.cos(b)*y-Math.sin(b)*Math.cos(a)*z];
    if(contact){
      physicalContact=projectObservedContact(contact,{profile:observed,opening,width,referenceInner8:f.points[0],target,rest:Float32Array.from(rest.flat()),live:rounded,projectNeutralSpeechPoint:point=>neutralProject(point,selected),rotateOralVector});
      rounded=physicalContact.contour;
    }else roundSpeechInnerContour(rounded,opening,width,usesNativeNarrowAperture(observed,width)?.7:1);
    for(let k=0;k<8;k++)live[k]=Array.from(rounded.slice(k*2,k*2+2));
    const contourDomain=lipProfileContourDomain(live);
    const centre=c=>featureBounds(c,0).reduce((a,b)=>a+b)/2;
    let centreProjection=physicalContact;
    if(!physicalContact&&usesPoseRelativeOralCentre(observed)){
      centreProjection=projectPoseRelativeOralCentre(observed.centreRegistration,{photoOpening:observedPhotoOpening(observed,opening,width),width,referenceFrame:Array.from(frame),referenceInner8:f.points[0],target,live:live.flat(),projectNeutralSpeechPoint:point=>neutralProject(point,selected),rotateOralVector:([x,y,z])=>[Math.cos(a)*x+Math.sin(a)*z,Math.sin(b)*Math.sin(a)*x+Math.cos(b)*y-Math.sin(b)*Math.cos(a)*z]});
    }
    const centreShift=centreProjection?.centreShift??(centre(rest)+(observedCentre(observed,opening,width)??speechApertureCentreResidual(opening,width))*iod/length-centre(live));
    const chart=mouthBankHeadChart(frame,point=>dental(point,selected));
    const bounds=x=>(physicalContact?observedContactBounds(rounded,x,physicalContact.contact):innerBoundsPchip(live,x)).map(v=>v+centreShift*(1-smooth(Math.abs(x)/.5)));
    const toHead=(x,y)=>{const q=fromFeaturePoint([x,y],target);return [chart.x,chart.y].map(c=>c[0]*q[0]+c[1]*q[1]+c[2]);};
    const projectOutline=points=>points.map(point=>toFeaturePoint(p(point),target));
    return {bounds,toHead,projectOutline,projectedEyes,physicalContact,centreProjection,contourDomain,nativeApertureSupport,iod,length,centreShift,frame:Array.from(target),liveContour:live.flat(),restContour:rest.flat()};
  };
}

/** Register the measured crown median; uncertainty bounds verification only. */
export function measuredUpperLipLift({top,incisal,heightPixels,sourceMouthWidth,scale,length,iod}){
  if(![top,incisal,heightPixels,sourceMouthWidth,scale,length,iod].every(Number.isFinite)||
     Math.min(heightPixels,sourceMouthWidth,scale,length,iod)<=0)throw Error('Invalid crown projection');
  const desiredTop=incisal-heightPixels/sourceMouthWidth;
  const liftIOD=Math.max(0,top-desiredTop)/scale*length/iod;
  if(liftIOD>.16)throw Error('Unresolved upper lip crown registration');
  return {desiredTop,liftIOD};
}


/** Compare photographed vermilion with the projected band before material
 * composition. Two source pixels express measurement uncertainty only; this
 * diagnostic cannot accept a portrait or prescribe a copied lip offset.
 */
export function measureUpperLipTransfer(frontRows,sample){
  const references=frontRows.filter(row=>row.reference);
  if(references.length!==1)throw Error('One neutral lip reference required');
  const neutral=references[0];
  return {kind:'queen.upper-lip-transfer-diagnostic.v1',stage:'pre-material-calibration',
    sourcePixelUncertainty:2,finalRenderMeasured:false,visualAccepted:false,
    referenceSourceSha256:neutral.rgb.sha256,
    rows:frontRows.filter(row=>row.reference||row.opening>0).map(row=>{
      const pose=sample({opening:row.opening,width:row.width}),lips=row.vision.regions.outerLips;
      const frame=featureFrame([lips[13],lips[7]].toSorted((a,b)=>a[0]-b[0]),0,1);
      const sourceWidth=Math.hypot(frame[2],frame[3]),lm=row.landmarks;
      const sourceIOD=Math.hypot(...commonCanthalFrame(lm).slice(2));
      if(![sourceIOD,sourceWidth,pose.iod,pose.length].every(v=>Number.isFinite(v)&&v>0))throw Error('Unmeasurable lip transfer scale');
      const inner=measuredChart(row),outer=row.mouth.outer20.points.map(p=>toFeaturePoint(p,frame));
      const projectedOuter=pose.projectOutline(neutral.mouth.outer20.points);
      const domain=pose.contourDomain;
      if(!Array.isArray(domain)||domain.length!==2||!domain.every(Number.isFinite)||!(domain[0]<0&&domain[1]>0))throw Error('Unmeasurable lip transfer domain');
      const requested=[-.3,-.2,-.1,0,.1,.2,.3],unobservedAbscissae=requested.filter(x=>x<domain[0]||x>domain[1]);
      // A narrow photographed mouth need not reach every nominal diagnostic
      // abscissa. Report absent support explicitly; never query or extrapolate
      // its physical branches outside their measured interval.
      const samples=requested.filter(x=>x>=domain[0]&&x<=domain[1]).map(x=>{
        const observedPixels=(measuredLipBounds(inner,x)[0]-featureBounds(outer,x)[0])*sourceWidth;
        const projectedIOD=(pose.bounds(x)[0]-featureBounds(projectedOuter,x)[0])*pose.length/pose.iod;
        const projectedInSourcePixels=projectedIOD*sourceIOD;
        const differencePixels=projectedInSourcePixels-observedPixels;
        if(![observedPixels,projectedInSourcePixels,differencePixels].every(Number.isFinite))throw Error('Unmeasurable upper lip transfer');
        return {x,observedPixels,projectedInSourcePixels,differencePixels};
      });
      const requiresVisualReview=unobservedAbscissae.length>0||samples.some(s=>Math.abs(s.differencePixels)>2);
      // Quantizing the measured native endpoint to Q14 can leave a tiny raw
      // clamp at full opening. Preserve that diagnostic, but do not prescribe
      // another photograph unless the deficit exceeds the SAME two source
      // pixels used by this transfer diagnostic. This is not an admission gate.
      const support=pose.nativeApertureSupport;
      if(![support.requiredIncreaseIOD,support.availableIncreaseIOD].every(Number.isFinite)||
         support.requiredIncreaseIOD<0||support.availableIncreaseIOD<=0)
        throw Error('Unmeasurable native aperture support');
      const apertureDeficitPixels=Math.max(0,support.requiredIncreaseIOD-support.availableIncreaseIOD)*sourceIOD;
      const acquisitionRequired=support.requiredIncreaseIOD>support.availableIncreaseIOD+2/sourceIOD;
      return {id:row.id,sourceSha256:row.rgb.sha256,opening:row.opening,width:row.width,
        sourceInterocularPixels:sourceIOD,projectedInterocularPixels:pose.iod,
        nativeApertureSupport:pose.nativeApertureSupport,samples,requiresVisualReview,
        observedContourDomain:domain.slice(),unobservedAbscissae,
        acquisitionEvidence:{apertureDeficitPixels,sourcePixelUncertainty:2,acquisitionRequired,admissionChanged:false},
        nextAction:acquisitionRequired?'acquire-larger-native-mouth-opening':
          requiresVisualReview?'inspect-lip-measurement-and-transfer':'verify-final-v1-render'};
    })};
}

/** Preserve centre/corner attachments while fitting the photographed curvature.
 * Positive residuals narrow only the excess cavity produced by articulation.
 */
export function calibrateOralRig({manifest,geometry,rig,frontRows,calibration,oralArticulation,metadata,openingResponse}){
  const maximum=openingResponse?.maximum??1;
  const limit=opening=>Math.min(opening,maximum);
  const sampleRig=compileOralCalibrationSampler(manifest,geometry,rig,metadata.observedOralCalibration,metadata.observedClosedContact);
  const sample=({opening,...pose})=>sampleRig({...pose,opening:limit(opening)});
  const photoPhase=metadata.observedClosedContact?contactPhotoOpening:observedPhotoOpening;
  const audit={profiles:[],dentition:[]};
  audit.upperLipTransfer=measureUpperLipTransfer(frontRows,sample);
  // Record actual articulation support, not the nominal names "small/open".
  // Aperture extrapolation is diagnostic: the live rig also contains rigid
  // teeth and a reconstructed tongue, so a generic gap-ratio cutoff would
  // incorrectly claim an anatomical validity threshold that we do not have.
  audit.articulationCoverage=frontRows.filter(row=>row.opening>0).map(row=>{
    const pose=sample({opening:row.opening,width:row.width});
    const lm=row.landmarks,sourceIOD=Math.hypot(...commonCanthalFrame(lm).slice(2));
    const measured=measuredChart(row),observed=row.observedCavityBoundary?(measuredLipBounds(measured,0)[1]-measuredLipBounds(measured,0)[0])*Math.hypot(...measured.frame.slice(2)):row.mouth.centralOpeningPx,rendered=(pose.bounds(0)[1]-pose.bounds(0)[0])*pose.length/pose.iod*sourceIOD;
    if(!Number.isFinite(observed)||observed<=0||!Number.isFinite(rendered)||rendered<=0)throw Error('Unmeasurable oral articulation coverage');
    return {id:row.id,sourceSha256:row.rgb.sha256,opening:row.opening,width:row.width,
      observedOpeningPixels:observed,renderedOpeningInSourcePixels:rendered,extrapolation:rendered/observed,
      sourcePixelUncertainty:2,requiresVisualReview:rendered>observed+2};
  });
  for(const [key,branch,sign,kind] of [['upperLipDrape',0,1,'symmetric-upper-lip-drape-v1'],['lowerLipBend',1,1,'symmetric-lower-lip-bend-v1']]){
    const valuesIOD=WIDTHS.map(width=>OPENINGS.map(opening=>{
      if(opening===0)return X.map(()=>0);
      const pose=sample({opening,width});
      const observed=[.5,1].map(o=>measuredChart(frontRows.find(r=>r.width===width&&r.opening===o)));
      const photoOpening=photoPhase(metadata.observedOralCalibration,limit(opening),width);
      const blend=clamp((photoOpening-.5)/.5,0,1);
      const ratios=observed.map(c=>{
        const centre=measuredLipBounds(c,0)[branch];
        return X.map(x=>x===.5?0:(measuredLipBounds(c,x)[branch]+measuredLipBounds(c,-x)[branch])/(2*centre));
      });
      const centre=pose.bounds(0)[branch];
      const unobservedAbscissae=[];
      const values=X.map((x,i)=>{
        if(i===0||i===X.length-1)return 0;
        const pair=symmetricLipProfileBounds(pose,x);
        if(pair===null){unobservedAbscissae.push(x);return 0;}
        const desired=centre*(ratios[0][i]*(1-blend)+ratios[1][i]*blend);
        const current=(pair[0][branch]+pair[1][branch])/2;
        return clamp(sign*(desired-current)*pose.length/pose.iod,0,.08)*smooth(opening/.35);
      });
      audit.profiles.push({key,width,opening,values,contourDomain:pose.contourDomain,unobservedAbscissae,unobservedPolicy:'no-correction-outside-observed-contour'});return values;
    }));
    metadata[key]={kind,openings:OPENINGS,widths:WIDTHS,x:X,valuesIOD};
  }
  const neutral=frontRows.find(row=>row.reference);
  const thickness=WIDTHS.map(width=>{
    const row=frontRows.find(row=>row.width===width&&row.opening===1);
    const lips=row.vision.regions.outerLips,frame=featureFrame([lips[13],lips[7]],0,1);
    const inner=measuredChart(row),outer=row.mouth.outer20.points.map(p=>toFeaturePoint(p,frame));
    const lm=row.landmarks,sourceIOD=Math.hypot(...commonCanthalFrame(lm).slice(2));
    let observed=(featureBounds(outer,0)[1]-measuredLipBounds(inner,0)[1])*Math.hypot(frame[2],frame[3])/sourceIOD;
    const photoOpening=photoPhase(metadata.observedOralCalibration,maximum,width);
    if(usesReaderAperture(metadata.observedOralCalibration))observed=observedLipThicknessAt(deriveObservedLipThickness(metadata.observedOralCalibration,frontRows),photoOpening,width)[1];
    const pose=sample({opening:1,width}),projectedOuter=pose.projectOutline(neutral.mouth.outer20.points);
    const present=Math.max(.02,featureBounds(projectedOuter,0)[1]-pose.bounds(0)[1])*pose.length/pose.iod;
    // Compression is as real as swelling: a positive-only residual kept the
    // oversized procedural vermilion even when this portrait's photograph
    // clearly measured a thinner lip. The shader bounds the signed correction
    // against the available tissue, without moving the aperture or teeth.
    const residual=clamp(observed-present,-.08,.04);
    audit.profiles.push({key:'lowerLipThickness',width,opening:1,observedIOD:observed,presentIOD:present,residual});
    return [0,0,residual];
  });
  metadata.lowerLipThickness={kind:'lower-lip-thickness-v1',openings:[.5,.75,1],widths:WIDTHS,valuesIOD:thickness};
  // The visible crown is measured from enamel pixels, excluding vermilion and
  // the dark seam. Use one frontal attachment; yaw changes occlusion only.
  const front=sample({opening:.5});
  const separated=['separate-oral-materials-v1','photographic-oral-observations-v1'].includes(calibration.oralStrategy);
  const crown=separated?metadata.anchors:calibration.upperCrownEvidence;
  if(crown?.length!==5)throw Error('Five independently measured crown heights required');
  const referenceHeight=calibration.upperRestingCrown.heightInMouthFrame;
  const frontY=separated?calibration.independentUpperAttachment.targetY:front.toHead(0,front.bounds(0)[0])[1]+referenceHeight;
  const targetY=crown.map((c,i)=>{
    if(separated||i===0||i===1||i===3)return frontY;
    const nativePitch=manifest.calibration.nativeRelativeYawPitch[i][1];
    const pitchLimit=manifest.calibration.requestedDegreesPerUnit.pitch;
    const pitch=clamp(nativePitch,-pitchLimit,pitchLimit),pose=sample({opening:.5,pitch});
    // One rigid crown keeps its dimensions under pitch. A half-open observation
    // avoids using the exaggerated lip lift of a generated extreme expression.
    const desired=pose.toHead(0,pose.bounds(0)[0])[1]+referenceHeight;
    const basis={targetY:crown.map((_,j)=>Number(j===i))};
    const weight=upperDentalTargetAtPitch(basis,metadata.anchors,manifest.calibration,pitch/pitchLimit);
    if(!(weight>0&&weight<=1))throw Error('Dental pitch anchor is not observable');
    const y=frontY+(desired-frontY)/weight;
    audit.dentition.push({index:i,pitch,desiredAtPitch:desired,weight,targetY:y});return y;
  });
  metadata.upperDentalRegistration={kind:'shared-upper-incisal-v1',sourceY:calibration.upperDentalRegistration.sourceY,targetY};
  audit.dentition.unshift({index:0,crownHeight:referenceHeight,targetY:frontY});
  if(separated){
    audit.independentUpperAttachment=calibration.independentUpperAttachment;
    audit.upperLipLift=[];
    const valuesIOD=WIDTHS.map(width=>[0,...[.5,1].map(opening=>{
      const row=frontRows.find(r=>r.width===width&&r.opening===opening),pose=sample({opening,width});
      const lips=row.vision.regions.outerLips,frame=featureFrame([lips[13],lips[7]].toSorted((a,b)=>a[0]-b[0]),0,1);
      const outer=row.mouth.outer20.points.map(p=>toFeaturePoint(p,frame)),inner=measuredChart(row),lm=row.landmarks;
      const sourceIOD=Math.hypot(...commonCanthalFrame(lm).slice(2));
      const observed=(measuredLipBounds(inner,0)[0]-featureBounds(outer,0)[0])*Math.hypot(frame[2],frame[3])/sourceIOD;
      const projected=pose.projectOutline(neutral.mouth.outer20.points);
      const present=(pose.bounds(0)[0]-featureBounds(projected,0)[0])*pose.length/pose.iod;
      const residual=0; // Do not translate measured lips to imitate dental exposure.
      if(!Number.isFinite(residual)||observed<0||residual>.16)throw Error('Unresolved measured upper lip thickness');
      audit.upperLipLift.push({sourceSha256:row.rgb.sha256,width,opening,observedIOD:observed,presentIOD:present,liftIOD:residual,targetPolicy:'observed-lips-v1',teethUsed:false});
      return residual;
    })]);
    metadata.upperLipLift={kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:WIDTHS,valuesIOD};
    return audit;
  }
  if(!Array.isArray(oralArticulation)||oralArticulation.length!==6)throw Error('Six frontal crown observations required');
  audit.upperLipLift=[];
  const lift=WIDTHS.map(width=>[0,...[.5,1].map(opening=>{
    const matches=oralArticulation.filter(r=>r.width===width&&r.opening===opening);
    if(matches.length!==1)throw Error('Ambiguous frontal crown evidence');
    const evidence=matches[0],row=frontRows.find(r=>r.width===width&&r.opening===opening);
    if(evidence.sourceSha256!==row.rgb.sha256||!['measured','unobservable'].includes(evidence.status))throw Error('Frontal crown evidence lineage differs');
    if(evidence.status==='unobservable'){audit.upperLipLift.push({...evidence,liftIOD:0});return 0;}
    if(!(evidence.columns>=3&&evidence.heightPixels>0&&evidence.sourceMouthWidth>0&&evidence.uncertaintyPixels===2))throw Error('Invalid measured crown support');
    const pose=sample({opening,width}),upper=pose.bounds(0)[0];
    const top=pose.toHead(0,upper)[1],scale=pose.toHead(0,upper)[1]-pose.toHead(0,upper-1)[1];
    if(!(scale>0))throw Error('Upper lip projection is not observable');
    const {desiredTop,liftIOD:residual}=measuredUpperLipLift({top,incisal:frontY,
      heightPixels:evidence.heightPixels,sourceMouthWidth:evidence.sourceMouthWidth,
      scale,length:pose.length,iod:pose.iod});
    audit.upperLipLift.push({...evidence,currentTop:top,desiredTop,liftIOD:residual,
      targetPolicy:'measured-median',verificationIntervalPixels:[Math.max(0,evidence.heightPixels-evidence.uncertaintyPixels),evidence.heightPixels+evidence.uncertaintyPixels]});
    return residual;
  })]);
  metadata.upperLipLift={kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:WIDTHS,valuesIOD:lift};
  return audit;
}
