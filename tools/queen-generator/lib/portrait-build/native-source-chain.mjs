import {validateSpeechOpeningResponse} from '../../../../packages/queen-client/src/head/stable-appearance/speech-opening-response.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,freshJson,canonical,within,noLinks} from '../photo-pipeline/lib/files.mjs';
import {runChild} from '../photo-pipeline/lib/process.mjs';
import {compileObservedQueenHead} from '../nodal2d/compile-observed-head.mjs';
import {compileQueenExpressionTracks} from '../nodal2d/compile-expression-tracks.mjs';
import {buildStableAppearance} from '../stable-appearance/build.mjs';
import {buildPortrait} from './build.mjs';
import {validateObservedHeadBase} from './observed-head-input.mjs';
import {validateNativeExpression,validateNativeAcquiredPhoto} from '../native-expression-generation.mjs';
import {validateNativePrincipalAppearance} from '../native-image-alpha.mjs';

const need=(v,m)=>{if(!v)throw Error(m);};
const ROOT=path.resolve(import.meta.dirname,'../..');
export const NATIVE_SOURCE_CHAIN_KIND='queen.native-portrait-source-chain.v1';
export const NATIVE_SOURCE_CHAIN_INPUTS=Object.freeze([
 'headObservations','headFields','headFit','headMedia','headMeasurements',
 'expressionSources','eyelidMeasurements','authoring','frontalCrop','oralScene',
 'reviewedLipBoundaries','reviewedClosedContact','nativeLabialBoundaries'
]);
export const NATIVE_SOURCE_CHAIN_STAGES=Object.freeze([
 'compileObservedHead','prepareExpressions','fitExpressions','compileExpressions','compileStableV4','compilePortrait'
]);
/** The workflow accepts measured preparation products, never an avatar. Its
 * three private archives are created in this run, with their normal compilers.
 * A missing input remains an explicit hole, not a previous subject fallback. */
export async function auditNativeSourceChain(file){
 const {value:v,record}=await readJson(file);
 need(v.kind===NATIVE_SOURCE_CHAIN_KIND&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(v.subject),'Typed native source chain and subject required');
 need(Object.keys(v).every(k=>['kind','subject','base','inputs','observedHead','commissuralTissue','upperArcadeProjection','oralAnatomicalOwnership','reviewedExternalLips','nativePrincipal','openingResponse','maxillaryRecession'].includes(k)),'Unknown source-chain field (external archives are forbidden)');
 need(v.inputs&&canonical(Object.keys(v.inputs).sort())===canonical([...NATIVE_SOURCE_CHAIN_INPUTS].sort()),'Explicit complete input role inventory required; use null for missing roles');
 const baseRecord=await fileRecord(v.base.path,{expected:v.base}),base=(await readJson(baseRecord.path)).value;
 const {guide}=await validateObservedHeadBase(base,{baseRgbSha256:base.reference.sha256,sourcePhotoSha256:base.original.sha256});
 const records={};const missing=[];
 for(const key of NATIVE_SOURCE_CHAIN_INPUTS){
  const r=v.inputs[key];if(r===null){missing.push(key);continue;}
  need(r&&Object.keys(r).every(k=>['path','sha256','bytes'].includes(k)),'Exact input file record required: '+key);
  records[key]=await fileRecord(r.path,{expected:r}); // pack input remains forbidden
 }
 if(v.observedHead!=null)records.observedHead=await fileRecord(v.observedHead.path,{expected:v.observedHead});
 if(v.upperArcadeProjection!=null)records.upperArcadeProjection=await fileRecord(v.upperArcadeProjection.path,{expected:v.upperArcadeProjection});
 if(v.oralAnatomicalOwnership!=null)records.oralAnatomicalOwnership=await fileRecord(v.oralAnatomicalOwnership.path,{expected:v.oralAnatomicalOwnership});
 if(v.reviewedExternalLips!=null)records.reviewedExternalLips=await fileRecord(v.reviewedExternalLips.path,{expected:v.reviewedExternalLips});
 if(v.commissuralTissue!=null)records.commissuralTissue=await fileRecord(v.commissuralTissue.path,{expected:v.commissuralTissue});
 if(v.nativePrincipal!=null)records.nativePrincipal=await fileRecord(v.nativePrincipal.path,{expected:v.nativePrincipal});
 if(v.openingResponse!=null)records.openingResponse=await fileRecord(v.openingResponse.path,{expected:v.openingResponse});
 if(v.maxillaryRecession!=null)records.maxillaryRecession=await fileRecord(v.maxillaryRecession.path,{expected:v.maxillaryRecession});
 // Fields and the original frontal crop are binary inputs. Their exact bytes
 // are checked above; their native consumers validate the respective formats.
 const data={};for(const[key,r]of Object.entries(records))if(!['headFields','frontalCrop'].includes(key))data[key]=(await readJson(r.path,{expected:r})).value;
 if(data.openingResponse)validateSpeechOpeningResponse(data.openingResponse);
 if(data.nativePrincipal)await validateNativePrincipalAppearance(data.nativePrincipal,{geometryReferenceRgbSha256:base.reference.sha256,frontalCrop:records.frontalCrop},async r=>{await fileRecord(r.path,{expected:r});return fs.readFile(r.path);});
 if(data.headObservations){
  const h=data.headObservations;
  need(h.schema==='queen.head.observed-bank.v1'&&h.nodes?.length===5&&h.targetPackUsed===false,'Five prepared native head observations required');
  const poses=[[0,0],[-1,0],[0,-1],[1,0],[0,1]];
  need(h.nodes.every((n,i)=>n.pointId===i&&n.textureId===i&&n.yaw===poses[i][0]&&n.pitch===poses[i][1]),'Ordered five-view head bank required');
  need(h.nodes[0].rgb.sha256===base.reference.sha256,'Head bank belongs to another approved base');
  for(const [i,n]of h.nodes.entries()){
   need(n.source?.sha256===guide.sha256,'Head observation root differs');
   for(const k of ['rgb','alpha','landmarks'])await fileRecord(n[k].path,{expected:n[k]});
   if(i){
    need(n.nativeImageGenEvidence?.normalized?.sha256===n.rgb.sha256,'Native head acquisition evidence missing');
    await validateNativeAcquiredPhoto(n.nativeImageGenEvidence,{base,guide,allowedReferences:[]});
   }
  }
 }
 if(data.expressionSources){
  const e=data.expressionSources;
  need(e.kind==='queen.native-expression-sources.v1'&&e.sourcePhotoSha256===base.original.sha256&&e.referenceSha256===base.reference.sha256,'Expression sources belong to another subject');
  need(e.expressions?.length===6,'Five jaws and one frontal blink required');
  const routes=new Set();
  for(const r of e.expressions){
   need(r.amount===1&&Number.isInteger(r.anchor)&&r.anchor>=0&&r.anchor<5&&(r.channel==='jawOpen'||r.channel==='blink'&&r.anchor===0),'Invalid portrait-v1 expression role');
   routes.add(r.anchor+':'+r.channel);
   for(const k of ['rgb','landmarks','generationReceipt'])await fileRecord(r[k].path,{expected:r[k]});
   const receipt=(await readJson(r.generationReceipt.path,{expected:r.generationReceipt})).value;
   need(receipt.schema==='queen.native-expression-generation.v1','New source chain requires explicit native expression admission, not a legacy generation cache');
   if(data.headObservations)await validateNativeExpression(receipt,r,data.headObservations.nodes[r.anchor],guide.sha256);
  }
  need(routes.size===6,'Duplicate or missing expression role');
 }
 if(data.authoring)need(data.authoring.schema==='queen.portrait-authoring-inputs.v2'&&data.authoring.subject===v.subject&&data.authoring.sourcePhotoSha256===base.original.sha256&&data.authoring.measurements?.length===5,'Five-view oral authoring belongs to another subject');
 if(data.oralScene)need(data.oralScene.scene?.kind==='photographic-oral-scene-v3'&&data.oralScene.scene.baseRgbSha256===base.reference.sha256,'Native scene v3 belongs to another reference');
 const report={kind:'queen.native-portrait-source-chain-audit.v1',input:record,subject:v.subject,base:baseRecord,records,missing,ready:missing.length===0,stages:NATIVE_SOURCE_CHAIN_STAGES,externalArchiveIngredient:false,admissionScope:'File and role preflight only. Existing native preparation, generation, anatomical and compiler gates remain mandatory.',productionAccepted:false};
 return {report,value:v,base,data};
}

export async function buildNativeSourceChain({input,outputDir,runtime,signal,onProgress=()=>{}}){
 const a=await auditNativeSourceChain(input),{report,value,base,data}=a;
 need(report.ready,'Native source chain is incomplete: '+report.missing.join(', '));
 const out=path.resolve(outputDir);need(within(runtime.writeRoot,out),'Native source chain output leaves write root');await noLinks(out,{missing:true});
 const sandbox=runtime.sandbox;need(sandbox?.networkDenied&&sandbox.writesConfined&&sandbox.packReadsDenied,'Offline native sandbox required');
 await fileRecord(sandbox.profile,{expected:{sha256:sandbox.profileSha256}});
 const prefix={executable:sandbox.executable,args:sandbox.args.map(s=>s.replaceAll('{writeRoot}',runtime.writeRoot).replaceAll('{sandboxProfile}',sandbox.profile))};
 const env={...runtime.env,HF_HUB_OFFLINE:'1',PYTHONDONTWRITEBYTECODE:'1',PYTHONPATH:path.join(ROOT,'python'),QUEEN_OFFLINE_STAGE_ROOT:path.resolve(runtime.writeRoot)};
 const p=k=>report.records[k].path;
 await fs.mkdir(out,{mode:0o700});await freshJson(path.join(out,'input-audit.json'),report);
 const run=async command=>{
  need(['pythonScientific','pythonMatting'].includes(command.executable),'No generator process in native source assembly');
  await runChild({executable:runtime.executables[command.executable],args:command.args,cwd:out,env,prefix,signal,timeoutMs:1200000});
 };
 const stage=async(name,f)=>{onProgress({stage:name,status:'running'});const r=await f();onProgress({stage:name,status:'complete'});return r;};
 const head=path.join(out,'observed-head.queen');
 await stage('compileObservedHead',()=>compileObservedQueenHead({observations:p('headObservations'),fields:p('headFields'),fitReceipt:p('headFit'),media:p('headMedia'),output:head,coverageInterpolation:'signed-distance-native-alpha-v1'}));
 const expressionInput=path.join(out,'expression-input.json'),expressions=path.join(out,'expressions'),fit=path.join(out,'expression-fit');
 await freshJson(expressionInput,{schema:'queen.face.expression-tracks-input.v1',authoringProfile:'portrait-v1-features',nativeValidatorNode:await fileRecord(process.execPath),headArchive:await fileRecord(head,{packOutput:true}),headObservations:report.records.headObservations,headFit:report.records.headFit,headFields:report.records.headFields,headMedia:report.records.headMedia,expressions:data.expressionSources.expressions,eyelidMeasurements:report.records.eyelidMeasurements});
 await stage('prepareExpressions',()=>run({executable:'pythonMatting',args:[path.join(ROOT,'python/prepare_expression_tracks.py'),'--manifest',expressionInput,'--output',expressions,'--cwebp',runtime.executables.cwebp]}));
 await stage('fitExpressions',()=>run({executable:'pythonScientific',args:[path.join(ROOT,'python/fit_expression_meshes.py'),'--observations',path.join(expressions,'observations.json'),'--output',fit,'--local-features']}));
 const expressionArchive=path.join(out,'expressions.queen');
 await stage('compileExpressions',()=>compileQueenExpressionTracks({observations:path.join(expressions,'observations.json'),fitReceipt:path.join(fit,'receipt.json'),media:path.join(expressions,'media.json'),output:expressionArchive}));
 const stable=await stage('compileStableV4',()=>buildStableAppearance({sourceArchive:expressionArchive,observations:p('headObservations'),measurements:p('headMeasurements'),repairs:[],measuredMotion:true,resources:{prepare:runtime.sources.stablePrepare,faceTopology:runtime.sources.faceTopology,parserCode:runtime.sources.faceParserCode,parserWeights:runtime.sources.faceParserWeights,cwebp:runtime.executables.cwebp},outputDir:path.join(out,'stable'),run}));
 const portrait=await stage('compilePortrait',()=>buildPortrait({source:stable.output.path,photo:base.original.path,authoring:p('authoring'),measurements:p('headMeasurements'),frontalCrop:p('frontalCrop'),nativeMatting:p('headObservations'),oralScene:p('oralScene'),reviewedLipBoundaries:p('reviewedLipBoundaries'),reviewedClosedContact:p('reviewedClosedContact'),nativeLabialBoundaries:p('nativeLabialBoundaries'),...(value.nativePrincipal?{nativePrincipal:p('nativePrincipal')}:{}),...(value.openingResponse?{openingResponse:p('openingResponse')}:{}),...(value.maxillaryRecession?{maxillaryRecession:p('maxillaryRecession')}:{}),...(value.reviewedExternalLips?{reviewedExternalLips:p('reviewedExternalLips')}:{}),...(value.observedHead?{observedHead:p('observedHead')}:{}),...(value.upperArcadeProjection?{upperArcadeProjection:p('upperArcadeProjection')}:{}),...(value.commissuralTissue?{commissuralTissue:p('commissuralTissue')}:{}),...(value.oralAnatomicalOwnership?{oralAnatomicalOwnership:p('oralAnatomicalOwnership')}:{}),jawBoundaryRepair:true,measuredLipProfiles:true,expressionMasterMedia:path.join(expressions,'media.json'),outputDir:path.join(out,'portrait'),runtime,signal,onProgress}));
 for(const r of [report.input,report.base,...Object.values(report.records)])await fileRecord(r.path,{expected:r});
 const receipt={kind:'queen.native-portrait-source-chain-receipt.v1',status:'complete',subject:value.subject,inputs:report,head:await fileRecord(head,{packOutput:true}),expressions:await fileRecord(expressionArchive,{packOutput:true}),stable:stable.output,portrait:portrait.output,externalArchiveIngredient:false,productionAccepted:false,visualAccepted:false};
 await freshJson(path.join(out,'receipt.json'),receipt);return receipt;
}
