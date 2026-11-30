import {pchipSample,pchipSlopes} from './mouth-bank-lower-lip.mjs';
import {observedBasisOpening} from './observed-oral-calibration.mjs';

/** Full native aperture calibration (v1) changes the opening domain of the
 * moving lower lip. Sample its calibrated tooth attachment in that same
 * domain, otherwise the source ordinate cancels the calibrated lip descent.
 * Endpoint-normalized narrow calibration (v2) retains its own attachment. */
export function calibratedMandibularAttachmentY(plane,opening,width,calibration){
 const basis=calibration?.kind==='observed-oral-calibration-v1'
  ?observedBasisOpening(calibration,opening,width):opening;
 return mandibularAttachmentY(plane,basis);
}

/** A single source ordinate attaches the entire rigid lower photograph.
 * Optional C1 lip exposure calibration changes the translation, never tooth
 * width/height or relative incisor positions. No history or frame delay. */
export function mandibularAttachmentY(plane,opening){
 if(!Number.isFinite(opening))throw new TypeError('Finite mandibular opening required');
 if(!plane)return 0;
 if(!plane.openingAttachmentY)return plane.lowerY;
 const x=[0,.5,1],y=plane.openingAttachmentY;
 return pchipSample(x,y,pchipSlopes(x,y,0,0),Math.max(0,Math.min(1,opening)));
}

/** Private shared-body trial. The source tooth row stays rigid; this datum
 * separates the slow mandibular body from rapid phonetic lip aperture.
 * The cap bounds the trial, not a claim of measured jaw physiology. */
export function sharedMandibularDatum({lowerY,attachmentY,restLowerY,restAttachmentY,jaw}){
 if(![lowerY,attachmentY,restLowerY,restAttachmentY,jaw].every(Number.isFinite)||jaw<0||jaw>1)throw new RangeError('Invalid shared mandibular datum');
 const rest=restLowerY-restAttachmentY,t=Math.min(1,jaw/.12),gain=t*t*(3-2*t);
 const raw=(lowerY-attachmentY)-rest,delta=jaw===0?0:.12*Math.tanh(raw/.12)*gain;
 return {shiftY:rest+delta,delta,restShiftY:rest};
}

/** Lip occlusion is a constraint on the rigid trial row, never a tooth warp. */
export function constrainMandibularExposure(prior,proposed,jaw){
 if(![prior,proposed,jaw].every(Number.isFinite)||jaw<0||jaw>1)throw new RangeError('Invalid mandibular exposure constraint');
 if(jaw===0)return prior;
 const t=Math.min(1,jaw/.12),gain=t*t*(3-2*t),epsilon=.003;
 const floor=.5*(proposed+prior+Math.hypot(proposed-prior,epsilon));
 return prior+gain*(floor-prior);
}
