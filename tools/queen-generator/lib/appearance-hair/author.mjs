import fs from'node:fs/promises';import path from'node:path';import os from'node:os';import{createHash}from'node:crypto';import{execFile}from'node:child_process';import{promisify}from'node:util';import{parseArgs}from'node:util';
import{decodeRuntimePortrait}from'../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import{decodePortraitHair,applyHairFields,hairMaterial,encodeHairArray,validateHairManifest}from'../../../../packages/queen-client/src/appearance/portrait-hair.mjs';
import{compileContinuousSurface}from'../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import{hairSpatialPose}from'../../../../packages/queen-client/src/head/stable-appearance/hair-volume.mjs';
import{QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C}from'../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import{encodeContainer}from'../nodal2d/container-writer.mjs';
import {checkHairAngles, requireMatchedHairAngles} from './check-angles.mjs';
import {encodeHairMasterPhotos} from './encode-master-photos.mjs';
const run=promisify(execFile),sha=b=>createHash('sha256').update(b).digest('hex'),need=(v,m)=>{if(!v)throw Error(m);};
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
/** Split the existing compressed WebP into exact RIFF blocks. Sharing ALPH or
 * other common blocks never decodes/re-encodes RGB and is byte reversible. */
function photoParts(bytes,add){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),parts=[add(bytes.subarray(0,12),K.binary,C.raw)];
 for(let i=12;i<bytes.length;){need(i+8<=bytes.length,'Truncated WebP part');const size=view.getUint32(i+4,true),end=i+8+size+(size%2);need(end<=bytes.length,'Truncated WebP chunk');parts.push(add(bytes.subarray(i,end),K.binary,C.raw));i=end;}
 return parts;
}
/** Compare complete containers, including directory, padding and manifest.
 * At most five photo groups means at most 32 candidates. Splitting a face or
 * other group is retained only when the final file becomes smaller. */
export function chooseHairPhotoStorage(template,sourceChunks,sourcePhotos){
 const canonical=new Map();for(const p of template.photos)if(!canonical.has(p.imageSha256))canonical.set(p.imageSha256,p.group);
 const groups=[...new Set(canonical.values())];let best,baselineBytes;
 for(let bits=0;bits<(1<<groups.length);bits++){
  const manifest=structuredClone(template),chunks=[null],dedup=new Map(),add=(bytes,kind,codec=kind===K.webp?C.raw:C.gzip)=>{const key=kind+':'+sha(bytes);if(dedup.has(key))return dedup.get(key);const id=chunks.length;chunks.push({kind,codec,alignment:16,logicalBytes:bytes});dedup.set(key,id);return id;};
  const selected=groups.filter((_,i)=>bits&(1<<i));
  for(const p of manifest.photos){const image=sourcePhotos.get(p.imageSha256);p.parts=selected.includes(canonical.get(p.imageSha256))?photoParts(image,add):[add(image,K.binary,C.raw)];}
  const copy=id=>{const ch=sourceChunks[id];return add(ch.logicalBytes,ch.kind,ch.codec);};
  for(const p of manifest.masks)p.chunk=copy(p.chunk);
  for(const key of['surface','fiber','thickness'])if(manifest[key])for(const part of['indices','values'])manifest[key][part]=copy(manifest[key][part]);
  validateHairManifest(manifest);chunks[0]={kind:K.manifest,codec:C.gzip,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(manifest))};
  const bytes=encodeContainer(chunks);if(bits===0)baselineBytes=bytes.length;
  if(!best||bytes.length<best.bytes.length)best={bytes,manifest,chunks,selected};
 }
 return{...best,baselineBytes,savedFileBytes:baselineBytes-best.bytes.length};
}
function sparse(rows,components,add){
 const maxima=Array.from({length:components},(_,c)=>rows.reduce((v,row)=>Math.max(v,Math.abs(row[c])),0)),scales=maxima.map(m=>m/32767||1/32767),indices=[],values=[];let maximumComponentErrorPx=0;
 for(let i=0;i<rows.length;i++){
  const q=rows[i].map((v,c)=>Math.round(v/scales[c]));if(q.some(v=>v)){indices.push(i);values.push(...q);}
  for(let c=0;c<components;c++)maximumComponentErrorPx=Math.max(maximumComponentErrorPx,Math.abs(rows[i][c]-q[c]*scales[c])*768);
 }
 if(!indices.length)return{descriptor:null,report:{sites:0,maximumComponentErrorPx:0}};
 return{descriptor:{encoding:'sparse-i16-v1',count:indices.length,components,scales,indices:add(encodeHairArray(Uint32Array.from(indices)),K.binary),values:add(encodeHairArray(Int16Array.from(values)),K.binary)},report:{sites:indices.length,maximumComponentErrorPx}};
}
/** One .hair per haircut. Oral images, facial features and neutral mesh stay in
 * the exact supplied base; a newer base's expression corrections are preserved. */
export async function authorPortraitHair(baseBytes,targetBytes,{id,name,provenance,reviewState='draft',python='python3',angles,posePython=python,poseModel,textureMasters,pythonImages=python,maximumErrorPx=.001}={}){
 const own=v=>{need(v instanceof ArrayBuffer||ArrayBuffer.isView(v),'Archive bytes required');return v instanceof ArrayBuffer?new Uint8Array(v.slice(0)):new Uint8Array(v.buffer,v.byteOffset,v.byteLength).slice();};
 baseBytes=own(baseBytes);targetBytes=own(targetBytes);provenance=structuredClone(provenance);
 const base=await decodeRuntimePortrait(baseBytes),target=await decodeRuntimePortrait(targetBytes),n=base.manifest.vertices;
 need(angles && poseModel, 'Hair authoring requires verified angular inputs and the pinned pose model');
 const angleReview = await checkHairAngles(baseBytes, base.manifest, angles, {
  python: posePython, model: poseModel, targetSha256: sha(targetBytes),
 });
 requireMatchedHairAngles(angleReview);
 need(!base.observedHead&&!target.observedHead,'Observed-head corrections need dedicated hair authoring');
 for(const key of['reference','indices'])need(same(Array.from(base.geometry[key]),Array.from(target.geometry[key])),'Neutral mesh or topology changed');
 for(const key of['calibration','sources','nativeIris','nativeIrisRadii','nativeNose'])need(same(base.manifest[key],target.manifest[key]),'Hair cannot change '+key);
 need(same(base.manifest.motionRig.landmarks,target.manifest.motionRig.landmarks)&&base.manifest.motionRig.surfaceDepth.gain===target.manifest.motionRig.surfaceDepth.gain,'Facial calibration changed');
 for(const key of['hairAppearance','faceAppearance'])need(base.manifest[key].gain===target.manifest[key].gain,'Appearance gain changed');
 need(base.manifest.hairVolume.fadeYawDegrees===target.manifest.hairVolume.fadeYawDegrees&&same(base.manifest.rendering,target.manifest.rendering),'Rendering contract changed');
 for(const key of['rimBlend','fiberRegistration'])need(base.manifest.hairVolume[key].gain===target.manifest.hairVolume[key].gain,'Hair blend gain changed');
 for(const group of['tiles','oralMedia','commissuralMedia']){const a=base.mouthBank[group]??[],b=target.mouthBank[group]??[];need(a.length===b.length&&a.every((p,i)=>sha(p.image)===sha(b[i].image)),'Hair cannot replace mouth photographs');}
 const chunks=[null],dedup=new Map(),add=(bytes,kind,codec=kind===K.webp?C.raw:C.gzip)=>{const key=kind+':'+sha(bytes);if(dedup.has(key))return dedup.get(key);const id=chunks.length;chunks.push({kind,codec,alignment:16,logicalBytes:bytes});dedup.set(key,id);return id;},photos=[],sourcePhotos=new Map(),charts=new Map();
 const frontalSha256=sha(target.media[0].image);
 for(const[group,count]of[['portrait',1],['expressions',2],['hair',2],['face',2],['volume',2]])for(let i=0;i<count;i++){
  const a=hairMaterial(base,group,i),b=hairMaterial(target,group,i);
  if(sha(a.image)===sha(b.image))continue;
  need(same(a.regions,b.regions)&&same(a.size,b.size),'Photo chart changed');
  const size=b.size??base.manifest.size,deliverySha256=sha(b.image);
  const key=group==='portrait'||(group==='expressions'&&i===0&&deliverySha256===frontalSha256)?'portrait':
   group==='expressions'?'expression-'+(i*2):group+'-'+i;
  charts.set(key,{key,size,deliverySha256,reviewedBytes:b.image});
  photos.push({group,index:i,key,parts:[],baseImageSha256:sha(a.image),size});
 }
 const masks=[],temp=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-hair-'));
 let imageProof;
 try{
 imageProof=await encodeHairMasterPhotos([...charts.values()],{manifest:textureMasters,directory:temp,python:pythonImages});
 for(const photo of photos){
  const bytes=imageProof.images.get(photo.key);
  delete photo.key;
  photo.imageSha256=sha(bytes);
  sourcePhotos.set(photo.imageSha256,bytes);
 }
 for(const[key,channels]of[['rim',1],['fiber',2]]){
  const a=base.hairVolume[key].pixels,b=target.hairVolume[key].pixels;if(sha(a)===sha(b))continue;
  const input=path.join(temp,key+'.pixels'),output=path.join(temp,key+'.webp');await fs.writeFile(input,b);
  await run(python,[path.join(import.meta.dirname,'encode-mask.py'),'--input',input,'--output',output,'--channels',String(channels)]);
  masks.push({name:key,channels,chunk:add(new Uint8Array(await fs.readFile(output)),K.webp),pixelSha256:sha(b)});
 }}finally{await fs.rm(temp,{recursive:true,force:true});}
 const za=new Float64Array(n),zb=new Float64Array(n);for(const[i,z]of base.manifest.motionRig.surfaceDepth.entries)za[i]=z;for(const[i,z]of target.manifest.motionRig.surfaceDepth.entries)zb[i]=z;
 const surface=sparse(Array.from({length:n},(_,i)=>[0,1,2].map(c=>target.geometry.surfaceBasis[i*3+c]-base.geometry.surfaceBasis[i*3+c]+(c===2?zb[i]-za[i]:0))),3,add);
 const fiber=sparse(Array.from({length:n},(_,i)=>Array.from({length:8},(_,c)=>{const j=Math.floor(c/2)*n*2+i*2+c%2;return target.hairVolume.fiber.fields[j]-base.hairVolume.fiber.fields[j];})),8,add);
 const thickness=sparse(Array.from({length:n},(_,i)=>[target.manifest.hairVolume.depthOffsets[i]-base.manifest.hairVolume.depthOffsets[i]]),1,add);
 const template={schema:'queen.appearance.hair',version:1,category:'hair',id,name,reviewState,baseSha256:sha(baseBytes),vertexCount:n,provenance,photos,masks,surface:surface.descriptor,fiber:fiber.descriptor,thickness:thickness.descriptor,volume:{terminalCaps:target.manifest.hairVolume.terminalCaps??null,upperCapClosure:target.manifest.hairVolume.upperCapClosure??null}};
 const neckSkinContact=target.bodyFoundation?.manifest.neckSkinContact;
 if(neckSkinContact)template.neckSkinContact=neckSkinContact;
 const packed=chooseHairPhotoStorage(template,chunks,sourcePhotos),{bytes,manifest}=packed,decoded=await decodePortraitHair(bytes),state=applyHairFields(base,decoded);
 const expected = compileContinuousSurface(target.manifest, target.geometry, target.manifest.motionRig, {independentAxes:true});
 const restored = compileContinuousSurface(state.manifest, state.geometry, state.manifest.motionRig, {independentAxes:true});
 const limits = base.manifest.calibration.requestedDegreesPerUnit;
 const depthDifference = target.manifest.hairVolume.depthOffsets.map((depth, i) => depth - state.manifest.hairVolume.depthOffsets[i]);
 let maximumProjectionErrorPx = 0;
 let maximumRearProjectionErrorPx = 0;
 for (let yi = -10; yi <= 10; yi++) for (let pi = -10; pi <= 10; pi++) {
  const yaw = yi / 10 * limits.yaw, pitch = pi / 10 * limits.pitch;
  expected.update(yaw, pitch, 0, 0);
  restored.update(yaw, pitch, 0, 0);
  const [dx,dy] = hairSpatialPose(yaw, pitch, 0, target.manifest.hairVolume.fadeYawDegrees).projection;
  for (let vertex = 0; vertex < n; vertex++) {
   const i = vertex * 2, thickness = depthDifference[vertex];
   maximumProjectionErrorPx = Math.max(maximumProjectionErrorPx,
    Math.abs(expected.headTarget[i] - restored.headTarget[i]) * 768,
    Math.abs(expected.headTarget[i+1] - restored.headTarget[i+1]) * 768);
   // Rear thickness lives along the viewing axis at rest. Measure its effect
   // with the same projection used by the renderer, including surface error.
   const errorX = expected.rearTarget[i] - restored.rearTarget[i] + thickness * dx;
   const errorY = expected.rearTarget[i+1] - restored.rearTarget[i+1] + thickness * dy;
   maximumRearProjectionErrorPx = Math.max(maximumRearProjectionErrorPx, Math.hypot(errorX, errorY) * 768);
  }
 }
 need(Number.isFinite(maximumErrorPx) && maximumErrorPx > 0 && maximumErrorPx <= .01
  && Math.max(maximumProjectionErrorPx, maximumRearProjectionErrorPx) <= maximumErrorPx,
 'Hair reconstruction exceeds the projection error budget');
 need(fiber.report.maximumComponentErrorPx <= maximumErrorPx, 'Hair fiber reconstruction exceeds the error budget');
 const photoIds=new Set(manifest.photos.flatMap(p=>p.parts)),photoBytesBefore=[...sourcePhotos.values()].reduce((s,b)=>s+b.length,0),photoBytesAfter=[...photoIds].reduce((s,id)=>s+packed.chunks[id].logicalBytes.length,0);
 need(decoded.photos.every(p=>sha(p.image)===p.imageSha256&&Buffer.from(p.image).equals(Buffer.from(sourcePhotos.get(p.imageSha256)))),'Photo factorization must be byte exact');
 const report={schema:'queen.hair.authoring-review.v1',id,baseSha256:sha(baseBytes),sourceTargetSha256:sha(targetBytes),sha256:sha(bytes),bytes:bytes.length,photoDescriptors:photos.length,physicalPhotos:sourcePhotos.size,photoFactorization:{method:'beneficial-shared-riff-blocks-v1',byteExact:true,groups:packed.selected,baselineFileBytes:packed.baselineBytes,savedFileBytes:packed.savedFileBytes,bytesBefore:photoBytesBefore,bytesAfter:photoBytesAfter,savedPayloadBytes:photoBytesBefore-photoBytesAfter,storedParts:photoIds.size},maskCount:masks.length,vertexCount:n,corrections:{surface:surface.report,fiber:fiber.report,thickness:thickness.report},posesChecked:441,maximumProjectionErrorPx,maximumRearProjectionErrorPx,maximumErrorPx,oralPhotographsShared:true,baseMouthMetadataPreserved:true,targetMouthMetadataDiffers:!same(base.manifest.mouthBank,target.manifest.mouthBank),neutralMeshShared:true,facialFeaturesShared:true,baseQueenModified:false};
 const watermarks=imageProof.reports.filter(row=>row.watermark.decoded===true).map(row=>row.watermark);
 need(watermarks.length>0&&watermarks.every(mark=>decoded.photos.some(photo=>photo.imageSha256===mark.encodedSha256)),'Packed hair is missing its verified watermark');
 return{bytes,manifest,report:{...report,angleReview,textureMasters:imageProof.masterManifest,watermarks}};
}
export async function main(args){
 const{values:v}=parseArgs({args,strict:true,options:{base:{type:'string'},target:{type:'string'},out:{type:'string'},id:{type:'string'},name:{type:'string'},provenance:{type:'string'},angles:{type:'string'},'pose-model':{type:'string'},'pose-python':{type:'string'},'texture-masters':{type:'string'},'python-images':{type:'string'},python:{type:'string'},help:{type:'boolean'}}});
 if(v.help){console.log('queen:hair:author --base BASE.queen --target REVIEWED-COPY.queen --out CUT.draft.hair --id ID --name NAME --provenance HASHES.json --angles ANGLES.json --pose-model FACE_LANDMARKER.task --texture-masters texture-masters/manifest.json --python-images PYTHON [--pose-python PYTHON] [--python PYTHON]');return;}
 need(v.base&&v.target&&v.out&&v.id&&v.name&&v.provenance&&v.angles&&v['pose-model']&&v['texture-masters']&&v['python-images'],'Base, target, output, id, name, provenance, angular inputs, pose model, lossless masters and image runtime required');need(v.out.endsWith('.draft.hair'),'Draft output must end in .draft.hair');
 const out=path.resolve(v.out);need(!await fs.stat(out).catch(()=>null)&&!await fs.stat(out+'.json').catch(()=>null),'Output already exists');
 const result=await authorPortraitHair(new Uint8Array(await fs.readFile(v.base)),new Uint8Array(await fs.readFile(v.target)),{id:v.id,name:v.name,provenance:JSON.parse(await fs.readFile(v.provenance)),python:v.python??'python3',angles:v.angles,poseModel:v['pose-model'],posePython:v['pose-python'],textureMasters:v['texture-masters'],pythonImages:v['python-images']});
 await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,result.bytes,{flag:'wx'});await fs.writeFile(out+'.json',JSON.stringify(result.report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result.report));
}
if(process.argv[1]===import.meta.filename)main(process.argv.slice(2)).catch(e=>{console.error(e.stack);process.exitCode=1;});
