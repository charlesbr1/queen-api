#!/usr/bin/env node
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {inputFile,jsonFile,checked,dimensions,absent,publish} from './compiler-io.mjs';
import {encodeQueenNodal2D} from './encoder.mjs';
import {decodeQueenNodal2D} from './decoder.mjs';
import {requireThat,validateManifest,proceduralQ14,LIMITS} from './schema.mjs';
import {validateMediaEnvelope} from './media.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/** Compile a source-only observed head. This does not certify visual quality. */
export async function compileObservedQueenHead({observations,fields,fitReceipt,media,output,coverageInterpolation}) {
 requireThat(typeof output==='string'&&path.extname(output)==='.queen','Fresh .queen output required');
 output=path.resolve(output);const receiptFile=output+'.receipt.json';await absent(output);await absent(receiptFile);
 const obs=await jsonFile(observations),data=obs.value;
 requireThat(data.schema==='queen.head.observed-bank.v1'&&data.controlUnits==='observation-relative'&&data.targetPackUsed===false&&same(data.grid,[80,80])&&same(data.size,[768,768]),'Bounded source-only observed head required');
 const rows=data.nodes;requireThat(Array.isArray(rows)&&rows.length>=3&&rows.length<=32,'Invalid observed bank count');
 const n=rows.length,vertices=80*80;
 const manifest={schema:'queens.buddy.nodal2D',version:2,type:'head-nodal2D',diagnostic:true,grid:data.grid,size:data.size,nodes:rows.map(r=>[r.yaw,r.pitch]),neutralNode:0,
  controls:{order:['yaw','pitch'],domain:data.controlDomain??[[-1,1],[-1,1]],initial:[0,0],units:'observation-relative'},geometry:{chunk:1,encoding:'q14-neutral-residual-delta-soa-v1',neutralOmitted:true},motionInterpolation:'observed-simplex',
  fan:{mode:'observed-triangles',patches:data.controlTopology,textureIds:rows.map(r=>r.textureId)},
  observations:rows.map(r=>({label:r.label,sourceSha256:r.rgb.sha256,poseProxy:r.measuredSourceRelativeProxy??null})),
  media:{encoding:'webp-rgba-q85-alpha-lossless-v1',rowOrder:'top-left',banks:rows.map((r,i)=>({textureId:r.textureId,imageChunk:i+2}))}};
 if(coverageInterpolation!==undefined)manifest.coverageInterpolation=coverageInterpolation;
 validateManifest(manifest);
 const evidence=[];
 for(let i=0;i<n;i++){
  const r=rows[i];requireThat(r.pointId===i&&r.textureId===i,'Observed IDs must be consecutive');
  for(const role of ['rgb','alpha','landmarks']){
   const f=await checked(r[role],obs.dir);requireThat(path.extname(f.file)===(role==='landmarks'?'.json':'.png'),'Lossless observations and native JSON landmarks required');
   if(role!=='landmarks')dimensions(f.bytes,f.file,data.size);
   else requireThat(same(JSON.parse(f.bytes).imageSize,data.size),'Landmark dimensions mismatch');
   evidence.push({pointId:i,role,sha256:f.sha256,bytes:f.bytes.length});
  }
 }
 const fit=await jsonFile(fitReceipt),v=fit.value;
 requireThat(v.representation==='observed-simplex nodal2D head'&&v.postQuantizationGeometryValid===true&&v.targetPackUsed===false&&v.imagePixelsModified===false&&v.sourceSha256===obs.sha256,'Completed fit bound to these exact observations required');
 const raw=await inputFile(fields,n*vertices*2*4);
 requireThat(raw.bytes.length===n*vertices*2*4&&raw.sha256===v.nodeFieldsSha256,'Fitted field hash/length mismatch');
 const nodeFields=new Float32Array(raw.bytes.length/4),view=new DataView(raw.bytes.buffer,raw.bytes.byteOffset,raw.bytes.length);
 for(let i=0;i<nodeFields.length;i++)nodeFields[i]=view.getFloat32(i*4,true);
 const procedural=proceduralQ14(data.grid);manifest.geometry.neutralOmitted=procedural.every((q,i)=>nodeFields[i]*16384===q);
 requireThat(v.sourceHashes?.length===n&&v.sources?.length===n,'Fit source count mismatch');
 for(let i=0;i<n;i++){
  const s=v.sources[i];requireThat(s.pointId===i&&same(s.pose,manifest.nodes[i])&&Number.isFinite(s.faceLandmarkP95)&&s.faceLandmarkP95>=0&&s.faceLandmarkP95<2&&Number.isFinite(s.minimumSourceArea)&&s.minimumSourceArea>0,'Observed fit source gate failed');
  requireThat(['rgb','alpha','landmarks'].every(k=>v.sourceHashes[i][k]?.sha256===rows[i][k].sha256&&v.sourceHashes[i][k]?.bytes===rows[i][k].bytes),'Fit source lineage mismatch');
 }
 const certificate=v.continuousSimplexCertificate;
 requireThat(Array.isArray(certificate)&&certificate.length===n-1&&certificate.every((r,i)=>same(r.controlTriangle,data.controlTopology[i])&&r.triangleDomains===12482&&Number.isFinite(r.minimumArea)&&r.minimumArea>0&&r.flips===0),'Continuous Q14 simplex geometry certificate required');
 const encodedMedia=await jsonFile(media),m=encodedMedia.value;
 requireThat(m.status==='complete'&&m.observationsSha256===obs.sha256&&m.targetPackUsed===false&&m.anatomyEdited===false&&m.alphaEdited===false&&m.recipe?.quality===85&&m.recipe.alphaQuality===100&&m.recipe.alphaFilter==='best'&&same(m.recipe.size,data.size)&&m.rows?.length===n,'Bound Q85/lossless alpha media receipt required');
 const banks=[];
 for(let i=0;i<n;i++){
  const r=m.rows[i],o=rows[i];const image=await checked({file:r.file,sha256:r.webpSha256,bytes:r.imageBytes},encodedMedia.dir,LIMITS.mediaChunkBytes);
  requireThat(r.textureId===i&&r.originalRgbSha256===o.rgb.sha256&&r.sourceAlphaSha256===o.alpha.sha256&&r.decodedAlphaSha256===o.alpha.decodedAlphaSha256&&r.alphaMaxDelta===0&&r.sourceOpaqueRgbMaxDelta===0,'Media source/alpha lineage mismatch');
  validateMediaEnvelope(image.bytes,data.size);banks.push({textureId:i,image:image.bytes});
 }
 const encoded=encodeQueenNodal2D({manifest,nodeFields,media:banks}),decoded=await decodeQueenNodal2D(encoded.bytes);
 requireThat(decoded.nodeFields.every((x,i)=>x===nodeFields[i])&&decoded.media.every((b,i)=>sha(b.image)===sha(banks[i].image)),'Exact codec roundtrip failed');
 const receipt={schema:'queen.observed.compile.v1',status:'complete',diagnostic:true,publicIntegration:false,fullExpressionsValidated:false,headOnly:true,visualAccepted:false,expressionsCovered:false,reservedPortraitsValidated:false,containerMajor:2,manifestVersion:2,controlUnits:'observation-relative',output:{file:output,bytes:encoded.bytes.length,sha256:sha(encoded.bytes)},receiptFile,sizes:encoded.sizes,
  inputs:{observations:{sha256:obs.sha256},fields:{sha256:raw.sha256},fitReceipt:{sha256:fit.sha256},media:{sha256:encodedMedia.sha256},sources:evidence},checks:{nodes:n,fieldsRoundtripExact:true,mediaRoundtripExact:true,continuousTriangleDomains:certificate.reduce((a,r)=>a+r.triangleDomains,0),continuousMinimumArea:Math.min(...certificate.map(r=>r.minimumArea))}};
 await publish(output,encoded.bytes,receiptFile,receipt);return receipt;
}

async function cli(){
 const args=process.argv.slice(2),names=['observations','fields','fit-receipt','media','output','coverage-interpolation'],flags={};
 requireThat((args.length===10||args.length===12),'Five named input/output flags required');
 for(let i=0;i<args.length;i+=2){const k=args[i].slice(2);requireThat(args[i].startsWith('--')&&names.includes(k)&&!Object.hasOwn(flags,k),'Unknown or duplicate flag');flags[k]=args[i+1];}
 const r=await compileObservedQueenHead({observations:flags.observations,fields:flags.fields,fitReceipt:flags['fit-receipt'],media:flags.media,output:flags.output,coverageInterpolation:flags['coverage-interpolation']});console.log(JSON.stringify({output:r.output,checks:r.checks,headOnly:true,visualAccepted:false}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)cli().catch(e=>{console.error(e.name+': '+e.message);process.exitCode=1;});
