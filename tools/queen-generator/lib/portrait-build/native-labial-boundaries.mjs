import fs from 'node:fs/promises';
import {fileRecord, readJson, canonical, sha} from '../photo-pipeline/lib/files.mjs';
import {commonCanthalFrame} from '../../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {toFeaturePoint, fromFeaturePoint} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {usesNativeExteriorTransport} from '../../../../packages/queen-client/src/head/stable-appearance/observed-mobile-labial.mjs';

const need = (v, m) => { if (!v) throw new RangeError(m); };
const finite = v => typeof v === 'number' && Number.isFinite(v);
const same = (a, b) => canonical(a) === canonical(b);
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const exact = (v, keys) => v && !Array.isArray(v) && same(Object.keys(v).sort(), keys.toSorted());
const TRACE_KEYS = ['kind', 'native', 'sourceRgbSha256', 'size', 'coordinateConvention', 'pointDefinition', 'interpolation', 'contact', 'upper', 'lower', 'uncertaintyNativePx', 'commissureUncertaintyNativePx'];

function ordinate(curve, x) {
 let i = 0;
 while (i < curve.length - 2 && x > curve[i + 1][0]) i++;
 const a = curve[i], b = curve[i + 1];
 if (x === a[0]) return a[1]; if (x === b[0]) return b[1];
 const t = (x - a[0]) / (b[0] - a[0]); return (1 - t) * a[1] + t * b[1];
}

/** Mobile lip/contents occlusion is a separate observable from photographic
 * alpha support and rigid incisal edges. Shared corners are reviewed intervals,
 * never inferred from an alpha threshold. No native pixels are changed here. */
export function validateNativeLabialBoundaryTrace(t) {
 need(exact(t, TRACE_KEYS) && t.kind === 'observed-native-mobile-labial-boundary-v1', 'Native mobile labial trace required');
 need(hash(t.sourceRgbSha256) && t.coordinateConvention === 'pixel-centres' && t.pointDefinition === 'mobile-lip-oral-contents-occlusion' && t.interpolation === 'piecewise-linear', 'Unknown labial observable or coordinates');
 need(Array.isArray(t.size) && t.size.length === 2 && t.size.every(v => Number.isInteger(v) && v >= 2 && v <= 8192), 'Native labial image size required');
 need(typeof t.contact === 'boolean' && [t.uncertaintyNativePx, t.commissureUncertaintyNativePx].every(v => finite(v) && v > 0 && v <= Math.max(...t.size)), 'Explicit lip and commissure uncertainty required');
 for (const c of [t.upper, t.lower]) {
  need(Array.isArray(c) && c.length >= 5 && c.length <= 1024, 'Labial trace point budget exceeded');
  for (const [i, p] of c.entries()) need(Array.isArray(p) && p.length === 2 && p.every((v, k) => finite(v) && v >= 0 && v < t.size[k]) && (!i || p[0] > c[i - 1][0]), 'Native labial graph folds or leaves the image');
 }
 need(same(t.upper[0], t.lower[0]) && same(t.upper.at(-1), t.lower.at(-1)), 'Two shared observed commissures required');
 const xs = [...new Set([...t.upper, ...t.lower].map(p => p[0]))].toSorted((a, b) => a - b);
 // The difference is linear between every pair of union knots. Testing the
 // knots therefore checks the entire annotated domain, without a tolerance.
 for (const x of xs) need(ordinate(t.lower, x) >= ordinate(t.upper, x), 'Native mobile labial branches cross');
 if (t.contact) need(same(t.upper, t.lower), 'Closed trace must retain one common contact proxy');
 else need(xs.some(x => ordinate(t.lower, x) > ordinate(t.upper, x)), 'Open trace has no observed cavity');
 return t;
}

/** Authoring only: verify exact source files and replay native pixel centres
 * through source canthi into the approved portrait frame. A pilot can contain
 * one view/width triplet; its coverage is reported explicitly, never promoted
 * to a complete production contract. No finished .queen is an input. */
export async function loadNativeLabialBoundaryCatalog(file, rows, {referenceRow, referenceMeasurement, referenceFrame}) {
 need(referenceRow?.reference === true && hash(referenceRow.rgb?.sha256), 'Approved native reference measurement required');
 need(Array.isArray(referenceFrame) && referenceFrame.length === 4 && referenceFrame.every(v => finite(v) && Math.fround(v) === v) && Math.hypot(...referenceFrame.slice(2)) > 1, 'Exact labial reference frame required');
 const referenceCanthalFrame = Array.from(commonCanthalFrame(referenceRow.landmarks));
 const records = new Map();
 async function check(record, json = false) {
  need(exact(record, ['path', 'sha256', 'bytes']) && typeof record.path === 'string' && hash(record.sha256) && Number.isSafeInteger(record.bytes) && record.bytes > 0, 'Bound native labial file required');
  const prior = records.get(record.path); need(!prior || same(prior, record), 'Conflicting native labial file binding');
  const result = json ? await readJson(record.path, {expected:record}) : await fileRecord(record.path, {expected:record, limit:64 * 1024 * 1024});
  records.set(record.path, json ? result.record : result); return json ? result.value : result;
 }
 const input = await readJson(file), c = input.value; records.set(input.record.path, input.record);
 need(exact(c, ['kind', 'baseRgbSha256', 'observations',...(Object.hasOwn(c,'exteriorTransport')?['exteriorTransport']:[])]) && c.kind === 'observed-native-mobile-labial-catalog-v1' && c.baseRgbSha256 === referenceRow.rgb.sha256 && Array.isArray(c.observations) && c.observations.length > 0 && c.observations.length <= 45, 'Invalid native mobile labial catalogue');
 if(Object.hasOwn(c,'exteriorTransport'))need(usesNativeExteriorTransport(c.exteriorTransport)&&c.observations.length===45,'Native exterior transport requires the explicit complete material grid');
 const referenceData = await check(referenceMeasurement, true);
 need(referenceData.rows?.some(r => same(r, referenceRow)), 'Native labial reference measurement was substituted');
 need(['yaw','pitch','roll'].every(k => finite(referenceRow.angles?.[k])), 'Measured native reference pose required');
 const seen = new Set(), seenPhotos = new Set(), observations = [];
 for (const e of c.observations) {
  need(exact(e, ['view', 'width', 'opening', 'sourceRgbSha256', 'trace', 'review', 'normalization', 'measurement']), 'Unknown native labial catalogue entry');
  need(Number.isInteger(e.view) && e.view >= 0 && e.view <= 4 && [-1,0,1].includes(e.width) && [0,.5,1].includes(e.opening) && hash(e.sourceRgbSha256), 'Invalid native labial source node');
  const key = [e.view, e.width, e.opening].join(':'); need(!seen.has(key), 'Duplicate native labial node'); seen.add(key);
  need(!seenPhotos.has(e.sourceRgbSha256), 'A photograph cannot fill multiple native labial nodes'); seenPhotos.add(e.sourceRgbSha256);
  const matches = rows.filter(r => r.view === e.view && r.width === e.width && r.opening === e.opening && r.rgb?.sha256 === e.sourceRgbSha256);
  need(matches.length === 1, 'Native labial measurement/source differs'); const row = matches[0];
  need(['yaw','pitch','roll'].every(k => finite(row.angles?.[k])), 'Measured native source pose required');
  const yaw = row.angles.yaw - referenceRow.angles.yaw, pitch = row.angles.pitch - referenceRow.angles.pitch;
  const direction = e.view === 0 ? Math.abs(yaw) <= 3 && Math.abs(pitch) <= 3 : e.view === 1 ? yaw < 0 && Math.abs(yaw) > Math.abs(pitch) : e.view === 2 ? pitch < 0 && Math.abs(pitch) > Math.abs(yaw) : e.view === 3 ? yaw > 0 && Math.abs(yaw) > Math.abs(pitch) : pitch > 0 && Math.abs(pitch) > Math.abs(yaw);
  need(direction, 'Native labial source pose does not match its declared view');
  const measurement = await check(e.measurement, true);
  need(measurement.rows?.some(r => same(r, Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'view')))), 'Native labial measurement row was substituted');
  const t = validateNativeLabialBoundaryTrace(await check(e.trace, true)), review = await check(e.review, true), n = await check(e.normalization, true);
  need(t.sourceRgbSha256 === e.sourceRgbSha256 && t.contact === (e.opening === 0), 'Native trace does not describe its node');
  need(review.kind === 'observed-native-mobile-labial-review-v1' && same(review.trace, e.trace) && same(review.native, t.native) && review.pointDefinition === t.pointDefinition && review.fullWidthVisuallyReviewed === true && review.commissuresVisuallyReviewed === true && review.supportAlphaUsedAsAnatomy === false && review.uncertaintyNativePx === t.uncertaintyNativePx && review.commissureUncertaintyNativePx === t.commissureUncertaintyNativePx, 'Bound full-width mobile lip review required');
  need(n.schema === 'queen.assisted-photo-normalization.v1' && n.operation === 'square-lanczos-to-768-v1' && same(n.source, t.native) && n.output?.sha256 === e.sourceRgbSha256 && n.originalPreserved === true && n.creativeRetouch === false, 'Native labial normalization differs');
  for (const [r, size] of [[t.native,t.size], [n.output,[768,768]]]) {
   await check(r); const b = await fs.readFile(r.path);
   need(b.length === r.bytes && sha(b) === r.sha256 && b.length >= 24 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && b.subarray(12,16).toString() === 'IHDR' && same([b.readUInt32BE(16),b.readUInt32BE(20)],size), 'Native labial PNG dimensions/integrity differ');
  }
  await check(n.helper); await check(review.overlay);
  const sourceCanthalFrame = Array.from(commonCanthalFrame(row.landmarks));
  const convert = p => {
   const q = p.map((v,k) => (v + .5) * 768 / t.size[k] - .5);
   const head = toFeaturePoint(fromFeaturePoint(toFeaturePoint(q, sourceCanthalFrame), referenceCanthalFrame), referenceFrame);
   const value = head.map(Math.fround);
   need(value.every(v => finite(v) && Math.abs(v) <= 4), 'Native labial coordinates overflow the runtime frame'); return value;
  };
  // Coincident contact segments must have identical vertices before Float32
  // conversion. Independently quantizing different subdivisions of the same
  // native line can otherwise turn exact contact into a microscopic crossing.
  // Insert only existing native vertices lying exactly on the other branch;
  // neither the photographic polyline nor the strict crossing test changes.
  const contactBranches = [t.upper, t.lower].map((curve, branch) => {
   const other = branch === 0 ? t.lower : t.upper;
   const additions = other.filter(p => !curve.some(q => q[0] === p[0]) && ordinate(curve, p[0]) === p[1]);
   return [...curve, ...additions].toSorted((a,b) => a[0]-b[0]).map(convert);
  });
  observations.push({view:e.view,width:e.width,opening:e.opening,sourceRgbSha256:e.sourceRgbSha256,nativeSha256:t.native.sha256,evidenceSha256:e.trace.sha256,reviewSha256:e.review.sha256,nativeSize:t.size,uncertaintyNativePx:t.uncertaintyNativePx,commissureUncertaintyNativePx:t.commissureUncertaintyNativePx,sourceCanthalFrame,sourceAngles:structuredClone(row.angles),upper:contactBranches[0],lower:contactBranches[1],nativeUpper:t.upper,nativeLower:t.lower});
 }
 const groups = new Map(); for (const o of observations) { const k = [o.view,o.width].join(':'); groups.set(k,[...(groups.get(k) ?? []),o]); }
 const poseSpans = [];
 for (const [key, group] of groups) {
  need(group.length === 3 && [0,.5,1].every(o => group.some(r => r.opening === o)), 'Every measured view/width requires closed, small and open photos');
  const spans = Object.fromEntries(['yaw','pitch','roll'].map(k => { const a = group.map(r => r.sourceAngles?.[k]); need(a.every(finite), 'Measured native pose required'); return [k,Math.max(...a)-Math.min(...a)]; }));
  need(Object.values(spans).every(v => v <= 3), 'Native labial source pose drift exceeds 3 degrees'); poseSpans.push({viewWidth:key,spans});
 }
 for (const record of records.values()) await fileRecord(record.path, {expected:record, limit:64 * 1024 * 1024});
 return {kind:'verified-native-mobile-labial-measurements-v1',...(Object.hasOwn(c,'exteriorTransport')?{exteriorTransport:c.exteriorTransport}:{}),baseRgbSha256:c.baseRgbSha256,referenceFrame:[...referenceFrame],referenceCanthalFrame,observations,coverage:{completeFiveView:observations.length===45&&[0,1,2,3,4].every(v=>[-1,0,1].every(w=>groups.has([v,w].join(':')))),viewWidths:[...groups.keys()],completeNeutralWide:observations.length >= 24 && [1,2,3,4].every(v => [0,1].every(w => groups.has([v,w].join(':')))),completeAngular:observations.length >= 36 && [1,2,3,4].every(v => [-1,0,1].every(w => groups.has([v,w].join(':'))))},poseSpans,catalog:input.record,records:[...records.values()],photoPixelsChanged:false,alphaSupportBoundary:false,productionAccepted:false};
}

/** Native pixel-space endpoints for lip texture preparation. Keeping a
 * separate typed sidecar avoids relabelling an alpha support contour as a lip
 * edge or changing any raw landmark/photograph row. A complete five-view grid
 * uses its measured contact trace for closed materials as well. */
export async function nativeLabialMaterialBoundaries(measured){
 need(measured?.kind==='verified-native-mobile-labial-measurements-v1'&&measured.coverage.completeAngular&&(measured.observations.length===36||(measured.coverage.completeFiveView&&measured.observations.length===45)),'Complete measured mobile lip grid required for material preparation');
 const catalog=(await readJson(measured.catalog.path,{expected:measured.catalog})).value,views={};
 const full=measured.coverage.completeFiveView;
 for(const view of full?[0,1,2,3,4]:[1,2,3,4]){
  views[view]=[];
  for(const o of measured.observations.filter(o=>o.view===view&&(full||o.opening>0))){
   const e=catalog.observations.find(e=>e.view===view&&e.width===o.width&&e.opening===o.opening&&e.sourceRgbSha256===o.sourceRgbSha256);
   need(e&&e.trace.sha256===o.evidenceSha256&&e.review.sha256===o.reviewSha256,'Mobile lip material input lost its reviewed native trace');
   const convert=p=>p.map((v,k)=>(v+.5)*768/o.nativeSize[k]-.5);
   views[view].push({width:o.width,opening:o.opening,sourceRgbSha256:o.sourceRgbSha256,boundary:{kind:'reviewed-native-mobile-labial-chart-v1',sourceRgbSha256:o.sourceRgbSha256,trace:e.trace,review:e.review,normalization:e.normalization,nativeSize:o.nativeSize,upper768:o.nativeUpper.map(convert),lower768:o.nativeLower.map(convert)}});
  }
  need(views[view].length===(full?9:6),'Complete acquired mobile lip materials required per view');
 }
 return views;
}
