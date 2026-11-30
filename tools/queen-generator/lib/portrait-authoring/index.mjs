import {separateOralStrategy} from './strategy.mjs';
import {READER_APERTURE_CONTRACT} from './reader-aperture.mjs';
import {oralObservationBudget} from '../photo-pipeline/lib/execution-budgets.mjs';
import {verifyObservationSelection} from './selection-evidence.mjs';
import {fixedOralPrompt,isFixedOralPromptPolicy} from './fixed-prompts.mjs';
import {bindOralPromptExpansion} from './prompt-expansion.mjs';
import {scheduleObservationJobs} from './schedule.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileRecord, readJson, freshJson, replaceState, fingerprint, noLinks, within, verifyTree, tree} from '../photo-pipeline/lib/files.mjs';
import {requireThat, cancelled} from '../photo-pipeline/lib/errors.mjs';
import {runChild} from '../photo-pipeline/lib/process.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
export const ANGLES = Object.freeze(['front', 'left', 'up', 'right', 'down']);
const exists = async file => {try {await fs.access(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
async function exact(file, value) {
  if (await exists(file)) requireThat(fingerprint((await readJson(file,{limit:16*1024*1024})).value)===fingerprint(value),
    'CACHE_CORRUPT','Observation job recipe changed; choose a fresh destination');
  else await freshJson(file,value);
}

export async function readObservationCache(file, rootPhoto) {
  if (!file) return [];
  const {value:cache}=await readJson(file);
  requireThat(cache.schema==='queen.oral-photo-cache.v1'&&Array.isArray(cache.receipts)&&cache.receipts.length<=512,
    'CONFIG','A bounded native photograph cache inventory is required');
  for (const entry of cache.receipts) {
    requireThat(['grid','mandible','floor'].includes(entry.kind)&&entry.receipt?.path,'CONFIG','Explicit cached observation role required');
    await fileRecord(entry.receipt.path,{expected:entry.receipt});
    const {value:receipt}=await readJson(entry.receipt.path);
    requireThat(receipt.schema==='queen.face.expression-generation.v1'&&receipt.status==='complete'&&
      Array.isArray(receipt.frames)&&receipt.frames.length>0&&receipt.frames.length<=512,
      'CACHE_CORRUPT','Completed native photograph receipts required');
    // A fresh native job can stage identical source bytes at a new path.
    // Keep the original receipt unchanged; content, not location, identifies it.
    if(rootPhoto) requireThat(receipt.rootPhoto.sha256===rootPhoto.sha256,'CACHE_CORRUPT','Cached observation belongs to another native source');
    await fileRecord(receipt.rootPhoto.path,{expected:receipt.rootPhoto});
    for(const frame of receipt.frames) {
      await fileRecord(frame.input.path,{expected:frame.input});
      await fileRecord(frame.rgb,{expected:{sha256:frame.sha256}});
    }
  }
  if(rootPhoto) await fileRecord(rootPhoto.path,{expected:rootPhoto});
  return cache.receipts;
}

export async function recordObservationFailure(file, error) {
  if (!(await exists(file))) return;
  const {value:report}=await readJson(file);
  if (['CANCELLED','TIMEOUT'].includes(error.code) || report.status==='running') {
    report.status=error.code==='CANCELLED'?'interrupted':'error';
    report.errorType=error.code;
    if(report.current) report.current={...report.current,status:report.status};
    await replaceState(file,report);
  } else if (['error','interrupted'].includes(report.status) &&
             ['generating','measuring-cache','running','preparing-prompt','expanding-prompt'].includes(report.current?.status)) {
    // A worker may persist its exception before the owner receives its exit.
    // Preserve that more specific error and every completed observation, while
    // ensuring the current acquisition cannot still appear to be progressing.
    report.current={...report.current,status:report.status};
    await replaceState(file,report);
  }
}

/** Qualify the complete 40-pose grid (44 combined roles in the legacy strategy).
 * The worker retains one model and measures each photograph immediately.
 * An optional verified native-photo cache is requalified, never trusted by label.
 */
export async function generateOralObservations({photo,subject,nativeJournal,outputDir,runtime,observationCache,cachedOnly=false,signal,onProgress=()=>{}}) {
  cancelled(signal);
  requireThat(typeof cachedOnly==='boolean'&&(!cachedOnly||observationCache),'CONFIG','Cache-only oral qualification requires a photograph cache');
  const executionBudget=oralObservationBudget(runtime.recipe);
  const separated=separateOralStrategy(runtime.recipe.oralStrategy),expected=separated?40:44;
  const started=performance.now(),source=await fileRecord(photo),out=path.resolve(outputDir);
  requireThat(/^[a-z0-9][a-z0-9-]{0,63}$/.test(subject),'CONFIG','Portable subject name required');
  await noLinks(out,{missing:true});
  requireThat(within(runtime.writeRoot,out),'CONFIG','Oral destination outside write root');
  const {value:envelope}=await readJson(nativeJournal);
  requireThat(envelope.sha256===fingerprint(envelope.state)&&envelope.state.input.sha256===source.sha256,
    'CACHE_CORRUPT','Native job identity differs');
  const nativeRoot=path.dirname(nativeJournal);
  async function stage(name,file,{recordOnly=false}={}){
    const e=envelope.state.completed.find(row=>row.stage===name);
    requireThat(e&&/^stages\/[a-zA-Z]+\/[a-f0-9-]{36}$/.test(e.attempt),'CONTRACT','Missing or invalid native stage');
    const dir=path.join(nativeRoot,e.attempt);await verifyTree(dir,e.files,{packOutput:true});
    const output=path.join(dir,'output',file);
    return recordOnly ? fileRecord(output) : (await readJson(output)).value;
  }
  const expressions=await stage('expressionManifest','manifest.json');
  const neutral=await stage('measureStable','native-poses-input.json');
  const nativePoseMeasurements=await stage('measureStable','native-poses.json',{recordOnly:true});
  const prompts=(await readJson(path.join(import.meta.dirname,separated?'natural-lip-requests.json':'requests.json'))).value;
  const floors=(await readJson(path.join(import.meta.dirname,'oral-floor-requests.json'))).value;
  const jobs=[],references=new Map();
  for(const [index,angle] of ANGLES.entries()){
    const input=expressions.frames.find(r=>r.id===(index===0?'frontal-mouth':angle+'-mouth'))?.input;
    requireThat(input,'CONTRACT','Missing native expression input');
    const reference=neutral.images.find(r=>r.id==='native-'+index).rgb;
    await fileRecord(reference.path,{expected:reference});
    const referenceNode={id:angle+'-neutral-closed',image:reference.path,sha256:reference.sha256};
    references.set(angle,{input,referenceNode});
    for(const row of prompts.grids[angle])jobs.push({key:'grid-'+row.id,angle,group:angle,kind:'grid',...(separated?{oralStrategy:runtime.recipe.oralStrategy}:{}),frame:{...row,...(isFixedOralPromptPolicy(runtime.recipe.oralPromptInstructionPolicy)?{prompt:fixedOralPrompt(angle,row.expression,runtime.recipe.oralPromptInstructionPolicy)}:{}),input},referenceNode,...(separated&&angle==='front'&&row.expression.jawOpen>0?{readerAperture:READER_APERTURE_CONTRACT}:{})});
  }
  const frontal=references.get('front');
  const nativeUpperFit=await stage('fitExpressions','receipt.json',{recordOnly:true});
  const nativeUpperReference={sourceRgbSha256:frontal.referenceNode.sha256,fitReceipt:nativeUpperFit};
  const nativeUpperObservations=(await readJson(nativeUpperFit.path)).value.observations;
  await fileRecord(nativeUpperObservations.path,{expected:nativeUpperObservations});
  if(!separated){
  jobs.push({key:'mandible',angle:'front',group:'mandible',kind:'mandible',frame:{...prompts.mandible,input:frontal.input},referenceNode:frontal.referenceNode});
  for(const {angle,prompt} of floors){
    const {input,referenceNode}=references.get(angle);
    jobs.push({key:'floor-'+angle,angle,group:'floor-'+angle,kind:'floor',
      frame:{id:angle+'-neutral-open',expression:{jawOpen:1,mouthWidth:0},input,prompt},referenceNode});
  }
  }
  requireThat(jobs.length===expected&&new Set(jobs.map(j=>j.key)).size===expected,'CONTRACT','Complete distinct native oral pose observations required');
  // Full opening precedes its intermediate phase for measured ordering. Independent
  // roles continue within their budgets and accepted observations are retained.
  // Intermediate phases need measured closed/open neighbours before their
  // first correction, including when this job starts from the original alone.
  jobs.splice(0,jobs.length,...scheduleObservationJobs(jobs));
  const promptExpansion=await bindOralPromptExpansion(runtime);
  const cacheReceipts=await readObservationCache(observationCache,expressions.rootPhoto);
  const code=await tree(import.meta.dirname,{skip:['__pycache__']});
  const helpers={expressionHelper:runtime.sources.expressionFlux,measureHelper:path.join(import.meta.dirname,'python/measure_bank.py'),
    qualityHelper:path.join(import.meta.dirname,'python/quality.py')};
  const sourcePaths=[nativePoseMeasurements.path,nativeUpperFit.path,nativeUpperObservations.path,...code.map(r=>path.join(import.meta.dirname,r.file)),
    ...['calibrate.py','oral_seam.py','incisal_edge.py','oral_measurement_error.py','mouth_chart.py','enamel.py'].map(f=>path.join(ROOT,'lib/portrait-build/python',f)),
    runtime.sources.expressionFlux,runtime.sources.fluxSupport,path.join(path.dirname(runtime.sources.expressionFlux),'generate_raw_photo_views.py'),path.join(path.dirname(runtime.sources.expressionFlux),'native_acquisition.py'),runtime.sources.eyelidModel];
  for(const key of ['photographicBackend','photographicBackendCore','photographicDispatch'])if(runtime.sources[key])sourcePaths.push(runtime.sources[key]);
  // Bind the consumer, native serializer and transitive local dependencies.
  for(const folder of [path.join(ROOT,'python'),path.join(ROOT,'lib/portrait-build'),path.resolve(ROOT,'../../packages/queen-client/src/head')])
    for(const row of await tree(folder,{skip:['__pycache__']}))sourcePaths.push(path.join(folder,row.file));
  sourcePaths.push(runtime.executables.node);
  const sources=[];for(const file of new Set(sourcePaths))sources.push(await fileRecord(file));
  await fs.mkdir(out,{recursive:true,mode:0o700});
  const config={schema:'queen.observation-work.v1',subject,source,executionBudget,rootPhoto:expressions.rootPhoto,jobs,cacheReceipts,...(cachedOnly?{cachedOnly:true}:{}),
    nativeUpperReference,groups:separated?[...ANGLES]:[...ANGLES,'mandible','floor-left','floor-right','floor-down'],...helpers,sources,nativePoseMeasurements,
    ...(separated?{oralStrategy:runtime.recipe.oralStrategy}:{}),
    ...(promptExpansion?{promptExpansion}:{}),
    pythonMeasure:runtime.executables.pythonEyelids,pythonScientific:runtime.executables.pythonScientific,materialNode:runtime.executables.node,
    model:runtime.sources.eyelidModel,vision:runtime.executables.vision};
  const file=path.join(out,'work.json');await exact(file,config);
  const sandbox=runtime.sandbox;await fileRecord(sandbox.profile,{expected:{sha256:sandbox.profileSha256}});
  requireThat(sandbox.networkDenied&&sandbox.writesConfined&&sandbox.packReadsDenied,'CONFIG','Offline source-only sandbox required');
  const prefix={executable:sandbox.executable,args:sandbox.args.map(arg=>arg.replaceAll('{writeRoot}',runtime.writeRoot).replaceAll('{sandboxProfile}',sandbox.profile))};
  const scratch=path.join(out,'scratch');await fs.mkdir(scratch,{recursive:true});
  const env={...runtime.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONPATH:path.join(ROOT,'python'),
    HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',TMPDIR:scratch,TMP:scratch,TEMP:scratch,XDG_CACHE_HOME:scratch};
  onProgress({stage:'qualifyOral',status:'running',photographs:expected,report:path.join(out,'quality-report.json')});
  try{
    await runChild({executable:runtime.executables.pythonFlux,
      args:[path.join(import.meta.dirname,'python/observe.py'),'--config',file],prefix,env,cwd:out,signal,timeoutMs:executionBudget.timeoutMs});
  }catch(error){
    // runChild has already terminated the whole process group. Native kernels
    // can outlast the TERM grace period, so the parent must settle the summary
    // even if Python was killed before its interruption checkpoint.
    await recordObservationFailure(path.join(out,'quality-report.json'),error);
    if(error.code==='CHILD_FAILED'&&await exists(path.join(out,'quality-report.json'))){
      const report=(await readJson(path.join(out,'quality-report.json'))).value;
      requireThat(report.status!=='quality-exhausted','OBSERVATION_QUALITY',
        `Oral roles rejected after bounded retries: ${(report.rejectedRoles ?? [report.current?.key]).filter(Boolean).join(', ')}; see oral/quality-report.json`);
    }
    throw error;
  }
  await verifyTree(import.meta.dirname,code,{skip:['__pycache__']});
  const report=(await readJson(path.join(out,'quality-report.json'))).value;
  requireThat(report.status==='complete'&&report.acceptedObservations===expected,'CONTRACT','Oral quality validation incomplete');
  const input=path.join(out,'measured-inputs.json');
  await verifyObservationSelection({input,config,report});
  onProgress({stage:'qualifyOral',status:'complete',accepted:expected,generated:report.generatedPhotographs});
  return {input,report:path.join(out,'quality-report.json'),elapsedSeconds:(performance.now()-started)/1000,
    inferenceSeconds:report.inferenceSeconds,cachedInferenceSeconds:report.cachedInferenceSeconds,
    generatedCaptions:report.generatedCaptions??0,captionInferenceSeconds:report.captionInferenceSeconds??0,
    generatedPhotographs:report.generatedPhotographs,acceptedObservations:expected,uniqueNativePhotographs:report.uniqueNativePhotographs};
}
