import {completeUpperLaterals} from '../../../../packages/queen-client/src/head/stable-appearance/upper-dentition.mjs';
import {completeUpperEnamel} from './upper-enamel.mjs';
import {continueObservedContacts} from './upper-observed-contacts.mjs';
import {qualifyUpperMaterial} from '../portrait-authoring/upper-material-quality.mjs';
import {cleanUpperOralRims} from './oral-clean.mjs';
import {prepareOralTongue} from '../../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';
import {observedUpperCrownRuns} from '../../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
const need=(ok,message)=>{if(!ok)throw new RangeError(message);};
const qualityNeed=(ok,message)=>{if(!ok){const error=new RangeError(message);error.code='ORAL_DONOR_SUPPORT';throw error;}};
const interval=.65/127;
const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};

/** Shift premultiplied material only. No vertical resizing, lip transport or
 * border replication; unsupported texels stay transparent. */
export function translateOralBand(source,sourceOffset){
 need(source instanceof Uint8Array&&source.length===128*256*4&&Number.isFinite(sourceOffset),'Invalid oral donor band');
 for(let i=0;i<source.length;i+=4)need(source[i]<=source[i+3]&&source[i+1]<=source[i+3]&&source[i+2]<=source[i+3],'Premultiplied oral donor pixels required');
 const out=new Uint8Array(source.length),dy=sourceOffset/interval;
 for(let y=0;y<128;y++){
  const sy=y+dy,lo=Math.floor(sy),t=sy-lo;
  for(let x=0;x<256;x++)for(let c=0;c<4;c++){
   const a=lo>=0&&lo<128?source[(lo*256+x)*4+c]:0,b=lo+1>=0&&lo+1<128?source[((lo+1)*256+x)*4+c]:0;
   out[(y*256+x)*4+c]=Math.round((1-t)*a+t*b);
  }
 }
 return out;
}

/** Match the existing V1 attachment contract and retain its 2.5px gate. */
export function registerDonorLowerArch(arch,nativeFrame){
 const {incisalY,cutY,visibleHeight,sourceMouthWidth}=arch??{},width=Math.hypot(...nativeFrame.slice(2));
 need([incisalY,cutY,visibleHeight,sourceMouthWidth,width].every(Number.isFinite)&&sourceMouthWidth>=8&&width>=8&&visibleHeight>0&&visibleHeight<=.065,'Invalid measured donor lower arch');
 qualityNeed(visibleHeight*sourceMouthWidth>=2.5,'Donor lower crown fails source-pixel support');
 const supported=Math.max(0,visibleHeight-2*interval)*width;
 qualityNeed(supported>=2.5,'Donor lower crown fails V1 bilinear render support');
 const attachment=[0,.5,1].map((opening,i)=>incisalY+visibleHeight*[.08,.44,1][i]+.025*smooth(opening/.6)-.0125*smooth((opening-.25)/.60));
 qualityNeed(attachment.every((v,i)=>v>=cutY-interval+.005&&v<=.4&&(i===0||v>=attachment[i-1]))&&cutY-interval>=-.25,'Donor lower registration outside atlas');
 return {plane:{kind:'shared-native-mandible-v1',splitY:cutY-interval,lowerY:attachment[2],openingAttachmentY:attachment},support:{fullySupportedCrownPixels:supported,minimumVisiblePixels:2.5,sourceCrownResized:false}};
}

/** The admission window can exclude a short contact near its edge. Find
 * bracketing crowns in the complete observed material, retaining the same
 * six-texel crown and two-texel contact requirements. Synthesized continuation
 * never expands the admission window or becomes photographic evidence. */
export function continueDonorUpperContacts(bank,observed,prepared){
 const end=Math.min(255,128+Math.floor((bank.anchors[0].oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127));
 const {roots}=observedUpperCrownRuns(observed,end);
 let first=-1,last=-1;
 for(let x=1;x<255;x++)if(roots[x]>=0){if(first<0)first=x;last=x;}
 if(first<0||last<=first)return {pixels:prepared.slice(),contacts:[],observedSpan:null};
 const span=[first,last];
 return {...continueObservedContacts(bank,observed,prepared,span),observedSpan:span};
}

/** Replace only the three oral bands. The lip tiles, reference geometry and
 * speech controls remain byte/value identical to the qualified pose bank. */
export function applyOralDonor(bank,input,donor){
 need(bank?.version===2&&bank.anchors.length===5&&input.length===45&&bank.upperDentalRegistration&&bank.mandibularPlane,'Complete calibrated oral bank required');
 need(input.every(b=>b instanceof Uint8Array&&b.length===256*256*4),'Complete oral bank pixels required');
 const e=donor.evidence;
 need(e?.sourcePixelGatesUnchanged===true&&e.geometryDonor===false&&e.highResolutionTextureSampling===true,'Measured material-only donor required');
 const target=structuredClone(bank),bands=input.slice(),offset=e.upperIncisalY-bank.upperDentalRegistration.sourceY[0];
 need(Number.isFinite(offset)&&Math.abs(offset)<.65&&Number.isFinite(e.splitY)&&Number.isFinite(e.lowerY)&&e.lowerY>e.splitY+.005,'Invalid donor upper registration');
 const part={splitY:e.splitY-offset,lowerY:e.lowerY-offset,cavityBand:e.cavityBand.map(v=>v-offset)};
 qualityNeed([part.splitY,part.lowerY,...part.cavityBand].every(v=>Number.isFinite(v)&&v>=-.25&&v<=.4)&&part.cavityBand[1]>=part.cavityBand[0]+.005,'Donor material lacks complete registered support');
 const lower=registerDonorLowerArch(e.lowerArch,bank.anchors[0].reference.frame);
 for(const [role,index,shift] of [['upper',5,offset],['lower',8,0],['tissue',4,offset]]){
  const pixels=translateOralBand(donor.layers[role],shift),tile=input[index].slice();tile.set(pixels,128*256*4);bands[index]=tile;
 }
 target.anchors[0].oralPartition=part;target.mandibularPlane=lower.plane;
 target.anchors[0].nodes[8].mandibularSourceRgbSha256=donor.provenance.generatedRgbSha256;
 target.anchors[0].nodes[4].cavitySourceRgbSha256=donor.provenance.generatedRgbSha256;
 const clean=cleanUpperOralRims(target,bands);
 const probeBank=structuredClone(target);probeBank.anchors=probeBank.anchors.slice(0,1);probeBank.anchors[0].nodes[5].sourceRgbSha256=donor.provenance.generatedRgbSha256;
 // The qualifier performs its own single rim cleanup, like delivery.
 const support=qualifyUpperMaterial(probeBank,bands[5]);
 if(support.status!=='accepted'){const error=new RangeError('Donor upper material fails existing final-consumer support: '+support.reason);error.code='ORAL_DONOR_SUPPORT';error.details={upper:support,lower:lower.support,upperRegistrationOffset:offset};throw error;}
 // The source lip cuts the donor crowns at a different height from the
 // animated lip. Continue supported enamel upward before delivery, using
 // the existing bounded same-column rule. Never qualify this continuation
 // as new photographic evidence or extend the observed incisal edge.
 // Preserve the same preparation for every untouched angular lip tile.
 // Skipping its oral-band continuation changes the shared lossy bitstream
 // and can alter the lip colours even though pre-encoding lip bytes match.
 const enamel=completeUpperEnamel(target,clean.banks,{removeContactSeam:true});
 // Qualification exercises this exact posterior consumer. Deliver its
 // bounded photographed continuation too, so wide lips cannot reveal the
 // cropped source ends. Central enamel and incisal edges stay acquired.
 const laterals=completeUpperLaterals(target,enamel.banks,{extraPosteriorTooth:true,observedBanks:clean.banks});
 qualityNeed(laterals.span,'Donor upper material lacks a supported lateral row');
 need(JSON.stringify(laterals.span)===JSON.stringify(support.span)&&JSON.stringify(laterals.donors)===JSON.stringify(support.donors),'Donor lateral delivery differs from qualified photographic support');
 const tongue=prepareOralTongue(target,laterals.banks,laterals.tissueBoundary,{photographicTissue:true});
 const contacts=continueDonorUpperContacts(target,clean.banks[5],tongue.banks[5]);
 tongue.banks[5]=contacts.pixels;
 qualityNeed(tongue.diagnostics,'Donor lacks supported prepared tongue material');
 for(let i=0;i<45;i++)for(let k=0;k<128*256*4;k++)need(tongue.banks[i][k]===input[i][k],'Oral donor changed qualified lip pixels');
 return {bank:target,banks:tongue.banks,material:{kind:'prepared-oral-material-v2',photographicTissue:true,tongueTone:tongue.diagnostics.tone,donor:donor.provenance},diagnostics:{kind:'separate-photographic-oral-material-v1',upperRegistrationOffset:offset,upperEnamelContinuationPixels:enamel.changedPixels,upperLaterals:{changedPixels:laterals.changedPixels,span:laterals.span,posteriorWidths:laterals.posteriorWidths,donors:laterals.donors},observedDentalContacts:contacts.contacts,observedDentalContactSpan:contacts.observedSpan,lowerSupport:lower.support,upperSupport:support,lipPixelsIdentical:true,lipGeometryIdentical:true,proceduralCrownReconstruction:false,tongueMaterial:tongue.diagnostics,visualAccepted:false}};
}
