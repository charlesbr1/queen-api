#!/usr/bin/env node
// Add registered native oral tiles without changing any v4 rig, photograph,
// geometry or optional round-mouth observation. Input paths are build-time only.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {decodeStableAppearance,validateFacePhoto} from '../lib/stable-appearance/codec.mjs';
import {encodeStableAppearance} from '../lib/stable-appearance/encoder.mjs';
import {LIMITS,validateManifest,validateGeometry} from '../lib/stable-appearance/schema.mjs';
import {parseQueenContainerV2} from '../lib/nodal2d/container-v2.mjs';
import {validateAuthoringMouthBank} from '../lib/nodal2d/authoring-features.mjs';
import {MOUTH_BANK_LAYOUT,MOUTH_BANK_LAYOUT_V2,MOUTH_BANK_LIMITS} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-schema.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const need=(value,message)=>{if(!value)throw new RangeError(message);};
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function exact(value,keys){need(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing mouth bank observation property');}
async function bounded(file,limit){const stat=await fs.stat(file);need(stat.isFile()&&stat.size<=limit,'Mouth bank input resource limit');const bytes=await fs.readFile(file);need(bytes.length<=limit,'Mouth bank input resource limit');return bytes;}
function losslessTile(bytes,python){
 // Already encoded tiles are supported too; neither path may carry an extra
 // image, animation, metadata chunk or a lossy WebP payload into the archive.
 if(bytes.subarray(0,4).toString()==='RIFF'){validateFacePhoto(bytes,[256,256]);return bytes;}
 need(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Expected a PNG or lossless WebP mouth bank tile');
 const script="import io,sys\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()))\nassert im.format=='PNG' and im.mode=='RGBA' and im.size==(256,256) and getattr(im,'n_frames',1)==1, 'Expected one RGBA256 mouth tile'\nim.load()\nim.save(sys.stdout.buffer,format='WEBP',lossless=True,exact=True,method=6)\n";
 const child=spawnSync(python,['-c',script],{input:bytes,encoding:null,maxBuffer:MOUTH_BANK_LIMITS.tileBytes,timeout:30000});
 if(child.error)throw child.error;
 need(child.status===0,'Lossless mouth tile encoding failed: '+child.stderr.toString().slice(0,1000));
 const image=new Uint8Array(child.stdout);validateFacePhoto(image,[256,256]);return image;
}

/** Compile the validated logical mouth bank from original native inputs.
 * No intermediate portrait is encoded here. The v4 source is still fully
 * decoded and verified; newly added metadata, rig bindings and media receive
 * the same checks formerly supplied by the intermediate v5 round trip.
 * The final portrait encoder keeps its own manifest and archive budgets.
 */
export async function compileMouthBank({source,observation,python='python3',openingResponse}){
 const bytes=await bounded(source,96*1024*1024),decoded=await decodeStableAppearance(bytes);
 need(decoded.manifest.version===4,'A preserved measured-motion v4 archive is required');
 const evidence=await bounded(observation,1024*1024),input=JSON.parse(evidence);
 const fileRecords=[{path:path.resolve(source),sha256:sha(bytes),bytes:bytes.length},{path:path.resolve(observation),sha256:sha(evidence),bytes:evidence.length}];
 const layout=input?.schema==='queen.native-mouth-grid.atlas.v1'?MOUTH_BANK_LAYOUT:input?.schema==='queen.native-mouth-grid.atlas.v2'?MOUTH_BANK_LAYOUT_V2:null;
 need(layout,'Unsupported mouth bank observation');
 const hasObservedLipThickness=layout.version===2&&Object.hasOwn(input,'observedLipThickness');
 const hasLowerLipBend=layout.version===2&&Object.hasOwn(input,'lowerLipBend');
 const hasLowerLipThickness=layout.version===2&&Object.hasOwn(input,'lowerLipThickness');
 const hasUpperLipDrape=layout.version===2&&Object.hasOwn(input,'upperLipDrape');
 const hasUpperLipLift=layout.version===2&&Object.hasOwn(input,'upperLipLift');
 const hasUpperRegistration=layout.version===2&&Object.hasOwn(input,'upperDentalRegistration');
 const hasPhotographic=layout.version===2&&Object.hasOwn(input,'photographicOralMaterial');
 const hasClosedContact=Object.hasOwn(input,'observedClosedContact');
 const hasMobileLabial=Object.hasOwn(input,'observedMobileLabial');
 const hasObservedOral=Object.hasOwn(input,'observedOralCalibration'),hasPosteriorDonor=Object.hasOwn(input,'posteriorDonor');const hasMandible=layout.version===2&&Object.hasOwn(input,'mandibularPlane');
 exact(input,['schema','version','layout','tileSize','xRange','oralDepth',...(layout.version===2?['oralOrigin']:[]),...(hasLowerLipBend?['lowerLipBend']:[]),...(hasLowerLipThickness?['lowerLipThickness']:[]),...(hasObservedLipThickness?['observedLipThickness']:[]),...(hasUpperLipDrape?['upperLipDrape']:[]),...(hasUpperLipLift?['upperLipLift']:[]),...(hasUpperRegistration?['upperDentalRegistration']:[]),...(hasMandible?['mandibularPlane']:[]),...(hasObservedOral?['observedOralCalibration']:[]),...(hasClosedContact?['observedClosedContact']:[]),...(hasMobileLabial?['observedMobileLabial']:[]),...(hasPosteriorDonor?['posteriorDonor']:[]),...(hasPhotographic?['photographicOralMaterial']:[]),'anchors']);
 const bank={...layout,version:input.version,layout:input.layout,tileSize:input.tileSize,xRange:input.xRange,oralDepth:input.oralDepth,...(layout.version===2?{oralOrigin:input.oralOrigin}:{}),...(hasLowerLipBend?{lowerLipBend:input.lowerLipBend}:{}),...(hasLowerLipThickness?{lowerLipThickness:input.lowerLipThickness}:{}),...(hasUpperLipDrape?{upperLipDrape:input.upperLipDrape}:{}),referenceRgbSha256:decoded.manifest.sources[0].rgbSha256,evidenceSha256:sha(evidence),anchors:[]};
 if(hasObservedLipThickness)bank.observedLipThickness=input.observedLipThickness;
 if(hasClosedContact)bank.observedClosedContact=input.observedClosedContact;
 if(hasMobileLabial)bank.observedMobileLabial=input.observedMobileLabial;
 if(hasPhotographic)bank.preparedMaterials=input.photographicOralMaterial;
 if(hasUpperRegistration)bank.upperDentalRegistration=input.upperDentalRegistration;
 if(hasUpperLipLift)bank.upperLipLift=input.upperLipLift;
 if(hasMandible)bank.mandibularPlane=input.mandibularPlane;if(hasObservedOral)bank.observedOralCalibration=input.observedOralCalibration;if(hasPosteriorDonor)bank.posteriorDonor=input.posteriorDonor;
 need(Array.isArray(input.anchors)&&input.anchors.length>=1&&input.anchors.length<=5,'Mouth bank anchor resource limit');
 for(const anchor of input.anchors){
  const hasPartition=layout.version===2&&anchor!=null&&Object.hasOwn(anchor,'oralPartition');
  exact(anchor,['index','referenceRgbSha256','evidenceSha256','reference','oralFallbackRgb',...(hasPartition?['oralPartition']:[]),'nodes']);
  need(Array.isArray(anchor.nodes)&&anchor.nodes.length===9,'Nine mouth bank nodes required');
  const nodes=anchor.nodes.map(node=>{
   const hasLowerSource=layout.version===2&&Object.hasOwn(node??{},'lowerOralSourceRgbSha256');
   const hasCavitySource=layout.version===2&&Object.hasOwn(node??{},'cavitySourceRgbSha256');
   const hasMandibularSource=layout.version===2&&Object.hasOwn(node??{},'mandibularSourceRgbSha256');
   exact(node,['id','width','opening','sourceRgbSha256','tile','oralDepth',...(hasLowerSource?['lowerOralSourceRgbSha256']:[]),...(hasCavitySource?['cavitySourceRgbSha256']:[]),...(hasMandibularSource?['mandibularSourceRgbSha256']:[])]);exact(node.tile,['path','sha256']);
   need(node.oralDepth===.65&&hash(node.tile.sha256),'Invalid mouth bank tile observation');
   need(typeof node.tile.path==='string'&&node.tile.path.length>0&&node.tile.path.length<=4096&&!node.tile.path.includes('\0')&&!/^[a-z]+:\/\//i.test(node.tile.path),'Expected a local mouth bank tile path');
   return {id:node.id,width:node.width,opening:node.opening,imageSha256:'0'.repeat(64),sourceRgbSha256:node.sourceRgbSha256,...(hasLowerSource?{lowerOralSourceRgbSha256:node.lowerOralSourceRgbSha256}:{}),...(hasCavitySource?{cavitySourceRgbSha256:node.cavitySourceRgbSha256}:{}),...(hasMandibularSource?{mandibularSourceRgbSha256:node.mandibularSourceRgbSha256}:{})};
  });
  bank.anchors.push({index:anchor.index,referenceRgbSha256:anchor.referenceRgbSha256,evidenceSha256:anchor.evidenceSha256,reference:anchor.reference,oralFallbackRgb:anchor.oralFallbackRgb,...(hasPartition?{oralPartition:anchor.oralPartition}:{}),nodes});
 }
 const manifest={...decoded.manifest,version:5,mouthBank:bank};
 if(openingResponse!==undefined)manifest.calibration={...manifest.calibration,speechOpeningResponse:structuredClone(openingResponse)};
 validateManifest(manifest);
 const tiles=[];
 for(const [anchorIndex,anchor] of input.anchors.entries())for(const [nodeIndex,node] of anchor.nodes.entries()){
  const tilePath=path.resolve(path.dirname(observation),node.tile.path),tile=await bounded(tilePath,MOUTH_BANK_LIMITS.tileBytes);
  need(sha(tile)===node.tile.sha256,'Measured mouth bank tile changed');
  fileRecords.push({path:tilePath,sha256:sha(tile),bytes:tile.length});
  const image=Uint8Array.from(losslessTile(tile,python));bank.anchors[anchorIndex].nodes[nodeIndex].imageSha256=sha(image);
  tiles.push({textureId:tiles.length,index:anchor.index,nodeIndex,image});
 }
 const info=validateManifest(manifest);validateAuthoringMouthBank(bank,decoded.rig);
 const certificate=validateGeometry(manifest,decoded.geometry);
 need(tiles.length===info.mouthBankTiles,'Mouth bank media/version mismatch');
 let textureId=0;for(const anchor of bank.anchors)for(const [nodeIndex,node]of anchor.nodes.entries()){
  const tile=tiles[textureId];need(tile&&Object.keys(tile).sort().join(',')==='image,index,nodeIndex,textureId'&&tile.textureId===textureId&&tile.index===anchor.index&&tile.nodeIndex===nodeIndex&&tile.image instanceof Uint8Array,'Mouth bank media order mismatch');
  need(tile.image.length<=MOUTH_BANK_LIMITS.tileBytes&&sha(tile.image)===node.imageSha256,'Mouth bank image lineage mismatch');validateFacePhoto(tile.image,[256,256]);textureId++;
 }
 // Source geometry/masks/rig/optional media are unchanged decoded objects.
 // Count logical bytes, never compressed bytes, against the existing budget.
 const container=parseQueenContainerV2(bytes),manifestBytes=Buffer.byteLength(JSON.stringify(manifest)),logicalBytes=container.totalLogicalByteLength-container.chunks[0].logicalByteLength+manifestBytes+tiles.reduce((n,t)=>n+t.image.byteLength,0);
 need(container.chunks.length+tiles.length===info.chunkCount,'Unclaimed or missing appearance chunks');
 need(logicalBytes<=LIMITS.archive,'Appearance logical archive limit');
 const {archiveBytes:sourceArchiveBytes,...sourceStats}=decoded.stats;
 const logical={...decoded,manifest,mouthBank:{tiles},certificate,stats:{...sourceStats,gpuTextureBytes:sourceStats.gpuTextureBytes+tiles.length*256*256*4}};
 return {decoded:logical,receipt:{schema:'queen.native-mouth-bank-compilation.v1',diagnostic:true,productionAccepted:false,encodedIntermediate:false,sourceArchiveSha256:sha(bytes),sourceArchiveBytes,observationSha256:sha(evidence),referenceRgbSha256:bank.referenceRgbSha256,anchors:bank.anchors.map(a=>a.index),tiles:tiles.length,sourceRigGeometryAndMediaUnchanged:true,logicalManifestBytes:manifestBytes,logicalBytes,logicalChunks:info.chunkCount,fileRecords}};
}

/** Optional standalone package: retain the stable archive's exact limits and
 * full encode/decode validation for callers that actually request its bytes. */
export async function packMouthBank(options){
 const compiled=await compileMouthBank(options),packed=await encodeStableAppearance(compiled.decoded),r=compiled.receipt;
 return {...packed,receipt:{schema:'queen.native-mouth-bank-package.v1',diagnostic:true,productionAccepted:false,sourceArchiveSha256:r.sourceArchiveSha256,archiveSha256:sha(packed.bytes),observationSha256:r.observationSha256,referenceRgbSha256:r.referenceRgbSha256,anchors:r.anchors,tiles:r.tiles,sourceRigGeometryAndMediaUnchanged:true,archiveBytes:packed.bytes.length,addedArchiveBytes:packed.bytes.length-r.sourceArchiveBytes}};
}

async function main(){
 const {values:a}=parseArgs({options:{source:{type:'string'},observation:{type:'string'},output:{type:'string'},python:{type:'string',default:'python3'}},strict:true});
 need(a.source&&a.observation&&a.output,'Required: --source BASE.queen --observation metadata.json --output NEW.queen [--python python3]');
 const result=await packMouthBank(a);
 await fs.writeFile(a.output,result.bytes,{flag:'wx'});
 await fs.writeFile(a.output+'.receipt.json',JSON.stringify(result.receipt,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({output:a.output,...result.receipt}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
