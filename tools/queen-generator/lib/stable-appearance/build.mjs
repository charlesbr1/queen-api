import fs from 'node:fs/promises';
import path from 'node:path';
import {fileRecord,readJson,freshJson,within} from '../photo-pipeline/lib/files.mjs';
import {imageRecord} from '../photo-pipeline/lib/images.mjs';
import {decodeQueenExpressionTracks} from '../nodal2d/expression-codec.mjs';
import {encodeStableAppearance} from './encoder.mjs';
import {need} from './schema.mjs';
import {withMeasuredMotion} from './measured-motion.mjs';

/** Generic post-processing stage. Upstream native generation remains distinct
 * from optional, explicitly derived face repairs. No portrait-specific paths. */
export async function buildStableAppearance({sourceArchive,observations,measurements,repairs=[],resources,outputDir,run,measuredMotion=false}){
 const archive=await fileRecord(sourceArchive,{packOutput:true}),bankRecord=await fileRecord(observations),measurementRecord=await fileRecord(measurements);
 const rig=await decodeQueenExpressionTracks(await fs.readFile(archive.path)),bank=(await readJson(bankRecord.path)).value;
 need(rig.manifest.head.nodes.length===5&&JSON.stringify(rig.manifest.head.grid)==='[80,80]'&&JSON.stringify(rig.manifest.size)==='[768,768]','Stable appearance requires five native 768px observations');
 const native=bank.head?.nodes??bank.nodes;need(Array.isArray(native)&&native.length===5&&Array.isArray(repairs)&&repairs.length<=11,'Invalid stable appearance input count');
 const fixed=[[0,0],[-1,0],[0,-1],[1,0],[0,1]],rows=[];
 for(let i=0;i<5;i++){
  const r=native[i];need(r.textureId===i&&r.yaw===fixed[i][0]&&r.pitch===fixed[i][1]&&r.rgb.sha256===rig.manifest.head.observations[i].sourceSha256,'Native photograph/geometry lineage mismatch');
  rows.push({control:fixed[i],kind:'native-photo',rgb:await imageRecord(r.rgb.path,{size:768,expected:r.rgb}),vision:await fileRecord(r.landmarks.path,{expected:r.landmarks}),evidenceSha256:bankRecord.sha256});
 }
 for(const r of repairs){
  need(Array.isArray(r.control)&&r.control.length===2&&r.control.every(Number.isFinite)&&Math.abs(r.control[0])+Math.abs(r.control[1])<=1,'Repair outside native control domain');
  const evidence=await readJson(r.receipt),v=evidence.value;
  need(['queen.research.guided-texture-generation.v1','queen.face.guided-texture-generation.v1'].includes(v.schema)&&v.status==='complete'&&v.posedGuideUsed===true&&v.rawPhotoOnly===false&&v.rgb.sha256===r.rgb.sha256&&JSON.stringify(v.poseGuide.requestedControl)===JSON.stringify(r.control),'Explicit derived face repair provenance required');
  need(v.poseGuideIsDerived===true&&v.targetPackUsed===false&&v.rootPhoto?.sha256===native[0].source?.sha256,'Repair belongs to another original photograph');
  await imageRecord(v.rootPhoto.path,{size:1024,expected:v.rootPhoto});
  const guide=(await readJson(v.poseGuideReceipt.path,{expected:v.poseGuideReceipt})).value;
  need(['queen.research-dense-grid.v1','queen.stable-guides.v1'].includes(guide.schema),'Unsupported derived guide evidence');
  const parents=guide.nativePhotographs??guide.nativePhotos;
  need(Array.isArray(parents)&&parents.length===5&&parents.every((p,i)=>p.sha256===native[i].rgb.sha256),'Repair guide belongs to another native observation bank');
  const matching=(guide.frames??guide.nodes).filter(g=>JSON.stringify(g.control??[g.yaw,g.pitch])===JSON.stringify(r.control)&&(g.rgb?.sha256??g.sha256)===v.poseGuide.sha256);
  need(matching.length===1,'Repair guide control/photo binding differs');await imageRecord(v.poseGuide.path,{size:768,expected:v.poseGuide});
  rows.push({control:r.control,kind:'derived-flux-face-repair',rgb:await imageRecord(r.rgb.path,{size:768,expected:r.rgb}),evidenceSha256:evidence.record.sha256});
 }
 await fs.mkdir(outputDir,{mode:0o700});
 const fields=rig.nodeFields.slice(0,5*6400*2),fb=new Uint8Array(fields.length*4),view=new DataView(fb.buffer);fields.forEach((v,i)=>view.setFloat32(i*4,v,true));
 await fs.writeFile(path.join(outputDir,'native-fields.bin'),fb,{flag:'wx'});await fs.writeFile(path.join(outputDir,'reference.webp'),rig.media[0].image,{flag:'wx'});
 const input={schema:'queen.stable-appearance.preparation.v1',productionAccepted:false,observations:rows,measurements:measurementRecord,nativeFields:await fileRecord(path.join(outputDir,'native-fields.bin')),referenceMedia:await fileRecord(path.join(outputDir,'reference.webp')),cwebp:resources.cwebp};
 for(const key of ['faceTopology','parserCode','parserWeights'])input[key]=await fileRecord(resources[key]);
 const helper=await fileRecord(resources.prepare),inputFile=path.join(outputDir,'input.json'),prepared=path.join(outputDir,'prepared');await freshJson(inputFile,input);
 await run({executable:'pythonScientific',args:[helper.path,'--input',inputFile,'--output',prepared]});
 // Revalidate all inputs after the child process, and every claimed output.
 for(const r of [archive,bankRecord,measurementRecord,helper,...rows.flatMap(r=>[r.rgb,...(r.vision?[r.vision]:[])]),input.faceTopology,input.parserCode,input.parserWeights])await fileRecord(r.path,{expected:r,packOutput:r.path===archive.path});
 const receipt=(await readJson(path.join(prepared,'receipt.json'))).value;need(receipt.schema==='queen.stable-appearance.prepared.v1'&&receipt.status==='complete'&&receipt.productionAccepted===false&&receipt.input.sha256===(await fileRecord(inputFile)).sha256,'Stable preparation receipt mismatch');
 async function checked(r){need(r&&within(prepared,r.path),'Stable output escaped stage');await fileRecord(r.path,{expected:r});return fs.readFile(r.path);}
 let manifest=JSON.parse(await checked(receipt.manifest));const geometry={};
 for(const key of ['reference','source','target','indices']){const b=await checked(receipt.geometry[key]),v=new DataView(b.buffer,b.byteOffset,b.byteLength),a=key==='indices'?new Uint32Array(b.length/4):new Float32Array(b.length/4);for(let i=0;i<a.length;i++)a[i]=key==='indices'?v.getUint32(i*4,true):v.getFloat32(i*4,true);geometry[key]=a;}
 const masks=new Uint8Array(await checked(receipt.masks)),media=[];for(const [i,r] of receipt.media.entries())media.push({textureId:i,image:new Uint8Array(await checked(r))});
 let motionDiagnostics=null;
 if(measuredMotion){const enriched=withMeasuredMotion(manifest,geometry,(await readJson(measurementRecord.path,{expected:measurementRecord})).value,measurementRecord.sha256);manifest=enriched.manifest;motionDiagnostics=enriched.diagnostics;}
 const encoded=await encodeStableAppearance({manifest,sourceArchive:new Uint8Array(await fs.readFile(archive.path)),geometry,masks,media}),file=path.join(outputDir,'head.queen');await fs.writeFile(file,encoded.bytes,{flag:'wx'});
 const result={schema:'queen.stable-appearance.compile.v1',status:'complete',productionAccepted:false,visualAccepted:false,sourceArchive:archive,observations:bankRecord,measurements:measurementRecord,derivedFaceRepairs:repairs.length,motionDiagnostics,output:await fileRecord(file,{packOutput:true}),stats:encoded.stats,certificate:encoded.certificate};await freshJson(path.join(outputDir,'head.queen.receipt.json'),result);return result;
}
