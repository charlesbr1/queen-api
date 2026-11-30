import path from 'node:path';
import {readJson} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';

/** Read only the bounded frontal support used by lip calibration. Complete
 * photographic registration probes stay external in measurements.json. */
export async function readPhotographicLipSupport(directory,metadata,{reviewedRows=[]}={}){
 const {value}=await readJson(path.join(directory,'lip-support.json'));
 const anchor=metadata.anchors?.[0],support=value?.outerLipSupport;
 requireThat(value&&Object.keys(value).sort().join(',')==='evidenceSha256,outerLipSupport,referenceRgbSha256,schema'&&
  value.schema==='queen.photographic-outer-lip-support.v1'&&
  value.referenceRgbSha256===anchor?.referenceRgbSha256&&value.evidenceSha256===anchor?.evidenceSha256,
  'CONTRACT','Photographic outer lip support belongs to another preparation');
 const expected=new Set(anchor.nodes.filter(n=>n.sourceRgbSha256!==anchor.referenceRgbSha256).map(n=>n.sourceRgbSha256));
 requireThat(expected.size===8,
  'CONTRACT','Eight measured frontal lip support rows required');
 // A visually reviewed exterior already supplies its measured landmarks.
 // The extractor deliberately does not run the colour search on that row.
 // Account for those exact source bindings instead of inventing zero offsets.
 for(const row of reviewedRows.filter(r=>!r.reference&&r.observedExternalLipBoundary?.fullContourReviewed)){
  requireThat(row.observedExternalLipBoundary.sourceRgbSha256===row.rgb.sha256&&expected.delete(row.rgb.sha256),
   'CONTRACT','Duplicate or foreign reviewed frontal exterior');
 }
 requireThat(Array.isArray(support)&&support.length===expected.size,
  'CONTRACT','Every unreviewed frontal exterior requires measured photometric support');
 for(const row of support){
  requireThat(row&&expected.delete(row.sourceRgbSha256),'CONTRACT','Missing, duplicate or foreign frontal lip support');
 }
 return support;
}
