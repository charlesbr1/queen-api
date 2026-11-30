import {applyOralDonor} from './oral-donor-materials.mjs';
import {validatePhotographicOralMaterial} from '../../../../packages/queen-client/src/head/stable-appearance/photographic-oral-material.mjs';
import {reconstructDentalContacts} from './dental-contact-reconstruction.mjs';
import {repairVisibleDentalContact} from './visible-dental-contact.mjs';
import {applyUpperDentalTerminals} from './upper-dental-terminals.mjs';
import {applyUpperDentalSymmetry} from './upper-dental-symmetry.mjs';
import {calibrateLipColors} from './lip-color.mjs';
import {cleanUpperOralRims} from './oral-clean.mjs';
import {completeUpperEnamel} from './upper-enamel.mjs';
import {completeUpperLaterals} from '../../../../packages/queen-client/src/head/stable-appearance/upper-dentition.mjs';
import {continueObservedContacts} from './upper-observed-contacts.mjs';
import {prepareOralTongue} from '../../../../packages/queen-client/src/head/stable-appearance/oral-tongue.mjs';

/** Interpret photographed tissue exactly once, before any delivery codec or
 * watermark changes RGB. Playback receives final materials, never segmentation
 * decisions inferred anew from compressed enamel or lip colours. */
export function prepareMouthMaterials(bank,input,{posteriorDonor:donorRecipe,upperDentalSymmetry,upperDentalTerminals,visibleDentalContact,dentalReconstruction,oralDonor}={}){
 if(bank.version!==2||!bank.mandibularPlane||!bank.upperDentalRegistration)throw Error('Complete calibrated oral material required');
 const count=bank.anchors.reduce((n,a)=>n+a.nodes.length,0);
 if(input.length!==count||input.some(b=>!(b instanceof Uint8Array)||b.length!==256*256*4))throw Error('Invalid oral preparation pixels');
 const lip=calibrateLipColors(bank,input);
 if(['photographic-oral-material-v1','photographic-oral-material-v2'].includes(bank.preparedMaterials?.kind)){
  const material=validatePhotographicOralMaterial(bank.preparedMaterials);
  if(oralDonor||donorRecipe||upperDentalSymmetry||upperDentalTerminals||visibleDentalContact||dentalReconstruction)throw Error('Photographic oral observations forbid reconstructed or substituted materials');
  if(material.baseRgbSha256!==bank.referenceRgbSha256)throw Error('Photographic oral base differs');
  // Lip exposure calibration only touches the upper half. Verify that every
  // acquired interior channel, including alpha, survives this stage exactly.
  for(let i=0;i<input.length;i++)for(let j=128*256*4;j<input[i].length;j++)
   if(input[i][j]!==lip.banks[i][j])throw Error('Photographic oral pixels changed');
  return {banks:lip.banks,material,diagnostics:{kind:material.kind,lipColor:lip.diagnostics,oralChangedChannels:0,syntheticTissue:false,reconstructedEnamel:false,observationCount:material.observations.length}};
 }
 if(oralDonor)return applyOralDonor(bank,lip.banks,oralDonor);
 const clean=cleanUpperOralRims(bank,lip.banks);
 const enamel=completeUpperEnamel(bank,clean.banks,{removeContactSeam:true});
 let posteriorDonor;
 if(donorRecipe){const {sourceAnchor,targetAnchor,sourceRgbSha256,targetRgbSha256}=donorRecipe;if(!Number.isInteger(sourceAnchor)||sourceAnchor<1||sourceAnchor>=bank.anchors.length||targetAnchor!==0||bank.anchors[sourceAnchor].nodes[5].sourceRgbSha256!==sourceRgbSha256||bank.anchors[0].nodes[5].sourceRgbSha256!==targetRgbSha256)throw Error('Unbound posterior donor recipe');const donorBank=structuredClone(bank);donorBank.anchors[0]=structuredClone(bank.anchors[sourceAnchor]);const donorInput=input.slice();for(let i=0;i<9;i++)donorInput[i]=input[sourceAnchor*9+i];const donorClean=cleanUpperOralRims(donorBank,calibrateLipColors(donorBank,donorInput).banks);const donorEnamel=completeUpperEnamel(donorBank,donorClean.banks,{removeContactSeam:true});posteriorDonor={...donorRecipe,bank:donorBank,input:donorEnamel.banks,observedBanks:donorInput};}
 const laterals=completeUpperLaterals(bank,enamel.banks,{extraPosteriorTooth:true,observedBanks:clean.banks,posteriorDonor});
 if(!laterals.span)throw Error('Upper dental material has no connected supported crown row');
 const tongue=prepareOralTongue(bank,laterals.banks,laterals.tissueBoundary,posteriorDonor?{protectedUpperTissueBoundary:laterals.beforeRightBoundary,protectedUpperLastColumn:laterals.preservation.targetObservedEdge}:{});
 if(!tongue.diagnostics)throw Error('Oral material has no supported photographed tongue tissue');
 const contacts=continueObservedContacts(bank,clean.banks[5],tongue.banks[5],laterals.span);
 const banks=tongue.banks.slice();banks[5]=contacts.pixels;
 if(posteriorDonor){
 const witnessTongue=prepareOralTongue(bank,laterals.beforeRightBanks,laterals.beforeRightBoundary);
 const witness=witnessTongue.banks.slice();witness[5]=continueObservedContacts(bank,clean.banks[5],witness[5],laterals.span).pixels;
 let protectedChannelDifferences=0,totalDifferences=0;for(let i=0;i<banks.length;i++)for(let k=0;k<banks[i].length;k++)if(banks[i][k]!==witness[i][k]){totalDifferences++;if(i!==5||Math.floor(k/4)%256<=laterals.preservation.targetObservedEdge)protectedChannelDifferences++;}
 if(protectedChannelDifferences)throw Error('Final oral treatments changed protected acquired pixels: '+protectedChannelDifferences);
 laterals.preservation.finalOralStagesProtectedExact=true;laterals.preservation.finalOralChangedChannels=totalDifferences;
 }
 const symmetry=applyUpperDentalSymmetry(bank,banks,clean.banks[5],upperDentalSymmetry);
 const terminals=applyUpperDentalTerminals(bank,symmetry.banks,upperDentalTerminals);
 const repair=repairVisibleDentalContact(bank,terminals.banks,visibleDentalContact);
 const reconstruction=reconstructDentalContacts(bank,repair.banks,dentalReconstruction,clean.banks);
 return {banks:reconstruction.banks,material:{kind:'prepared-oral-material-v1',tongueTone:tongue.diagnostics.tone},
  diagnostics:{dentalReconstruction:reconstruction.diagnostics,visibleDentalContact:repair.diagnostics,upperDentalTerminals:terminals.diagnostics,upperDentalSymmetry:symmetry.diagnostics,lipColor:lip.diagnostics,oralCleanPixels:clean.changedPixels,upperEnamelPixels:enamel.changedPixels,
   upperLaterals:{changedPixels:laterals.changedPixels,span:laterals.span,posteriorWidths:laterals.posteriorWidths,donors:laterals.donors,...(laterals.preservation?{preservation:laterals.preservation}:{})},observedDentalContacts:contacts.contacts,tongueMaterial:tongue.diagnostics}};
}
