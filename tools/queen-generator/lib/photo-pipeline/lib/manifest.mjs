import {fixedHeadPrompt,isFixedNativePromptPolicy,isFixedOralPromptPolicy} from '../../portrait-authoring/fixed-prompts.mjs';
import {validatePoseInstructionPolicy,initialPoseInstruction} from './pose-instructions.mjs';
import {bindNativePromptExpansion} from './native-prompt-expansion.mjs';
import {oralObservationBudget} from './execution-budgets.mjs';
import {bindOralPromptExpansion} from '../../portrait-authoring/prompt-expansion.mjs';
import {isFlux3Recipe,FLUX3_MODEL} from './photographic-recipe.mjs';
import {LOWER_GRID_STEPS,validateLowerGridRecipe} from './lower-grid-stages.mjs';
import {STABLE_STEPS,stableStepsForRecipe,validateStableRecipe} from '../../stable-appearance/pipeline-stages.mjs';
import {prepareCachedViews} from './cached-views.mjs';
import {validateNeutralViewPolicy} from './neutral-views.mjs';
import {validateNativePosePolicy} from './native-pose.mjs';
import {validateAcquisitionPolicy,bindAcquisitionInputs} from './native-acquisition.mjs';
import {bindNativeAttemptCache} from './native-attempt-cache.mjs';
import {validateNeutralCorrectionPolicy} from './neutral-correction.mjs';
import {EXPRESSION_STEPS,expressionRequests,bindExpressionCache} from './expression-stages.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {directory, fileRecord, readJson, tree, digest, fingerprint, canonical, within, noPack} from './files.mjs';
import {imageRecord} from './images.mjs';
import {requireThat, safeError, cancelled} from './errors.mjs';

export {LOWER_GRID_STEPS} from './lower-grid-stages.mjs';
export {STABLE_STEPS} from '../../stable-appearance/pipeline-stages.mjs';
const ownRoot = fileURLToPath(new URL('../',import.meta.url));
export const STAGES = Object.freeze(['preparePhoto','neutralPose','fluxNeutral','alphaNeutral','visionNeutral','neutralObservation','guides17','fluxManifest17','flux17','alpha17','vision17','observations17','fit','media','compile']);
export const RAW_STAGES = Object.freeze(['preparePhoto','rawManifest','fluxRaw','visionRaw']);
export const OBSERVED_STAGES=Object.freeze([...RAW_STAGES,'observedBank','observedPrepare','fitObserved','mediaObserved','compileObserved']);
export const EXPRESSION_STAGES=Object.freeze([...OBSERVED_STAGES,...EXPRESSION_STEPS]);
const sourceKeys = ['flux','matting','guides','fit','media','compile'];
const envPathKeys = new Set(['QUEEN_FLUX3_BACKEND','HF_HOME','HF_HUB_CACHE','UV_CACHE_DIR','DEVELOPER_DIR','SDKROOT','CXX','CC','NUMBA_CACHE_DIR']);
const envKeys = new Set(['PATH','PYTHONPATH',...envPathKeys,'MACOSX_DEPLOYMENT_TARGET','MFLUX_MLX_CACHE_LIMIT_GB','QUEEN_FLUX3_WEIGHT_POLICY','QUEEN_FLUX3_MLX_BITS']);
const commandKeys = new Set(['fluxNeutral','alphaNeutral','guides17','flux17','alpha17','fit','media','compile','fluxRaw','observedBank','observedPrepare','fitObserved','mediaObserved','compileObserved']);
for(const stage of [...EXPRESSION_STEPS,...LOWER_GRID_STEPS])commandKeys.add(stage);
export function rawRequests(recipe) {
  validatePoseInstructionPolicy(recipe);
  const rows=recipe.rawRequests;
  requireThat(Array.isArray(rows)&&rows.length>0&&rows.length<=17,'CONFIG','Explicit raw photo requests required');
  const ids=new Set(),poses=new Set();
  for(const row of rows) {
    requireThat(row&&canonical(Object.keys(row).sort())===canonical(['pitch','pointId','prompt','yaw'])&&Number.isInteger(row.pointId)&&row.pointId>=0&&row.pointId<=16&&!ids.has(row.pointId), 'CONFIG','Unique raw point IDs and exact request fields required');
    requireThat([row.yaw,row.pitch].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=30)&&!poses.has(row.yaw+','+row.pitch)&&typeof row.prompt==='string'&&row.prompt.trim().length>0&&row.prompt.length<=4096,'CONFIG','Finite raw requested poses and exact prompts required');
    ids.add(row.pointId);poses.add(row.yaw+','+row.pitch);
  }
  return recipe.nativePoseInstructionPolicy?rows.map(isFixedNativePromptPolicy(recipe.nativePromptInstructionPolicy)?r=>({...r,prompt:fixedHeadPrompt(r,recipe.nativePromptInstructionPolicy)}):initialPoseInstruction):rows;
}
export function headPreparationCommand({semanticSubject=false}={}) {
  return {command:{executable:'python',args:['{source.prepare}',
    '--input','{photo}','--input-sha256','{photoSha256}',
    '--photo-core','{source.photoCore}','--photo-core-sha256','{sha.source.photoCore}',
    '--head-core','{source.headCore}','--head-core-sha256','{sha.source.headCore}',
    '--vision-landmarks','{runtime.vision}','--vision-landmarks-sha256','{sha.runtime.vision}',
    '--mask-binary','{runtime.mask}','--mask-binary-sha256','{sha.runtime.mask}',
    '--reference-vision','{template.landmarks}','--reference-vision-sha256','{sha.template.landmarks}',
    ...(semanticSubject?['--source-subject-core','{source.sourceSubjectCore}','--source-subject-core-sha256','{sha.source.sourceSubjectCore}',
      '--parser-code','{source.faceParserCode}','--parser-code-sha256','{sha.source.faceParserCode}',
      '--parser-weights','{source.faceParserWeights}','--parser-weights-sha256','{sha.source.faceParserWeights}']:[]),
    '--output','{out}']},guide:'neutral-guide-gray1024.png',receipt:'receipt.json',requiredReceipt:{gatePass:true,headOnly:true}};
}
export function expand(value, variables) {
  requireThat(typeof value === 'string' && !value.includes('\0'), 'CONFIG','Command arguments must be strings');
  return value.replace(/\{([A-Za-z][A-Za-z0-9_.]*)\}/g,(_,key) => {
    requireThat(Object.hasOwn(variables,key), 'CONFIG','Unknown command placeholder');
    return String(variables[key]);
  });
}
function command(value, executables) {
  requireThat(value && Object.hasOwn(executables,value.executable) && Array.isArray(value.args) && value.args.length > 0 && value.args.every(a=>typeof a==='string' && !a.includes('\0')), 'CONFIG','Command must reference an explicit runtime and argv');
  requireThat(Object.keys(value).every(k=>['executable','args'].includes(k)), 'CONFIG','Unknown command option');
}
function artifactName(value) {
  requireThat(typeof value === 'string' && value.length > 0 && !path.isAbsolute(value) && !value.split(/[\\/]/).some(p=>p==='..') && !/\.(p|queen)$/i.test(value), 'CONFIG','Artifact names must be relative and cannot be packs');
}
export async function loadLocalManifest(file = process.env.QUEEN_HEAD_MANIFEST) {
  try {
    requireThat(typeof file==='string' && file.length>0,'CONFIG','Supply a local manifest or QUEEN_HEAD_MANIFEST');
    const {value} = await readJson(file);
    requireThat(value.schema === 'queen.head.photo-manifest.v1' && value.runtime && value.template,'CONFIG','Unsupported local manifest');
    const base = path.dirname(path.resolve(file));
    const resolve = p => {requireThat(typeof p==='string' && !p.includes('\0'),'CONFIG','Explicit path required');return path.resolve(base,p);};
    const runtime = structuredClone(value.runtime), template = structuredClone(value.template);
    runtime.writeRoot=resolve(runtime.writeRoot);
    for (const [key,p] of Object.entries(runtime.executables??{})) runtime.executables[key]=resolve(p);
    for (const [key,p] of Object.entries(runtime.sources??{})) runtime.sources[key]=resolve(p);
    runtime.dependencies=(runtime.dependencies??[]).map(resolve);
    if(runtime.guideModules!==undefined) runtime.guideModules=resolve(runtime.guideModules);
    if(runtime.nativeAttemptCache)runtime.nativeAttemptCache.index=resolve(runtime.nativeAttemptCache.index);
    if(runtime.nativeAcquisitionInputs)for(const row of runtime.nativeAcquisitionInputs)row.observation.path=resolve(row.observation.path);
    if(runtime.rawCache)for(const key of ['manifest','receipt','helper','support'])runtime.rawCache[key]=resolve(runtime.rawCache[key]);
    if(runtime.rawViewCache)for(const entry of runtime.rawViewCache)for(const key of ['manifest','receipt','script'])if(entry[key])entry[key]=resolve(entry[key]);
    if(runtime.expressionCache)for(const entry of runtime.expressionCache)for(const key of ['rgb','receipt'])entry[key]=resolve(entry[key]);
    runtime.weights=(runtime.weights??[]).map(r=>({...r,path:resolve(r.path)}));
    for(const [key,value] of Object.entries(runtime.env??{})) {
      requireThat(typeof value==='string'&&!value.includes('\0'),'ENV','Environment values must be strings');
      const resolveEnv=p=>/\{[A-Za-z][A-Za-z0-9_.]*\}/.test(p)?p:resolve(p);
      if(['PATH','PYTHONPATH'].includes(key)) runtime.env[key]=value.split(path.delimiter).map(resolveEnv).join(path.delimiter);
      else if(envPathKeys.has(key)) runtime.env[key]=resolveEnv(value);
    }
    if(runtime.sandbox) {runtime.sandbox.executable=resolve(runtime.sandbox.executable);runtime.sandbox.profile=resolve(runtime.sandbox.profile);}
    for (const key of ['resources','landmarks','validationWeights']) template[key]=resolve(template[key]);
    return {runtime,template};
  } catch(error) {throw safeError(error);}
}

export async function prepareContext({photo,outputDir,runtime,template,signal}) {
  requireThat(signal===undefined || (typeof signal.aborted==='boolean' && typeof signal.addEventListener==='function' && typeof signal.removeEventListener==='function'),'CONFIG','Expected an AbortSignal');
  cancelled(signal);
  requireThat(runtime && template && typeof photo==='string' && typeof outputDir==='string','CONFIG','Photo, destination, runtime and fixed template are required');
  // Snapshot configuration so callers cannot mutate a running recipe.
  runtime=structuredClone(runtime);template=structuredClone(template);
  requireThat(Object.keys(runtime).every(k=>['writeRoot','executables','sources','dependencies','guideModules','nativeAcquisitionInputs','nativeAttemptCache','rawCache','rawViewCache','expressionCache','weights','env','sandbox','prepare','commands','recipe','resume','until','graceMs','timeoutMs'].includes(k)), 'CONFIG','Unknown runtime field');
  requireThat(runtime.recipe && typeof runtime.recipe==='object' && !Array.isArray(runtime.recipe),'CONFIG','Explicit head recipe is required');
  if(runtime.env?.QUEEN_FLUX3_BACKEND||runtime.env?.QUEEN_FLUX3_WEIGHT_POLICY||runtime.env?.QUEEN_FLUX3_MLX_BITS||runtime.recipe.flux?.model===FLUX3_MODEL){
    requireThat(runtime.env?.QUEEN_FLUX3_BACKEND&&isFlux3Recipe(runtime.recipe.flux,'original-photo-only'),'CONFIG','FLUX 3 environment and native recipe must select the same pinned backend');
    requireThat((runtime.env?.QUEEN_FLUX3_WEIGHT_POLICY??'bfloat16')===(runtime.recipe.flux.weightQuantization?.policy??'bfloat16'),'CONFIG','FLUX 3 weight policy must match the explicit recipe');
    const mlx=runtime.recipe.flux.backend==='mflux-flux3-distilled-v1';
    requireThat(mlx?runtime.env.QUEEN_FLUX3_MLX_BITS===String(runtime.recipe.flux.weightQuantization.bits):runtime.env.QUEEN_FLUX3_MLX_BITS===undefined,'CONFIG','FLUX 3 native MLX precision must match its explicit recipe');
    requireThat(!(runtime.recipe.stableAppearance?.repairControls?.length),'CONFIG','FLUX 3 native workflow does not implement derived-guide texture repairs');
  }
  const raw=runtime.recipe.flux?.inputMode==='original-photo-only',observed=runtime.recipe.observedBank!==undefined,expressions=runtime.recipe.expressionTracks!==undefined,lowerGrid=runtime.recipe.lowerGrid!==undefined,stableAppearance=runtime.recipe.stableAppearance!==undefined,stages=expressions?(stableAppearance?[...EXPRESSION_STAGES,...stableStepsForRecipe(runtime.recipe.stableAppearance)]:lowerGrid?[...EXPRESSION_STAGES,...LOWER_GRID_STEPS]:EXPRESSION_STAGES):observed?OBSERVED_STAGES:raw?RAW_STAGES:STAGES;
  if(stableAppearance){requireThat(expressions,'CONFIG','Stable appearance needs native expressions');validateStableRecipe(runtime);}
  if(lowerGrid){requireThat(expressions,'CONFIG','Lower grid needs native expressions');validateLowerGridRecipe(runtime);}
  requireThat(!expressions||observed,'CONFIG','Expressions require an observed head recipe');
  requireThat(runtime.expressionCache===undefined||expressions,'CONFIG','Expression cache needs expression requests');
  if(expressions)expressionRequests(runtime.recipe);
  if(runtime.recipe.neutralViewPolicy!==undefined){requireThat(raw&&observed,'CONFIG','Neutral-view quality policy requires observed raw head generation');validateNeutralViewPolicy(runtime.recipe.neutralViewPolicy,rawRequests(runtime.recipe));}
  if(runtime.recipe.nativePosePolicy!==undefined)validateNativePosePolicy(runtime.recipe.nativePosePolicy,runtime);
  if(runtime.recipe.nativeAcquisition!==undefined)validateAcquisitionPolicy(runtime.recipe.nativeAcquisition,runtime);
  if(runtime.recipe.nativeNeutralCorrection!==undefined)validateNeutralCorrectionPolicy(runtime.recipe.nativeNeutralCorrection,runtime);
  if(observed){
    const o=runtime.recipe.observedBank;
    requireThat(raw&&o&&Object.keys(o).every(k=>['routes','topology','boundarySpan','coverageInterpolation','controlDomain'].includes(k))&&Array.isArray(o.routes)&&o.routes.length===rawRequests(runtime.recipe).length,'CONFIG','Observed bank requires exact source-only raw routes');
    const ids=new Set();
    for(const r of o.routes){requireThat(r&&Object.keys(r).length===3&&Number.isInteger(r.pointId)&&!ids.has(r.pointId)&&rawRequests(runtime.recipe).some(q=>q.pointId===r.pointId)&&Array.isArray(r.control)&&r.control.length===2&&r.control.every(v=>Number.isFinite(v)&&Math.abs(v)<=1)&&typeof r.label==='string'&&r.label.length<=160,'CONFIG','Invalid observed route');ids.add(r.pointId);}
    requireThat([110,210].includes(o.boundarySpan)&&o.coverageInterpolation==='signed-distance-native-alpha-v1','CONFIG','Pin the observed geometry and coverage recipe');
    const {validateManifest}=await import('../../nodal2d/schema.mjs');
    validateManifest({schema:'queens.buddy.nodal2D',version:2,type:'head-nodal2D',diagnostic:true,grid:[80,80],size:[768,768],nodes:[[0,0],...o.routes.map(r=>r.control)],neutralNode:0,controls:{order:['yaw','pitch'],domain:o.controlDomain??[[-1,1],[-1,1]],initial:[0,0],units:'observation-relative'},geometry:{chunk:1,encoding:'q14-neutral-residual-delta-soa-v1',neutralOmitted:true},motionInterpolation:'observed-simplex',fan:{mode:'observed-triangles',patches:o.topology,textureIds:Array.from({length:o.routes.length+1},(_,i)=>i)},observations:Array.from({length:o.routes.length+1},()=>({label:'unmeasured',sourceSha256:'0'.repeat(64),poseProxy:null})),media:{encoding:'webp-rgba-q85-alpha-lossless-v1',rowOrder:'top-left',banks:Array.from({length:o.routes.length+1},(_,i)=>({textureId:i,imageChunk:i+2}))}});
  }
  if(raw) {rawRequests(runtime.recipe);requireThat(runtime.guideModules===undefined&&runtime.sources?.guides===undefined,'CONFIG','Raw photo mode cannot supply warped guides');}
  if(runtime.prepare===undefined && runtime.executables?.mask && runtime.sources?.photoCore && runtime.sources?.headCore) {
    runtime.sources.prepare??=path.join(ownRoot,'python','prepare-head-photo.py');
    runtime.prepare=headPreparationCommand({semanticSubject:stableAppearance});
  }
  requireThat(typeof runtime.resume==='boolean' || runtime.resume===undefined,'CONFIG','Resume must be explicit boolean');
  requireThat(runtime.until===undefined || stages.includes(runtime.until),'CONFIG','Unknown terminal stage for this recipe');
  requireThat(Number.isSafeInteger(runtime.graceMs??1000) && (runtime.graceMs??1000)>=50 && (runtime.graceMs??1000)<=10000, 'CONFIG','Cancellation grace must be 50–10000 ms');
  requireThat(Number.isSafeInteger(runtime.timeoutMs??0) && (runtime.timeoutMs??0)>=0,'CONFIG','Invalid command timeout');
  requireThat(typeof runtime.writeRoot==='string' && path.isAbsolute(runtime.writeRoot),'CONFIG','Canonical absolute write root required');
  requireThat(Object.keys(template).every(k=>['resources','landmarks','validationWeights'].includes(k)),'CONFIG','Unknown template input');
  for(const key of ['resources','landmarks','validationWeights']) requireThat(typeof template[key]==='string' && path.isAbsolute(template[key]),'CONFIG','Explicit canonical template paths required');
  const root=await directory(runtime.writeRoot);
  const out=path.resolve(outputDir);
  noPack(out);
  requireThat(within(root,out) && out!==root && path.dirname(out)===root,'DESTINATION','Destination must be a direct child of the explicit write root');
  requireThat(path.basename(out)!=='.queen-head.lock','DESTINATION','Destination is reserved');
  // Validate existing destination's components before any writes or child launch.
  const {noLinks}=await import('./files.mjs');await noLinks(out,{missing:true});
  const photoRecord=await imageRecord(path.resolve(photo),{photo:true});
  const inputs=[{role:'photo',...photoRecord}], exes=runtime.executables??{}, sources=runtime.sources??{};
  if(runtime.recipe.nativeAcquisition){sources.acquisitionVerify??=path.join(ownRoot,'python','verify-native-acquisition.py');sources.acquisitionFlux??=path.join(path.dirname(sources.flux),'generate_native_acquisition.py');sources.acquisitionCore??=path.join(path.dirname(sources.flux),'native_acquisition.py');}
  oralObservationBudget(runtime.recipe);
  const oralPromptExpansion=await bindOralPromptExpansion(runtime);
  await bindNativePromptExpansion(runtime);
  if(oralPromptExpansion?.schema==='queen.oral-prompt-expansion.v1') for(const record of [oralPromptExpansion.helper,oralPromptExpansion.interpreter,oralPromptExpansion.environment,...oralPromptExpansion.support])
    inputs.push({role:'oralPromptSource.'+inputs.length,...record});
  // The authored wording is executable input to fixed preparation, including
  // native-only jobs that never build an oral work inventory.
  if(isFixedNativePromptPolicy(runtime.recipe.nativePromptInstructionPolicy)||
    isFixedOralPromptPolicy(runtime.recipe.oralPromptInstructionPolicy))for(const name of ['fixed-prompts.mjs','fixed-prompts.json','fixed-prompts-v2.json']){
    const file=path.join(ownRoot,'../portrait-authoring',name);
    inputs.push({role:'fixedPrompts.'+name,...await fileRecord(file)});
  }
  const nativeAcquisitionInputs=await bindAcquisitionInputs(runtime,inputs);
  const expressionCache=expressions?await bindExpressionCache(runtime,inputs):null;
  if(runtime.nativeAttemptCache!==undefined){requireThat(raw&&(runtime.rawCache||runtime.rawViewCache),'CONFIG','Cache-only native recovery requires an explicit initial raw cache');sources.nativeAttemptVerify??=path.join(ownRoot,'python','verify-native-attempt.py');}
  if(expressions){
    sources.expressionMeasure??=path.join(path.dirname(sources.expressionPrepare),'expression_measurements.py');
    for(const key of ['expressionFlux','expressionPrepare','expressionMeasure','expressionFit','expressionCompile'])requireThat(typeof sources[key]==='string'&&path.isAbsolute(sources[key]),'SOURCE','Explicit expression stage sources required');
    requireThat(typeof exes.pythonFlux==='string'&&path.isAbsolute(exes.pythonFlux),'RUNTIME','Expression inference runtime required');
    if(sources.eyelidMeasure!==undefined||sources.eyelidModel!==undefined||exes.pythonEyelids!==undefined)
      requireThat([sources.eyelidMeasure,sources.eyelidModel,exes.pythonEyelids].every(p=>typeof p==='string'&&path.isAbsolute(p)),'CONFIG','Independent eyelid checks require their script, pinned model and runtime');
  }
  for (const key of observed?['node','python','vision','cwebp','pythonMatting','pythonScientific']:raw?['node','python','vision']:['node','python','vision','cwebp']) requireThat(typeof exes[key]==='string' && path.isAbsolute(exes[key]),'RUNTIME','Explicit local runtimes are required');
  for (const [key,file] of Object.entries(exes)) {
    requireThat(/^[a-z][a-zA-Z0-9]*$/.test(key),'CONFIG','Invalid runtime key');
    inputs.push({role:'runtime.'+key,...await fileRecord(file,{executable:true})});
  }
  for(const key of observed?['flux','bank','observedPrepare','fit','media','compile']:raw?['flux']:sourceKeys) requireThat(typeof sources[key]==='string' && path.isAbsolute(sources[key]),'SOURCE','Explicit stage sources are required');
  for(const [key,file] of Object.entries(sources)) {
    requireThat(/^[a-z][a-zA-Z0-9]*$/.test(key),'CONFIG','Invalid source key');
    inputs.push({role:'source.'+key,...await fileRecord(file)});
  }
  if(runtime.env?.QUEEN_FLUX3_BACKEND){
    requireThat(sources.photographicBackend===runtime.env.QUEEN_FLUX3_BACKEND,'CONFIG','Explicit photographic backend source must match its environment path');
    for(const [key,file] of [['photographicBackendCore','flux3_backend.py'],['photographicDispatch','photographic_backend.py']])
      requireThat(sources[key]===path.join(path.dirname(sources.flux),file),'CONFIG','Bind the exact photographic backend sibling sources');
    if(runtime.recipe.flux.weightQuantization){
      const q=runtime.recipe.flux.weightQuantization,source=inputs.find(i=>i.role==='source.photographicQuantizationCore');
      requireThat(source&&sources.photographicQuantizationCore===path.join(path.dirname(sources.flux),runtime.recipe.flux.backend==='mflux-flux3-distilled-v1'?'flux3_mlx_backend.py':'flux3_int8.py')&&['path','sha256','bytes'].every(k=>q.helper[k]===source[k]),'CONFIG','FLUX 3 quantization must bind its exact sibling implementation');
    }
    const expected=inputs.find(i=>i.role==='source.photographicBackend');
    const bound=runtime.recipe.flux?.backendManifest;
    requireThat(bound&&['path','sha256','bytes'].every(k=>bound[k]===expected[k]),'CONFIG','FLUX 3 recipe must bind the declared backend descriptor');
  }else requireThat(runtime.recipe.flux?.model!=='black-forest-labs/flux-3-image-klein','CONFIG','FLUX 3 requires explicit backend configuration');
  // The native Python helper imports this sibling package before PYTHONPATH.
  // Its own scriptSha256 alone cannot bind geometry/projection/support changes.
  const nativeGuides=!raw&&path.extname(sources.guides).toLowerCase()==='.py';
  const siblingModules=raw?null:path.join(path.dirname(sources.guides),'head_guides');
  if(nativeGuides) {
    requireThat(runtime.guideModules===undefined || path.resolve(runtime.guideModules)===siblingModules,'GUIDE_MODULES','Native guide modules must match the helper sibling package');
    runtime.guideModules=siblingModules;
  }
  let guideBundle=null;
  if(runtime.guideModules!==undefined) {
    requireThat(typeof runtime.guideModules==='string' && path.isAbsolute(runtime.guideModules),'GUIDE_MODULES','Explicit canonical guide package path required');
    try {await directory(runtime.guideModules);} catch(error) {if(error.code==='ENOENT') requireThat(false,'GUIDE_MODULES','Native head_guides package is missing');throw error;}
    const files=await tree(runtime.guideModules,{skip:['__pycache__']});
    for(const name of ['__init__.py','geometry.py','policy.py','projection.py','support.py']) requireThat(files.some(f=>f.file===name),'GUIDE_MODULES','Complete native head_guides package is required');
    const generatorSha256=inputs.find(i=>i.role==='source.guides').sha256;
    guideBundle={schema:'queen.head.guide-source-bundle.v1',generatorSha256,files,sha256:fingerprint({generatorSha256,files})};
    for(const file of files) inputs.push({role:'guideModule.'+file.file,path:path.join(runtime.guideModules,file.file),sha256:file.sha256,bytes:file.bytes});
  }
  const fluxSha=inputs.find(i=>i.role==='source.flux').sha256;
  requireThat(runtime.recipe.flux && typeof runtime.recipe.flux==='object','CONFIG','Pin the exact supplied FLUX recipe');
  if(runtime.recipe.flux.helperSha256==='{sha.source.flux}') runtime.recipe.flux.helperSha256=fluxSha;
  requireThat(runtime.recipe.flux.helperSha256===fluxSha,'RECIPE_HELPER','FLUX recipe must bind the exact helper source hash');
  if(raw&&path.extname(sources.flux).toLowerCase()==='.py') {
    requireThat(sources.fluxSupport===path.join(path.dirname(sources.flux),'generate_flux_views.py'),'RECIPE_HELPER','Bind the raw helper’s exact sibling support source');
    const supportSha=inputs.find(i=>i.role==='source.fluxSupport')?.sha256;
    if(runtime.recipe.flux.fixedHelperSha256==='{sha.source.fluxSupport}') runtime.recipe.flux.fixedHelperSha256=supportSha;
    requireThat(runtime.recipe.flux.fixedHelperSha256===supportSha,'RECIPE_HELPER','Raw FLUX support hash differs');
  }
  const nativeAttemptCache=await bindNativeAttemptCache(runtime,inputs);
  let rawCache=null;
  if(runtime.rawCache!==undefined) {
    requireThat(raw&&runtime.rawCache&&canonical(Object.keys(runtime.rawCache).sort())===canonical(['helper','manifest','receipt','support'])&&Object.values(runtime.rawCache).every(p=>typeof p==='string'&&path.isAbsolute(p)), 'CONFIG','Raw cache requires its native manifest, receipt and recorded helper/support sources');
    const nativeManifest=await readJson(runtime.rawCache.manifest),nativeReceipt=await readJson(runtime.rawCache.receipt);
    requireThat(nativeManifest.value.schema==='queen.head.raw-photo-input.v1'&&nativeManifest.value.source?.role==='original-head-photo'&&canonical(nativeManifest.value.frames)===canonical(rawRequests(runtime.recipe)), 'CACHE_RAW','Cached raw requests differ');
    const native=nativeReceipt.value;
    // Code provenance is checked separately from inference parameters. An I/O
    // or crash-recovery fix does not invalidate an authentic completed photo.
    // Every other recipe member (including unknown future fields) must match;
    // future inference still uses the exact current helper bound above.
    const inferenceRecipe=recipe=>Object.fromEntries(Object.entries(recipe??{}).filter(([key])=>!['helperSha256','fixedHelperSha256'].includes(key)));
    requireThat(native.schema==='queen.head.raw-photo-generation.v1'&&native.status==='complete'&&canonical(inferenceRecipe(native.recipe))===canonical(inferenceRecipe(runtime.recipe.flux))&&native.manifestSha256===nativeManifest.record.sha256&&native.sourceSha256===nativeManifest.value.source.sha256,'CACHE_RAW','Native raw inference recipe or provenance differs');
    requireThat(['helperSha256','fixedHelperSha256'].every(key=>typeof native.recipe[key]==='string'&&/^[a-f0-9]{64}$/.test(native.recipe[key])),'CACHE_RAW','Recorded native code hashes required');
    const helper=await fileRecord(runtime.rawCache.helper,{expected:{sha256:native.recipe.helperSha256}});
    const support=await fileRecord(runtime.rawCache.support,{expected:{sha256:native.recipe.fixedHelperSha256}});
    const original=await imageRecord(nativeManifest.value.source.path,{size:1024,expected:{sha256:native.sourceSha256}}),images=[];
    requireThat(Array.isArray(native.frames)&&native.frames.length===nativeManifest.value.frames.length,'CACHE_RAW','Complete raw cache required');
    const ids=new Set();
    for(const row of native.frames) {
      const request=nativeManifest.value.frames.find(r=>r.pointId===row.pointId);
      requireThat(request&&!ids.has(row.pointId)&&Object.entries(request).every(([k,v])=>row[k]===v)&&row.sourceSha256===native.sourceSha256,'CACHE_RAW','Cached raw frame differs');
      ids.add(row.pointId);images.push({pointId:row.pointId,...await imageRecord(row.rgb,{size:768,expected:{sha256:row.sha256}})});
    }
    inputs.push({role:'rawCache.manifest',...nativeManifest.record},{role:'rawCache.receipt',...nativeReceipt.record},{role:'rawCache.helper',...helper},{role:'rawCache.support',...support},{role:'rawCache.original',...original},...images.map(row=>({role:'rawCache.image.'+row.pointId,...row})));
    rawCache={manifest:nativeManifest.record,receipt:nativeReceipt.record,helper,support,recipe:native.recipe,images};
  }
  let rawViewCache=null;
  if(runtime.rawViewCache!==undefined){requireThat(raw&&!rawCache,'CONFIG','Native view cache requires source-only mode and excludes whole-receipt cache');rawViewCache=await prepareCachedViews(runtime,inputs,rawRequests(runtime.recipe));}
  requireThat(Array.isArray(runtime.dependencies),'CONFIG','Declare local dependency files or directories');
  for(const [index,file] of runtime.dependencies.entries()) {
    requireThat(typeof file==='string' && path.isAbsolute(file),'CONFIG','Explicit canonical dependency paths required');
    const stat=await fs.lstat(file);
    if(stat.isDirectory()) {
      const entries=await tree(file,{skip:['__pycache__']});
      requireThat(entries.length>0,'SOURCE','Dependency directory is empty');
      for(const item of entries) inputs.push({role:`dependency.${index}.${item.file}`,path:path.join(file,item.file),sha256:item.sha256,bytes:item.bytes});
    } else inputs.push({role:`dependency.${index}`,...await fileRecord(file)});
  }
  requireThat(Array.isArray(runtime.weights) && runtime.weights.length>0,'WEIGHTS','Declare all local FLUX weights and tokenizer files');
  for(const [index,weight] of runtime.weights.entries()) {
    requireThat(weight && typeof weight.path==='string' && path.isAbsolute(weight.path) && digest(weight.sha256) && Number.isSafeInteger(weight.bytes) && weight.bytes>0,'WEIGHTS','Pinned canonical weight paths, hashes and lengths are required');
    // The manifest must use canonical blob paths, rather than HF snapshot symlinks.
    inputs.push({role:`weight.${index}`,...await fileRecord(weight.path,{expected:weight})});
  }
  for(const key of ['resources','landmarks','validationWeights']) inputs.push({role:'template.'+key,...await fileRecord(template[key],{limit:2*1024*1024})});
  const resources=(await readJson(template.resources)).value;
  requireThat(Array.isArray(resources.blobs),'TEMPLATE','Declare frozen 2D template blobs');
  for(const [index,blob] of resources.blobs.entries()) {
    requireThat(blob && typeof blob.path==='string' && digest(blob.sha256),'TEMPLATE','Invalid fixed 2D template blob');
    inputs.push({role:`template.blob.${index}`,...await fileRecord(path.resolve(path.dirname(template.resources),blob.path),{expected:blob})});
  }
  const env=runtime.env??{};
  requireThat(Object.keys(env).every(k=>envKeys.has(k)) && Object.values(env).every(v=>typeof v==='string'&&!v.includes('\0')), 'ENV','Only explicit local runtime environment keys are accepted');
  if(env.MFLUX_MLX_CACHE_LIMIT_GB!==undefined)requireThat(/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(env.MFLUX_MLX_CACHE_LIMIT_GB)&&Number(env.MFLUX_MLX_CACHE_LIMIT_GB)<=8,'ENV','Explicit MLX cache limit must be between 0 and 8 GiB');
  requireThat(typeof env.HF_HUB_CACHE==='string' && path.isAbsolute(env.HF_HUB_CACHE),'WEIGHTS','Explicit offline HF_HUB_CACHE is required');
  await directory(env.HF_HUB_CACHE);
  const sandbox=runtime.sandbox;
  requireThat(sandbox && typeof sandbox.executable==='string' && Array.isArray(sandbox.args) && sandbox.args.length>0 && sandbox.networkDenied===true && sandbox.writesConfined===true && sandbox.packReadsDenied===true && digest(sandbox.profileSha256), 'SANDBOX','Supply an attested offline sandbox command prefix and scoped policy');
  requireThat(path.isAbsolute(sandbox.executable) && typeof sandbox.profile==='string' && path.isAbsolute(sandbox.profile),'SANDBOX','Explicit canonical sandbox paths required');
  requireThat(sandbox.args.some(a=>typeof a==='string' && a.includes('{writeRoot}')) && sandbox.args.some(a=>typeof a==='string' && a.includes('{sandboxProfile}')), 'SANDBOX','Sandbox argv must bind the write scope and pinned policy');
  inputs.push({role:'sandbox.executable',...await fileRecord(sandbox.executable,{executable:true})});
  inputs.push({role:'sandbox.profile',...await fileRecord(sandbox.profile,{expected:{sha256:sandbox.profileSha256}})});
  const variables={writeRoot:root,sandboxProfile:sandbox.profile};
  const prefix={executable:sandbox.executable,args:sandbox.args.map(a=>expand(a,variables))};
  const commands=runtime.commands??{};
  for(const [key,value] of Object.entries(commands)) {requireThat(commandKeys.has(key),'CONFIG','Unknown branchable stage');command(value,exes);}
  const blocked=[];
  if(!runtime.prepare) blocked.push({stage:'preparePhoto',code:'ADAPTER_REQUIRED'});
  else {
    command(runtime.prepare.command,exes);artifactName(runtime.prepare.guide);artifactName(runtime.prepare.receipt);
    requireThat(runtime.prepare.requiredReceipt?.gatePass===true && runtime.prepare.requiredReceipt?.headOnly===true,'CONFIG','Preparation must attest the explicit head recipe and crop gates');
  }
  // Also validate placeholders now, without executing a runtime or importing Python.
  const placeholders={...variables,photo:photoRecord.path,photoSha256:photoRecord.sha256,out:'output',job:'job',scratch:'scratch',manifest:'manifest',generation:'generation',observations:'observations',neutral:'neutral',fields:'fields',fitReceipt:'fitReceipt',media:'media',queen:'queen'};
  for(const item of inputs) placeholders['sha.'+item.role]=item.sha256;
  for(const [key,file] of Object.entries(sources)) placeholders['source.'+key]=file;
  for(const [key,file] of Object.entries(exes)) placeholders['runtime.'+key]=file;
  for(const [key,file] of Object.entries(template)) placeholders['template.'+key]=file;
  for(const value of [...Object.values(commands),...(runtime.prepare?[runtime.prepare.command]:[])]) value.args.forEach(a=>expand(a,placeholders));
  for(const value of Object.values(env)) expand(value,placeholders);
  for(const folder of ['lib','python']) for(const item of await tree(path.join(ownRoot,folder),{skip:['__pycache__']})) inputs.push({role:`orchestrator.${folder}.${item.file}`,path:path.join(ownRoot,folder,item.file),sha256:item.sha256,bytes:item.bytes});
  for(const file of ['index.mjs','cli.mjs','package.json']) inputs.push({role:'orchestrator.'+file,...await fileRecord(path.join(ownRoot,file))});
  if(stableAppearance)for(const item of await tree(path.join(ownRoot,'../stable-appearance'),{skip:['__pycache__']}))inputs.push({role:'stableAppearance.'+item.file,path:path.join(ownRoot,'../stable-appearance',item.file),sha256:item.sha256,bytes:item.bytes});
  if(stableAppearance){const publicRoot=path.dirname(fileURLToPath(import.meta.resolve('../../../../../packages/queen-client/src/head/stable-appearance/schema.mjs')));for(const item of await tree(publicRoot))inputs.push({role:'stableAppearance.public.'+item.file,path:path.join(publicRoot,item.file),sha256:item.sha256,bytes:item.bytes});}
  // Portrait expression acquisition imports the reader's aperture contract even
  // when the caller stops before stable compilation. Bind its small closure.
  if(!stableAppearance&&runtime.recipe.expressionComposition==='portrait-v1-features')for(const name of ['speech-aperture.mjs','local-c1.mjs']){
    const file=fileURLToPath(import.meta.resolve('../../../../../packages/queen-client/src/head/stable-appearance/'+name));
    inputs.push({role:'expressionAperture.'+name,...await fileRecord(file)});
  }
  // Secrets/config text are represented by a hash, never copied to the journal.
  const {resume,until,...stableRuntime}=runtime;
  const identity=fingerprint({schema:'queen.head.recipe.v1',runtime:stableRuntime,template,inputs:inputs.map(({role,sha256,bytes})=>({role,sha256,bytes}))});
  return {runtime,template,root,out,inputs,identity,signal,nativeAttemptCache,nativeAcquisitionInputs,prefix,photoRecord,blocked,guideBundle,stages,raw,rawCache,rawViewCache,observed,expressions,expressionCache,lowerGrid,stableAppearance};
}
export async function preflightQueenHead(options) {
  try {
    const ctx=await prepareContext(options);
    return {schema:'queen.head.preflight.v1',status:ctx.blocked.length?'blocked':'ready',headOnly:!ctx.expressions,productionAccepted:false,inferenceRun:false,
      fingerprint:ctx.identity,stages:ctx.stages,blocked:ctx.blocked,checks:{filesHashed:ctx.inputs.length,photoHeaderChecked:true,runtimeExecuted:false,
        guideBundleSha256:ctx.guideBundle?.sha256??null,guideModuleFiles:ctx.guideBundle?.files.length??0,
        sandbox:'caller-attested; policy hash and scope binding checked, not executed',weights:'declared local files hashed; inventory completeness is caller responsibility'}};
  } catch(error) {throw safeError(error);}
}
export async function verifySources(ctx,{weights=true}={}) {
  for(const item of ctx.inputs) {
    if(!weights && item.role.startsWith('weight.')) continue;
    await fileRecord(item.path,{expected:item,executable:item.role.startsWith('runtime.')||item.role==='sandbox.executable'});
  }
  if(ctx.guideBundle) {
    const files=await tree(ctx.runtime.guideModules,{skip:['__pycache__']});
    requireThat(fingerprint({generatorSha256:ctx.guideBundle.generatorSha256,files})===ctx.guideBundle.sha256,'CHANGED','Guide package source inventory changed during the job');
  }
}
