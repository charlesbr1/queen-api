import {validOralPromptTimeouts,validFixedOralPromptConfig} from './prompt-expansion.mjs';
import path from 'node:path';
import {assessReaderAperture,READER_APERTURE_CONTRACT} from './reader-aperture.mjs';
import {separateOralStrategy,qualifiedSeparatePose} from './strategy.mjs';
import fs from 'node:fs/promises';
import {readJson, fileRecord, canonical, sha} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';

const check = (condition, detail) => requireThat(condition, 'CACHE_CORRUPT', `Oral selection: ${detail}`);
const same = (a, b) => a !== undefined && b !== undefined && canonical(a) === canonical(b);
const sameImage = (a, b) => a?.path === b?.path && a?.sha256 === b?.sha256;
async function boundJson(record) {
  check(record?.path && record.sha256, 'missing bound evidence');
  return (await readJson(record.path, {expected: record, limit: 16 * 1024 * 1024})).value;
}

/** A new work must carry the consumer proof for the exact native fit it will
 * assemble. Historical work without this binding keeps its original contract. */
function verifyUpperMaterial({config, job, quality, row}) {
  if (!config.nativeUpperReference || job.kind !== 'grid' || job.angle !== 'front' ||
    job.frame.expression.jawOpen !== 1 || job.frame.expression.mouthWidth !== 0) return;
  const proof = quality.features?.upperMaterialSupport;
  check(proof?.kind === 'delivery-upper-material-probe-v1' && proof.status === 'accepted' &&
    proof.sourceRgbSha256 === row.rgb.sha256 && same(proof.nativeUpperReference,config.nativeUpperReference) &&
    /^[a-f0-9]{64}$/.test(proof.sourceChartSha256 ?? ''), `${job.key}: native upper material proof differs`);
}

/** Follow the caption proof to its actual text and image reference. Checking
 * only evidence.json leaves its unchanged hash valid after a nested file edit.
 * Historical receipts without PUP remain valid; no caption is invented. */
async function verifyPromptExpansion(record, photographed) {
  const evidence = await boundJson(record);
  if(evidence.schema==='queen.oral-fixed-prompt-evidence.v1'){
    check(validFixedOralPromptConfig(evidence.configuration)&&same(evidence.request,photographed)&&
      evidence.captionsGenerated===0&&evidence.seconds===0&&evidence.photographsGenerated===0&&
      sameImage(evidence.reference,photographed.input)&&typeof photographed.prompt==='string'&&
      photographed.prompt.trim().length>0&&photographed.prompt.length<=4096&&!photographed.prompt.includes('\0'),
      'fixed instruction or reference differs');
    await fileRecord(evidence.reference.path,{expected:evidence.reference});
    return;
  }
  const [binding, invocation, request, receipt] = await Promise.all(
    ['binding', 'invocation', 'request', 'receipt'].map(key => boundJson(evidence[key])));
  const config = binding.configuration;
  check(config?.schema === 'queen.oral-prompt-expansion.v1' &&
    validOralPromptTimeouts(config) &&
    same(binding.request, request) && same(invocation.binding, evidence.binding) &&
    same(invocation.request, evidence.request) && invocation.maximumSeconds === config.captionTimeoutSeconds,
  'caption invocation differs');
  check(request.schema === 'queen.flux3-prompt-input.v1' && request.frames?.length === 1 &&
    receipt.schema === 'queen.flux3-prompt-expansion.v1' && receipt.status === 'complete' &&
    same(receipt.request, evidence.request) && same(receipt.backend, config.backend) &&
    same(receipt.helper, config.helper) && receipt.photographsGenerated === 0 && receipt.frames?.length === 1 &&
    receipt.recipe?.policy === 'bfl-i2i-mlx-greedy-language-q4-v1', 'caption receipt differs');
  const input = request.frames[0], output = receipt.frames[0];
  check(input.id === photographed.id && output.id === input.id && output.instruction === input.prompt &&
    input.references?.length === 1 && output.references?.length === 1 &&
    sameImage(input.references[0], photographed.input) && same(output.references[0].source, input.references[0]) &&
    same(output.caption, evidence.caption) && Number.isSafeInteger(output.generatedTokens) &&
    output.generatedTokens >= 1 && output.generatedTokens <= 3584 && Number.isFinite(output.seconds) && output.seconds >= 0,
  'caption source or completion differs');
  for (const item of [config.backend, config.helper, config.interpreter, config.environment,
    ...(config.support ?? []), input.references[0], output.references[0].captionInput, evidence.caption]) {
    check(item?.path && item.sha256, 'missing caption source record');
    await fileRecord(item.path, {expected:item});
  }
  const bytes = await fs.readFile(evidence.caption.path);
  check(sha(bytes) === evidence.caption.sha256, 'caption changed while reading');
  const caption = new TextDecoder('utf-8', {fatal:true}).decode(bytes).trim();
  check(caption.length > 0 && caption.length <= 4096 && caption === photographed.prompt,
    'photographic prompt differs from complete caption');
}

/** Read the selected observation without relabelling cache aliases. A material
 * role may reuse a grid photo, but its own qualified decision must bind it. */
async function readAcquiredObservation({root, config, job, frame, allowRejected = false}) {
  check(/^[a-z0-9-]+$/.test(job.key), 'invalid role key');
  check(frame?.key === job.key && frame.status === 'accepted' &&
    Number.isSafeInteger(frame.acceptedAttempt) && frame.acceptedAttempt > 0,
  `${job.key}: missing accepted attempt`);
  const attempt = frame.attempts?.[frame.acceptedAttempt - 1];
  check(attempt?.attempt === frame.acceptedAttempt && (attempt.status === 'accepted' || allowRejected && attempt.status === 'rejected'), `${job.key}: selected attempt differs`);
  const decisionPath = path.join(root, 'attempts', job.key, String(frame.acceptedAttempt - 1), 'decision.json');
  const {record: decisionRecord, value: decision} = await readJson(decisionPath);
  check(same(decision, attempt.evidence), `${job.key}: summary differs from selected decision`);
  const [measurement, quality, request, receipt] = await Promise.all(
    ['measurement', 'quality', 'request', 'receipt'].map(key => boundJson(decision[key])));
  await fileRecord(decision.image.path, {expected: decision.image});
  if (decision.feedback) await boundJson(decision.feedback);
  check(measurement.schema === 'queen.native-mouth-grid.measurements.v1' && measurement.rows?.length === 2 &&
    measurement.sourceRgbEdited === false && measurement.geometryEdited === false,
  `${job.key}: invalid measured pair`);
  const [reference, row] = measurement.rows;
  check(reference.reference === true && row.reference === false && row.id === attempt.sourceId &&
    sameImage(row.rgb, decision.image), `${job.key}: measured photo differs`);
  check(sameImage(reference.rgb, {path: job.referenceNode.image, sha256: job.referenceNode.sha256}) &&
    sameImage(measurement.reference, reference.rgb), `${job.key}: reference photo differs`);
  await fileRecord(reference.rgb.path, {expected: reference.rgb});
  check(same(measurement.manifest, decision.request) && same(measurement.generationReceipt, decision.receipt),
    `${job.key}: measurement inputs differ`);
  check(quality.schema === 'queen.oral-frame-quality.v1' && quality.policy?.schema === 'queen.oral-quality-policy.v1' &&
    quality.status === attempt.status && (quality.status === 'accepted' ? quality.reasons?.length === 0 : same(quality.reasons, attempt.reasons)) && quality.id === row.id &&
    quality.sourceSha256 === row.rgb.sha256 && same(quality.metrics, attempt.metrics), `${job.key}: quality decision differs`);
  check(request.schema === 'queen.face.expression-input.v1' && request.frames?.length === 1 &&
    request.rootPhoto?.sha256 === config.rootPhoto.sha256, `${job.key}: request identity differs`);
  const requested = request.frames[0];
  if(validFixedOralPromptConfig(config.promptExpansion)&&attempt.cache!==true){
    check(decision.promptExpansion,'missing fixed prompt proof for a new photograph');
    const fixed=await boundJson(decision.promptExpansion);
    check(fixed.schema==='queen.oral-fixed-prompt-evidence.v1'&&same(fixed.configuration,config.promptExpansion),
      'new fixed prompt policy differs from its work');
  }
  if (decision.promptExpansion) await verifyPromptExpansion(decision.promptExpansion, requested);
  // Native cache compatibility is defined by bytes, not a work-directory
  // pathname. Verify both files; retain the original path in every receipt.
  check(requested.id === row.id && requested.input?.sha256 === job.frame.input?.sha256 &&
    same(requested.expression, job.frame.expression), `${job.key}: requested role differs`);
  await fileRecord(job.frame.input.path, {expected:job.frame.input});
  await fileRecord(requested.input.path, {expected:requested.input});
  check(receipt.schema === 'queen.face.expression-generation.v1' && receipt.status === 'complete' &&
    receipt.rootPhoto?.sha256 === config.rootPhoto.sha256 && Array.isArray(receipt.frames), `${job.key}: native receipt differs`);
  const generated = receipt.frames.filter(f => f.id === row.id && f.sha256 === row.rgb.sha256 && f.rgb === row.rgb.path);
  check(generated.length === 1 && generated[0].prompt === requested.prompt &&
    same(generated[0].expression, requested.expression) && sameImage(generated[0].input, requested.input),
  `${job.key}: native photograph does not match its request`);
  if(job.readerAperture){
    check(job.readerAperture===READER_APERTURE_CONTRACT&&job.angle==='front'&&job.kind==='grid','invalid reader aperture scope');
    const proof=assessReaderAperture(row,reference);
    check(proof.status==='accepted'&&same(proof,quality.features?.readerApertureSupport),`${job.key}: reader aperture support differs`);
  }
  return {decision: decisionRecord, reference, row, quality};
}

/** A bank address can differ from the acquisition request only through this
 * authenticated two-role transaction. Raw rows and native receipts stay intact. */
export async function readAcceptedObservation(args) {
  const {root, config, job, frame, report} = args;
  if (!frame?.roleAssignment) {
    const separated=separateOralStrategy(config.oralStrategy);
    const {quality, ...result} = await readAcquiredObservation({...args,allowRejected:separated});
    if(separated){
      check(job.kind==='grid'&&qualifiedSeparatePose(quality)&&same(frame.attempts[frame.acceptedAttempt-1].components,quality.components)&&same(frame.poseAdmission,
        {kind:'separate-pose-v1',status:'accepted',materialStatus:'pending',sourceSha256:result.row.rgb.sha256}),
        'independent pose admission differs; material is still pending');
    } else verifyUpperMaterial({config,job,quality,row:result.row});
    return result;
  }
  check(!separateOralStrategy(config.oralStrategy),'legacy role reassignment cannot grant separate pose admission');
  const proof = frame.roleAssignment, assignment = await boundJson(proof);
  const input = await boundJson(assignment.request);
  check(assignment.schema === 'queen.oral-opening-assignment.v1' && assignment.status === 'accepted' &&
    assignment.sourceRgbEdited === false && assignment.geometryEdited === false &&
    input.jobs?.length === 2 && input.sourceDecisions?.length === 2 && Array.isArray(input.closedDecisions) &&
    input.closedDecisions.length <= 1 && assignment.assignments?.length === 2, 'invalid paired assignment');
  for (const record of [assignment.helper, assignment.qualityHelper]) {
    check(config.sources?.some(s => same(s,record)), 'assignment code is not bound to this work');
    await fileRecord(record.path,{expected:record});
  }
  check(input.materialNode === config.materialNode && same(input.nativeUpperReference??null,config.nativeUpperReference??null), 'assignment material runtime or native reference differs from work');
  const jobs = input.jobs.map(j => config.jobs.find(c => c.key === j.key));
  check(jobs.every((j,i) => j && same(j,input.jobs[i])), 'assignment roles differ from work');
  const [small, opened] = jobs;
  check(small.kind === 'grid' && opened.kind === 'grid' && small.angle === opened.angle && small.group === opened.group &&
    same(small.referenceNode,opened.referenceNode) && small.frame.input.sha256 === opened.frame.input.sha256 &&
    small.frame.expression.jawOpen === .5 && opened.frame.expression.jawOpen === 1 &&
    small.frame.expression.mouthWidth === opened.frame.expression.mouthWidth && jobs.some(j=>j.key===job.key),
  'assignment must be a same-width small/open pair');
  const sources = [];
  for (const [i, sourceJob] of jobs.entries()) {
    const sourceFrame = report?.frames.find(f=>f.key===sourceJob.key);
    check(sourceFrame?.status === 'accepted' && same(sourceFrame.roleAssignment,proof), 'paired selection is not atomic');
    const source = await readAcquiredObservation({root,config,job:sourceJob,frame:sourceFrame,allowRejected:i===0});
    check(same(source.decision,input.sourceDecisions[i]), 'assignment source decision differs');
    check(source.row.id === sourceJob.frame.id && source.row.opening === sourceJob.frame.expression.jawOpen &&
      source.row.width === sourceJob.frame.expression.mouthWidth, 'assignment original address differs');
    sources.push(source);
  }
  check(same(sources[0].reference,sources[1].reference) && same(assignment.reference,sources[0].reference) &&
    sources[0].row.rgb.sha256 !== sources[1].row.rgb.sha256 && sources[0].quality.status === 'rejected' &&
    sources[0].quality.reasons.length > 0 && sources[0].quality.reasons.every(r=>r.code==='speech-phase-order') &&
    sources[1].quality.status === 'accepted' && sources.every(s=>same(s.quality.policy,assignment.policy)),
  'assignment cannot excuse another photographic failure');
  const closed = [assignment.reference];
  for (const decision of input.closedDecisions) {
    const candidates = config.jobs.filter(j=>j.kind==='grid' && j.angle===small.angle &&
      j.frame.expression.jawOpen===0 && j.frame.expression.mouthWidth===small.frame.expression.mouthWidth);
    check(candidates.length===1,'assignment closed neighbour is ambiguous');
    const closedJob = candidates[0], closedFrame = report.frames.find(f=>f.key===closedJob.key);
    check(!closedFrame?.roleAssignment,'closed roles cannot be reassigned');
    const selected = await readAcquiredObservation({root,config,job:closedJob,frame:closedFrame});
    check(same(selected.decision,decision) && same(selected.reference,assignment.reference), 'assignment closed evidence differs');
    closed.push(selected.row);
  }
  check(small.frame.expression.mouthWidth===0 || closed.length===2,'assignment lacks its closed neighbour');
  const width = assignment.reference.mouth?.outerWidthPx, margin = assignment.policy.minimumOpeningStepRelative*width;
  check(Number.isFinite(width) && width>=16 && Number.isFinite(margin) && margin>0,'assignment lacks measured aperture bounds');
  for (const [i,target] of jobs.entries()) {
    const item=assignment.assignments[i], source=sources[1-i];
    const row={...source.row,id:target.frame.id,opening:target.frame.expression.jawOpen,width:target.frame.expression.mouthWidth};
    check(item.targetKey===target.key && same(item.sourceDecision,source.decision) && same(item.row,row),
      'assignment changed geometry or provenance instead of its bank address');
    const q=item.quality;
    check(q.schema==='queen.oral-frame-quality.v1' && q.status==='accepted' && q.reasons?.length===0 &&
      same(q.policy,assignment.policy) && q.id===row.id && q.sourceSha256===row.rgb.sha256 &&
      q.metrics.openingPixels===row.mouth.centralOpeningPx, 'assignment role was not qualified');
    verifyUpperMaterial({config,job:target,quality:q,row});
    const gap=row.mouth.centralOpeningPx;
    const minimum=(i===0?assignment.policy.smallGapRelative:row.width===-1?assignment.policy.openNarrowGapRelative:assignment.policy.openGapRelative)*width;
    check(gap>=minimum && gap<=assignment.policy.maximumGapRelative*width &&
      closed.filter(c=>c.width===row.width).every(c=>gap-c.mouth.centralOpeningPx>margin),
    'assignment changed the aperture gates');
  }
  check(assignment.assignments[1].row.mouth.centralOpeningPx-assignment.assignments[0].row.mouth.centralOpeningPx>margin,
    'assignment still has conflicting opening order');
  const selected=assignment.assignments.find(a=>a.targetKey===job.key);
  return {decision:proof,reference:assignment.reference,row:selected.row};
}

/** Before calibration, require grouped rows to be the exact qualified rows.
 * Recomputing a grouped file's hash cannot bless a swapped or edited selection.
 * This verifies provenance; it neither reruns nor relaxes photographic gates. */
export async function verifyObservationSelection({input, config, report}) {
  const root = path.dirname(input), measured = (await readJson(input)).value;
  const jobs = config.jobs, groups = config.groups;
  const separated=separateOralStrategy(config.oralStrategy),count=separated?40:44,groupCount=separated?5:9;
  if(separated)check(measured.oralStrategy===config.oralStrategy&&report.oralStrategy===config.oralStrategy&&
    measured.materialStatus==='pending-independent-acquisition'&&report.materialStatus==='pending-independent-acquisition'&&
    report.publicationReady===false&&jobs.every(j=>j.kind==='grid'), 'separate pose evidence cannot certify material');
  check(config.schema === 'queen.observation-work.v1' && jobs?.length === count &&
    new Set(jobs.map(j => j.key)).size === count && groups?.length === groupCount && new Set(groups).size === groupCount &&
    jobs.every(j => groups.includes(j.group)), 'complete role configuration required');
  check(report.status === 'complete' && report.acceptedObservations === count && report.frames?.length === count &&
    new Set(report.frames.map(f => f.key)).size === count && !report.rejectedRoles?.length, 'complete quality report required');
  check(measured.schema === (separated?'queen.oral-observations.v2':'queen.oral-observations.v1') && measured.subject === config.subject &&
    same(measured.source, config.source) && measured.acceptedObservations === count &&
    measured.qualityPolicy === 'queen.oral-quality-policy.v1' && measured.measurements?.length === groups.length,
  'measured input identity differs');
  await fileRecord(config.source.path, {expected: config.source});
  await fileRecord(config.rootPhoto.path, {expected: config.rootPhoto});
  const selected = new Map();
  for (const job of jobs) selected.set(job.key, await readAcceptedObservation({root, config, job,
    frame: report.frames.find(f => f.key === job.key),report}));
  for (const [index, group] of groups.entries()) {
    const entry = measured.measurements[index];
    check(entry.angle === group && entry.file === path.join(root, group + '.json'), 'group identity differs');
    const combined = await boundJson({path: entry.file, sha256: entry.sha256});
    const observations = jobs.filter(j => j.group === group).map(j => selected.get(j.key));
    check(observations.length > 0 && combined.schema === 'queen.native-mouth-grid.measurements.v1' &&
      combined.sourceRgbEdited === false && combined.geometryEdited === false, `${group}: invalid grouped measurements`);
    check(observations.every(o => same(o.reference, observations[0].reference)), `${group}: reference measurements disagree`);
    check(same(combined.rows, [observations[0].reference, ...observations.map(o => o.row)]), `${group}: grouped rows differ from accepted decisions`);
    check(same(combined.observationEvidence, observations.map(o => o.decision)), `${group}: selected decision inventory differs`);
  }
  const unique = new Set([...selected.values()].map(o => o.row.rgb.sha256)).size;
  check(measured.uniqueNativePhotographs === unique && report.uniqueNativePhotographs === unique, 'unique photograph count differs');
  return {acceptedObservations: selected.size, uniqueNativePhotographs: unique, groups: groups.length};
}
