import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {measuredLipChart} from '../portrait-build/observed-lip-registration.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {speechApertureIncrease,SPEECH_APERTURE_SOURCE_SHA256} from '../../../../packages/queen-client/src/head/stable-appearance/speech-aperture.mjs';
export const READER_APERTURE_CONTRACT='v1-speech-aperture-coverage-v1';
/** Acquisition coverage, never an extrapolation or replacement lip contour.
 * Use the same Vision contour as the renderer and preserve both measurements.
 * Two source pixels are the existing calibration measurement uncertainty.
 * The V1 curve is an explicit shared delivery requirement, not archive input. */
export function assessReaderAperture(row,reference){
 if(![.5,1].includes(row.opening)||![-1,0,1].includes(row.width)||!reference.reference)throw Error('Open frontal pose and neutral reference required');
 const current=measuredLipChart(row),rest=measuredLipChart(reference),eye=commonCanthalFrame(row.landmarks),iod=Math.hypot(eye[2],eye[3]);
 const observedIncreaseIOD=current.gapIOD-rest.gapIOD;
 const requiredIncreaseIOD=speechApertureIncrease(row.opening,row.width)-speechApertureIncrease(0,row.width);
 const missingPixels=(requiredIncreaseIOD-observedIncreaseIOD)*iod;
 return {kind:READER_APERTURE_CONTRACT,status:missingPixels<=2?'accepted':'rejected',
  sourceSha256:row.rgb.sha256,referenceSha256:reference.rgb.sha256,
  readerMeasurementSourceSha256:SPEECH_APERTURE_SOURCE_SHA256,opening:row.opening,width:row.width,
  observedIncreaseIOD,requiredIncreaseIOD,sourceInterocularPixels:iod,sourcePixelUncertainty:2,
  observedGapPixels:current.gapIOD*iod,targetGapPixels:(rest.gapIOD+requiredIncreaseIOD)*iod,
  missingPixels,photographsModified:false,renderedApertureVerified:false};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const request=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(assessReaderAperture(request.row,request.reference))+'\n');
}
