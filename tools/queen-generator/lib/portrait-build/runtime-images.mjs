import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {runtimeImageInputs} from './runtime-encoder.mjs';
import {fileRecord, readJson} from '../photo-pipeline/lib/files.mjs';
import {HeadPipelineError} from '../photo-pipeline/lib/errors.mjs';
import {prepareMouthMaterials} from './prepare-mouth-materials.mjs';
import {calibrateLipColors} from './lip-color.mjs';
import {assertLabialSourceContinuity} from './labial-source-continuity.mjs';
import {prepareRuntimeFeatureRegions} from './runtime-feature-regions.mjs';
import {prepareRuntimeOralSceneImages} from './runtime-oral-images.mjs';
import {validatePhotographicOralScene} from '../../../../packages/queen-client/src/head/stable-appearance/photographic-oral-scene.mjs';

export const PHOTO_WATERMARK={enabled:true,owner:'cercledesreines.com',scheme:'trustmark-q'};
export const PHOTO_WATERMARK_PAYLOAD='1'+Array.from('cerclereines',char=>(char.charCodeAt(0)-97).toString(2).padStart(5,'0')).join('');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

async function expressionMasterLookup(manifest){
 const {value,record}=await readJson(manifest);
 if(value.status!=='complete'||!Array.isArray(value.rows))throw Error('Invalid native expression media receipt');
 const head=value.headMedia?await readJson(value.headMedia.path,{expected:value.headMedia}):null;
 return async bytes=>{
  const target=digest(bytes);
  const row=value.rows.find(r=>r.webpSha256===target);
  if(!row)return null;
  const lineage=row.inheritedVerbatim?head?.value.rows.find(r=>r.textureId===row.textureId&&r.webpSha256===target):row;
  if(!lineage||lineage.masterSha256!==row.masterSha256||!Number.isSafeInteger(row.textureId)||row.textureId<0)throw Error('Native expression master lineage differs');
  const file=path.join(path.dirname(row.inheritedVerbatim?head.record.path:record.path),row.textureId+'.master.png');
  const png=await fs.readFile((await fileRecord(file,{expected:{sha256:row.masterSha256}})).path);
  if(digest(png)!==row.masterSha256)throw Error('Native expression master changed during read');
  return png;
 };
}

/** Bind the final decoder proof to the exact photo bytes sent to the container. */
export function verifyMinimumPhotoWatermark(images,reports,archive='.queen'){
 const byKey=new Map(reports.map(row=>[row.key,row]));
 const marked=new Set();
 for(const row of images){
  if(row.role!=='photo')continue;
  const watermark=byKey.get(row.key)?.watermark;
  if(!watermark)throw new Error('Missing final watermark report: '+row.key);
  if(watermark.scheme!=='trustmark-q-webp90-v1'||watermark.owner!==PHOTO_WATERMARK.owner||
     watermark.encoding!=='BCH_5'||watermark.decoderSchema!==1||watermark.payload!==PHOTO_WATERMARK_PAYLOAD)
   throw new Error('Watermark proof differs from the site payload and model contract: '+row.key);
  const actual=createHash('sha256').update(row.bytes).digest('hex');
  if(actual!==watermark.encodedSha256)throw new Error('Final texture differs from watermark proof: '+row.key);
  if(watermark.decoded===true&&['applied','already-present'].includes(watermark.status))marked.add(actual);
  else if(watermark.status!=='skipped'||watermark.decoded!==false||actual!==watermark.baselineSha256)
   throw new Error('Invalid watermark decision: '+row.key);
 }
 if(marked.size<1)throw new HeadPipelineError('PREPARATION_GATE',`No verified photographic watermark survives final WebP90; ${archive} generation stopped`);
 return marked.size;
}

/** Whole oral photographs use a lossless policy. The minimum verified mark
 * remains mandatory on the other photographs; this policy does not relax it. */
export function verifyLosslessOralImages(images,reports){
 const byKey=new Map(reports.map(row=>[row.key,row]));
 for(const row of images){
  if(row.role!=='oral-photo')continue;
  const r=byKey.get(row.key),hash=createHash('sha256').update(row.bytes).digest('hex');
  if(!row.key.startsWith('mouth-')||r?.role!=='oral-photo'||r.visibleRgbRMSE!==0||r.alphaExact!==true||
     !['lossless','unchanged'].includes(r.selected)||r.encodedSha256!==hash||r.watermark)
   throw Error('Photographic oral delivery changed acquired pixels: '+row.key);
 }
}

/** Preserve the established neutral lip calibration for independent oral scenes.
 * This stage only receives the lip atlas: native scene photographs never enter
 * the colour adjustment or the historical mouth reconstruction pipeline. */
export function prepareOralSceneLipPixels(bank,input,scene){
 validatePhotographicOralScene(scene);
 if(bank?.version!==2||scene.baseRgbSha256!==bank.referenceRgbSha256)throw Error('Oral scene lip bank differs from its portrait');
 const count=bank.anchors.reduce((n,anchor)=>n+anchor.nodes.length,0);
 if(input.length!==count||input.some(p=>!(p instanceof Uint8Array)||p.length!==256*256*4))throw Error('Invalid oral scene lip pixels');
 for(const [i,pixels]of input.entries())assertLabialSourceContinuity(pixels,'mouth-'+i);
 const lip=calibrateLipColors(bank,input);
 for(let i=0;i<input.length;i++){
  for(let j=3;j<input[i].length;j+=4)if(input[i][j]!==lip.banks[i][j])throw Error('Oral scene lip alpha changed');
  for(let j=128*256*4;j<input[i].length;j++)if(input[i][j]!==lip.banks[i][j])throw Error('Oral scene unused interior pixels changed');
 }
 const reference=lip.diagnostics.referenceLayer;
 if(input[reference]!==lip.banks[reference])throw Error('Oral scene neutral lip reference changed');
 return {banks:lip.banks,material:scene,diagnostics:{kind:'native-photographic-oral-scene',
  independentOralPixels:true,lipPixelsReconstructed:false,lipColor:lip.diagnostics,
  lipAlphaChangedChannels:0,neutralLipChangedChannels:0,unusedInteriorChangedChannels:0}};
}

/** Fail before any paid inference when the local image toolchain is incomplete. */
export async function checkRuntimeImageRuntime(runtime,signal){
 if(!runtime.executables.pythonImages)throw new Error('Missing dedicated pythonImages runtime');
 await fileRecord(await fs.realpath(runtime.executables.pythonImages));
 const sandbox=runtime.sandbox;
 if(!sandbox.networkDenied||!sandbox.writesConfined||!sandbox.packReadsDenied)throw new Error('Offline image sandbox required');
 await fileRecord(sandbox.profile,{expected:{sha256:sandbox.profileSha256}});
 const args=sandbox.args.map(s=>s.replaceAll('{writeRoot}',runtime.writeRoot).replaceAll('{sandboxProfile}',sandbox.profile));
 const {stdout}=await promisify(execFile)(sandbox.executable,[...args,runtime.executables.pythonImages,
  path.join(import.meta.dirname,'python/runtime_watermark.py'),'--preflight'],
  {cwd:runtime.writeRoot,env:{...runtime.env,PYTHONDONTWRITEBYTECODE:'1'},signal,timeout:30000,maxBuffer:1024*1024});
 return JSON.parse(stdout);
}

export async function prepareRuntimeImages(decoded,{directory,runPython,mode='webp90',watermark=mode==='webp90'?PHOTO_WATERMARK:null,expressionMasterMedia,textureEdits,watermarkRepairs,upperDentalSymmetry,upperDentalTerminals,visibleDentalContact,dentalReconstruction,oralDonor,oralScene,commissural}){
 if(!['webp90','lossless'].includes(mode))throw new RangeError('Unknown final photo policy');
 if(oralScene){
  validatePhotographicOralScene(oralScene.scene);
  if(oralScene.scene.baseRgbSha256!==decoded.manifest.sources[0].rgbSha256)throw Error('Oral scene belongs to another portrait');
  if(oralDonor||upperDentalSymmetry||upperDentalTerminals||visibleDentalContact||dentalReconstruction)throw Error('Acquired oral scene forbids substituted or reconstructed oral pixels');
 }
 await fs.mkdir(directory,{recursive:true});
 const masterDirectory=path.join(path.dirname(directory),'texture-masters');
 await fs.mkdir(masterDirectory);
 const expressionMaster=expressionMasterMedia?await expressionMasterLookup(expressionMasterMedia):null;
 const edits=new Map();
 if(textureEdits){
  const {value,record}=await readJson(textureEdits);
  if(value.schema!=='queen.texture-masters.v1'||!Array.isArray(value.textures))throw Error('Invalid revised texture master manifest');
  for(const row of value.textures.filter(r=>r.parentSha256)){
   if(!/^(portrait|(hair|face|volume)-[01])$/.test(row.key)||row.role!=='photo'||edits.has(row.key)||!/^([a-z0-9-]+)\.png$/.test(row.file))throw Error('Invalid revised portrait chart: '+row.key);
   const input=await fileRecord(path.join(path.dirname(record.path),row.file),{expected:row});
   const source=path.join(directory,row.key+'.edit.png');
   await fs.copyFile(input.path,source);
   await fileRecord(source,{expected:input});
   edits.set(row.key,{source,sha256:input.sha256,parentSha256:row.parentSha256});
  }
  if(!edits.size)throw Error('No revised PNG master in texture edit manifest');
 }
 const images=[];
 for(const [key,value] of Object.entries(runtimeImageInputs(decoded))){
  const source=path.join(directory,key+'.source.webp'),output=path.join(directory,key+'.encoded');
  const native=key.startsWith('expression-')?await expressionMaster?.(value.image):null;
  await fs.writeFile(source,native??value.image,{flag:'wx'});
  const alphaReference=native?path.join(directory,key+'.registered.webp'):null;
  if(alphaReference)await fs.writeFile(alphaReference,value.image,{flag:'wx'});
  const photographic=(oralScene||['photographic-oral-material-v1','photographic-oral-material-v2'].includes(decoded.manifest.mouthBank.preparedMaterials?.kind))&&key.startsWith('mouth-');
  if(photographic&&watermarkRepairs?.[key])throw Error('Photographic oral pixels cannot carry a watermark repair');
  const role=photographic?'oral-photo':['rim','fiber'].includes(key)?key:'photo';
  images.push({key,role,source,output,...(alphaReference&&{alphaReference}),...(['photo','oral-photo'].includes(role)?{master:path.join(masterDirectory,key+'.png')} : {}),...(edits.has(key)&&{edit:edits.get(key)}),...(watermarkRepairs?.[key]?{watermarkRepair:watermarkRepairs[key]}:{})});
 }
 const attachment=decoded.manifest.mouthBank.labialAttachment;
 const mouth=images.filter(row=>row.key.startsWith('mouth-')&&(!attachment||row.key!=='mouth-'+attachment.textureId)).map(row=>({...row,pixels:row.source+'.rgba'}));
 const oralRequest=path.join(directory,'oral-request.json');
 await fs.writeFile(oralRequest,JSON.stringify(mouth),{flag:'wx'});
 await runPython(path.join(import.meta.dirname,'python/decode_oral_pixels.py'),[oralRequest]);
 let donor;
 if(oralDonor){
  const rows=Object.entries(oralDonor.layerRecords).map(([role,source])=>({role,source,output:path.join(directory,'oral-donor-'+role+'.rgba')}));
  const request=path.join(directory,'oral-donor-request.json');await fs.writeFile(request,JSON.stringify(rows),{flag:'wx'});
  await runPython(path.join(import.meta.dirname,'python/decode_oral_donor.py'),[request]);
  donor={...oralDonor,layers:Object.fromEntries(await Promise.all(rows.map(async r=>[r.role,new Uint8Array(await fs.readFile(r.output))])))};
 }
 const acquiredPixels=await Promise.all(mouth.map(async row=>new Uint8Array(await fs.readFile(row.pixels))));
 const prepared=oralScene?prepareOralSceneLipPixels(decoded.manifest.mouthBank,acquiredPixels,oralScene.scene):
  prepareMouthMaterials(decoded.manifest.mouthBank,acquiredPixels,{posteriorDonor:decoded.manifest.mouthBank.posteriorDonor,upperDentalSymmetry,upperDentalTerminals,visibleDentalContact,dentalReconstruction,oralDonor:donor});
 if(prepared.bank)decoded.manifest.mouthBank=prepared.bank;
 for(const [i,row]of mouth.entries()){
  const pixels=row.source+'.prepared.rgba';await fs.writeFile(pixels,prepared.banks[i],{flag:'wx'});
  images.find(image=>image.key===row.key).premultipliedRgba=pixels;
 }
 await fs.writeFile(path.join(directory,'oral-preparation.json'),JSON.stringify(prepared.diagnostics,null,2)+'\n',{flag:'wx'});
 const file=path.join(directory,'request.json'),report=path.join(directory,'report.json');
 await fs.writeFile(file,JSON.stringify({mode,images,report,watermark,strictWebp90:mode==='webp90'}),{flag:'wx'});
 await runPython(path.join(import.meta.dirname,'python/encode_runtime_images.py'),[file]);
 const outputs=await Promise.all(images.map(async row=>({...row,bytes:new Uint8Array(await fs.readFile(row.output))})));
 const reports=JSON.parse(await fs.readFile(report,'utf8'));
 verifyLosslessOralImages(outputs,reports);
 if(watermark)verifyMinimumPhotoWatermark(outputs,reports);
 // A cropped feature never claims to retain a photographic watermark. Keep
 // the required verified mark on an unchanged, non-feature photograph.
 const retainedMark=reports.some(r=>!r.key.startsWith('expression-')&&r.watermark?.decoded===true&&['applied','already-present'].includes(r.watermark.status));
 const regions=!watermark||retainedMark?await prepareRuntimeFeatureRegions(decoded,outputs,{directory:path.join(directory,'feature-regions'),masterDirectory,runPython}):null;
 const masters=[];
 for(const row of outputs.filter(row=>row.master)){
  const selected=regions?.masters[row.key]??reports.find(r=>r.key===row.key);
  const {file,sha256,size,sourceSha256}=selected.master;
  const record=await fileRecord(path.join(masterDirectory,file),{expected:{sha256}});
  masters.push({key:row.key,role:row.role,file,sha256,bytes:record.bytes,size,sourceSha256,deliverySha256:selected.encodedSha256});
 }
 const masterManifest=path.join(masterDirectory,'manifest.json');
 await fs.writeFile(masterManifest,JSON.stringify({schema:'queen.texture-masters.v1',textures:masters},null,2)+'\n',{flag:'wx'});
 const sceneImages=oralScene?await prepareRuntimeOralSceneImages(oralScene,{directory:path.join(directory,'oral-scene'),runPython,mode,commissural,lipOutputs:outputs.filter(row=>row.key.startsWith('mouth-')),attachmentTextureId:decoded.manifest.mouthBank.labialAttachment?.textureId}):null;
 return {...Object.fromEntries(outputs.map(row=>[row.key,{[['photo','oral-photo'].includes(row.role)?'image':'pixels']:row.bytes}])),
  ...regions?.images,oralMaterial:prepared.material,...sceneImages,textureMasters:await fileRecord(masterManifest),...(regions?{featureRegionsReport:await fileRecord(regions.report)}:{})};
}
