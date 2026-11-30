import {RENDERING_V4,validateManifest} from './schema.mjs';
import {compileContinuousSurface} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';

/** Enrich an archive from its own measured reference photo. No new image,
 * landmark fit, mouth texture or source rig is substituted at this boundary. */
export function withMeasuredMotion(manifest,geometry,measurement,evidenceSha256){
 const matches=(measurement.rows??[measurement]).filter(r=>r.imageSha256===manifest.sources[0].rgbSha256);
 if(matches.length!==1)throw Error('Exactly one reference-photo motion measurement required');
 const row=matches[0],result={...manifest,version:4,rendering:{...RENDERING_V4},nativeMouth:manifest.nativeMouth??null,motionRig:{kind:'measured-face-motion-v1',imageSha256:row.imageSha256,evidenceSha256,landmarks:row.landmarks}};
 validateManifest(result);
 const surface=compileContinuousSurface(result,geometry,result.motionRig);
 return {manifest:result,diagnostics:{maximumProjectionResidualPx:surface.maximumResidual,nativeDepth:surface.depth,productionAccepted:false}};
}
