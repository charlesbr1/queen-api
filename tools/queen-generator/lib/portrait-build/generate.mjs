import {acquireOralMaterials} from '../portrait-authoring/acquire-materials.mjs';
import {separateOralStrategy} from '../portrait-authoring/strategy.mjs';
import {progressJournal} from './progress-journal.mjs';
import {summarizeObservationQuality, generationEvidenceKind} from './quality-summary.mjs';
import {readNativeQuality} from './native-quality-summary.mjs';
import {failureDiagnostic} from './failure-diagnostic.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {generateQueenHead} from '../photo-pipeline/index.mjs';
import {fileRecord, readJson, freshJson, replaceState, verifyTree, fingerprint, tree} from '../photo-pipeline/lib/files.mjs';
import {requireThat, cancelled, safeError} from '../photo-pipeline/lib/errors.mjs';
import {runChild} from '../photo-pipeline/lib/process.mjs';
import {generateOralObservations} from '../portrait-authoring/index.mjs';
import {buildPortrait} from './build.mjs';
import {verifyBodyRecipeInput} from '../body-junction/author.mjs';
import {checkRuntimeImageRuntime} from './runtime-images.mjs';
import {completedNative} from './native-evidence.mjs';
import {calibrateAngularDomain} from './angular-domain.mjs';
import {decodeStableAppearance} from '../stable-appearance/codec.mjs';
import {calibrationIdentity, reusableCalibration, sealCalibration, generationTimings} from './job-state.mjs';
import {checkSubject, nativeJobPath, preparePortraitOptions, checkPortraitDestination} from './options.mjs';
export {checkSubject, nativeJobPath} from './options.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');

export async function checkAuthoring(photo, authoring) {
  const photoRecord = await fileRecord(photo);
  const {value, record} = await readJson(authoring);
  requireThat(value.schema === 'queen.portrait-authoring-inputs.v2' &&
    value.sourcePhotoSha256 === photoRecord.sha256, 'CONTRACT', 'Authoring inputs belong to another source photograph');
  checkSubject(value.subject);
  return {photoRecord, authoringRecord: record};
}

async function exists(file) {
  try { await fs.access(file); return true; } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Complete photo-to-portrait pipeline. Every subject generates its own oral
 * photographs and measured calibration. Resume is bound to the original source
 * and each native frame's verified recipe; it never imports an accepted pack.
 */
export async function generatePortrait({photo, subject = 'portrait', outputDir, runtime, template,
  nativeJob, observationCache, oralMaterialCache, bodyFoundation, cachedOnly = false, resume = false, resumeCheckpoint, oralObservationTimeoutMs, onProgress = () => {}, signal}) {
  cancelled(signal);
  const prepared=preparePortraitOptions({runtime,subject,nativeJob,observationCache,oralMaterialCache,
    cachedOnly,resume,resumeCheckpoint,oralObservationTimeoutMs});
  runtime=prepared.runtime;
  const {oralBudget,assemblyPolicy}=prepared;
  const out=await checkPortraitDestination(runtime,outputDir);
  await checkRuntimeImageRuntime(runtime,signal);
  const evidence = generationEvidenceKind({nativeJob,observationCache,oralMaterialCache,resume,runtime});
  const timings = generationTimings();
  const photoRecord = await fileRecord(photo);
  const bodyEvidence=bodyFoundation?await verifyBodyRecipeInput(bodyFoundation,{sourcePhotoSha256:photoRecord.sha256}):null;
  const identity = {schema: 'queen.current-portrait-job.v1', subject, photo: photoRecord, nativeJob: nativeJob ?? null, observationCache: observationCache ?? null,oralMaterialCache:oralMaterialCache??null,...(bodyEvidence?{bodyFoundation:bodyEvidence}:{}),...(cachedOnly?{cachedOnly:true}:{})};
  const codeInventory = async () => ({build: await tree(import.meta.dirname, {skip: ['__pycache__']}),
    observations: await tree(path.join(ROOT,'lib/portrait-authoring'), {skip:['__pycache__']}),
    body: await tree(path.join(ROOT,'lib/body-junction'),{skip:['__pycache__']}),
    reader: await tree(path.resolve(path.dirname(fileURLToPath(import.meta.resolve('../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs'))),'..'))});
  const generatorCode = await codeInventory();
  if (await exists(out)) {
    requireThat(resume, 'CONFIG', 'Existing portrait destination requires --resume');
    requireThat(fingerprint((await readJson(path.join(out, 'identity.json'))).value) === fingerprint(identity),
      'CACHE_CORRUPT', 'Portrait job identity differs');
  } else {
    await fs.mkdir(out, {mode: 0o700});
    await freshJson(path.join(out, 'identity.json'), identity);
  }
  if (await exists(path.join(out, 'result.json'))) {
    const result = (await readJson(path.join(out, 'result.json'))).value;
    requireThat(result.generatorCode && fingerprint(result.generatorCode) === fingerprint(generatorCode),
      'CACHE_CORRUPT', 'Completed portrait was built by a different generator; choose a new output job');
    await fileRecord(result.output, {packOutput: true, expected: {sha256: result.outputSha256}});
    return result;
  }
  const statusFile=path.join(out,'status.json'),notify=onProgress;
  const executionFile=path.join(out,'execution-'+randomUUID()+'.json');
  const execution={schema:'queen.portrait-execution.v1',startedAt:new Date().toISOString(),generatorCode,
    oralBudget,...(cachedOnly?{cachedOnly:true}:{}),resumeCheckpoint:resumeCheckpoint??null,resumed:Boolean(resume),nativeJobReused:Boolean(nativeJob),evidence,status:'running'};
  await freshJson(executionFile,execution);
  const nativeRoot = nativeJob ?? nativeJobPath(runtime, out);
  let currentStage='native';
  const progress=progressJournal(value=>replaceState(statusFile,value));
  onProgress=event=>{if(event.status==='running'){currentStage=event.stage;progress.record({status:'running',stage:currentStage});}notify(event);};
  progress.record({status:'running',stage:currentStage});await progress.flush();
  try {
  const native = await timings.run('native',async()=>nativeJob ? completedNative({nativeJob,photo}) : generateQueenHead({photo, outputDir: nativeRoot,
    runtime: {...runtime, resume: Boolean(nativeJob) || await exists(path.join(nativeRoot, 'head-job.json'))},
    template, signal, onProgress,resumeCheckpoint}));
  await progress.flush();
  requireThat(native.status === 'diagnostic' && native.completedStages.includes('compileStable'),
    'CONTRACT', 'Native generation did not complete');
  // Reject an older insufficient native capture before collecting the oral pose grid.
  calibrateAngularDomain((await decodeStableAppearance(await fs.readFile(native.output))).manifest.calibration);
  const {value: envelope} = await readJson(native.journal);
  requireThat(envelope.sha256 === fingerprint(envelope.state), 'CACHE_CORRUPT', 'Native journal checksum differs');
  const state = envelope.state;
  const nativeQuality = await readNativeQuality(nativeRoot,state);
  const measured = state.completed.find(row => row.stage === 'measureStable');
  requireThat(measured && state.input.sha256 === photoRecord.sha256, 'CONTRACT', 'Native photo identity differs');
  await verifyTree(path.join(nativeRoot, measured.attempt), measured.files, {packOutput: true});
  const expressionPreparation = state.completed.find(row => row.stage === 'prepareExpressions');
  requireThat(expressionPreparation, 'CONTRACT', 'Native expression media masters are missing');
  const expressionMasterMedia = path.join(nativeRoot, expressionPreparation.attempt, 'output/media.json');
  const preparation = state.completed.find(row => row.stage === 'preparePhoto');
  requireThat(preparation, 'CONTRACT', 'Original photographic crop is missing');
  await verifyTree(path.join(nativeRoot, preparation.attempt), preparation.files);
  const {value: preparedPhoto} = await readJson(path.join(nativeRoot, preparation.attempt, 'output/receipt.json'));
  requireThat(preparedPhoto.inputs.input.sha256 === photoRecord.sha256, 'CONTRACT', 'Photographic crop belongs to another portrait');
  const frontalCrop = await fileRecord(preparedPhoto.outputs.sourceCropRGB.path, {expected: preparedPhoto.outputs.sourceCropRGB});
  const observedPreparation = state.completed.find(row => row.stage === 'observedPrepare');
  requireThat(observedPreparation, 'CONTRACT', 'Measured photographic silhouettes are missing');
  await verifyTree(path.join(nativeRoot, observedPreparation.attempt), observedPreparation.files);
  const nativeMatting = path.join(nativeRoot, observedPreparation.attempt, 'output/observations.json');
  const observations = await timings.run('oral',()=>generateOralObservations({photo, subject, nativeJournal: native.journal,
    outputDir: path.join(out, 'oral'), runtime:{...runtime,recipe:{...runtime.recipe,oralObservationTimeoutMs:oralBudget.timeoutMs}}, observationCache, cachedOnly, signal, onProgress}));
  await progress.flush();
  const materials=separateOralStrategy(runtime.recipe.oralStrategy)?await timings.run('oralMaterials',()=>acquireOralMaterials({
    observations,sourcePhoto:photo,photoPreparation:path.join(nativeRoot,preparation.attempt,'output/receipt.json'),
    nativeSource:native.output,runtime,outputDir:path.join(out,'oral-materials'),cachedSourceUsed:Boolean(observationCache),materialCache:oralMaterialCache,cachedOnly,signal,onProgress})):null;
  await progress.flush();
  const sandbox = runtime.sandbox;
  const prefix = {executable: sandbox.executable, args: sandbox.args.map(arg =>
    arg.replaceAll('{writeRoot}', runtime.writeRoot).replaceAll('{sandboxProfile}', sandbox.profile))};
  const authoringRoot = path.join(out, 'authoring');
  const authoring = path.join(authoringRoot, 'inputs.json');
  let calibrationReused=false;
  await timings.run('calibration',async()=>{
    const identity=await calibrationIdentity({input:observations.input,oralDonor:materials?.donor,
      pythonDirectory:path.join(import.meta.dirname,'python'),executable:runtime.executables.pythonScientific});
    calibrationReused=await reusableCalibration(authoringRoot,identity);
    if (calibrationReused) return;
    if (await exists(authoringRoot)) await fs.rename(authoringRoot, authoringRoot + '-previous-' + randomUUID());
    onProgress({stage: 'calibratePortrait', status: 'running'});
    await runChild({executable: runtime.executables.pythonScientific,
      args: [path.join(import.meta.dirname, 'python/calibrate.py'), '--input', observations.input, '--output', authoringRoot,...(materials?['--oral-donor',materials.donor.path]:[])],
      prefix, env: {...runtime.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: path.join(ROOT, 'python')},
      cwd: out, signal, timeoutMs: 300000});
    await sealCalibration(authoringRoot,identity);
    onProgress({stage: 'calibratePortrait', status: 'complete'});
  });
  await progress.flush();
  await checkAuthoring(photo, authoring);
  const compiled = path.join(out, 'compiled');
  if (await exists(compiled)) await fs.rename(compiled, compiled + '-interrupted-' + Date.now());
  onProgress({stage: 'compilePortrait', status: 'running'});
  const receipt = await timings.run('assembly',()=>buildPortrait({source: native.output, photo, authoring, frontalCrop: frontalCrop.path, nativeMatting,
    measurements: path.join(nativeRoot, measured.attempt, 'output/native-poses.json'),
    outputDir: compiled, runtime, expressionMasterMedia, oralDonor:materials?.donor.path,bodyFoundation,
    measuredLipProfiles:assemblyPolicy.measuredLipProfiles,jawBoundaryRepair:assemblyPolicy.jawBoundaryRepair,signal, onProgress}));
  await progress.flush();
  await fileRecord(photo, {expected: photoRecord});
  requireThat(fingerprint(await codeInventory())===fingerprint(generatorCode),'CHANGED','Generator changed during the job');
  const result = {...native, schema: 'queen.head.result.v1', headOnly: false,
    completedStages: [...native.completedStages, 'qualifyOral', ...(materials?['acquireOralMaterials']:[]), 'calibratePortrait', 'compilePortrait'],
    output: receipt.output.path, outputSha256: receipt.output.sha256, portraitVersion: 1, format:receipt.format, readerVersion: '1.0.0',
    generatorCode,assemblyPolicy,
    metrics: {schema:'queen.portrait-timings.v1',...timings.snapshot(),resumed:Boolean(resume),nativeJobReused:Boolean(nativeJob),calibrationReused,
      nativeHistory:{createdAt:state.createdAt,finishedAt:state.completed.at(-1).completedAt,
        calendarSpanSeconds:(Date.parse(state.completed.at(-1).completedAt)-Date.parse(state.createdAt))/1000},
      oralJobHistory:{inferenceSeconds:observations.inferenceSeconds,cachedInferenceSeconds:observations.cachedInferenceSeconds,
        photographsGenerated:observations.generatedPhotographs,
        captionsGenerated:observations.generatedCaptions,captionInferenceSeconds:observations.captionInferenceSeconds},
      ...(materials?{oralMaterials:{attempts:materials.attempts.length,photographsGenerated:materials.attempts.filter(a=>a.image&&a.origin!=='cache').length,photographsReused:materials.attempts.filter(a=>a.image&&a.origin==='cache').length,inferenceSeconds:materials.attempts.reduce((s,a)=>s+(a.origin==='cache'?0:a.seconds??0),0),cachedInferenceSeconds:materials.attempts.reduce((s,a)=>s+(a.origin==='cache'?a.seconds??0:0),0),report:materials.report}}:{}),
      oralObservationsAccepted:observations.acceptedObservations,oralUniquePhotographs:observations.uniqueNativePhotographs,
      assemblyStagesSeconds:receipt.stagesSeconds,
      archiveBytes: receipt.output.bytes, posesChecked: receipt.posesChecked},
    autonomyEvidence: {...evidence,compiled:true,...(materials?{separateOralMaterials:{qualified:true,report:materials.report,visualAccepted:false}}:{}),native:nativeQuality,observations:summarizeObservationQuality((await readJson(observations.report)).value)},
    qualityReport: observations.report, nativeJournal: native.journal, executionJournal:executionFile,
    portraitReceipt: path.join(compiled, 'receipt.json')};
  await freshJson(result.output + '.receipt.json', {...result,
    output: {file: result.output, sha256: result.outputSha256, bytes: receipt.output.bytes}});
  await freshJson(path.join(out, 'result.json'), result);
  await replaceState(executionFile,{...execution,status:'complete',finishedAt:new Date().toISOString(),
    metrics:result.metrics,outputSha256:result.outputSha256});
  await replaceState(statusFile,{status:'complete',outputSha256:result.outputSha256});
  onProgress({stage: 'compilePortrait', status: 'complete'});
  return result;
  } catch(error) {
    // Settle every queued running snapshot before the terminal failure receipt.
    try {await progress.flush();} catch(writeError) {error=writeError;}
    const safe=safeError(error);
    const diagnosis = await failureDiagnostic({out, nativeRoot, stage:currentStage, error:safe, evidence});
    const diagnosticFile = path.join(out, 'failure-' + randomUUID() + '.json');
    await freshJson(diagnosticFile, diagnosis);
    await replaceState(executionFile,{...execution,status:safe.code==='CANCELLED'?'interrupted':'failed',
      finishedAt:new Date().toISOString(),metrics:timings.snapshot(),stage:currentStage,error:safe.code,diagnosticFile});
    await replaceState(statusFile,{status:safe.code==='CANCELLED'?'interrupted':'failed',stage:currentStage,error:safe.code,message:safe.message,diagnosticFile});
    throw error;
  }
}
