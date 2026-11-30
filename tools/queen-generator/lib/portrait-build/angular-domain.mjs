import {observedControlForAngles} from '../../../../packages/queen-client/src/head/stable-appearance/angular-controls.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
import {angularCoverage} from '../photo-pipeline/lib/angular-coverage.mjs';

/** Require the common axial range in this subject's measured angle fan.
 * Native turns may include pitch drift. Their yaw alone is not the supported
 * yaw at zero pitch. Keep the evidence intact and intersect its boundary.
 */
export function calibrateAngularDomain(calibration, requested={yaw:16,pitch:9}){
  const {supported,accepted}=angularCoverage(calibration.nativeRelativeYawPitch,calibration.triangles,requested);
  requireThat(accepted,'NATIVE_POSE_QUALITY','Native views do not cover the common angular amplitude; regenerate the head observations');
  const selected={...requested};
  const result={...calibration,requestedDegreesPerUnit:selected};
  for(const [yaw,pitch] of [[-1,0],[1,0],[0,-1],[0,1]])observedControlForAngles({yaw,pitch},result);
  return {calibration:result,audit:{requested,supported,selected}};
}
