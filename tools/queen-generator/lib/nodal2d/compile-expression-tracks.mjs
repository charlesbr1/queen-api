#!/usr/bin/env node
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {readFile,stat,realpath} from 'node:fs/promises';
 import {jsonFile,checked,dimensions,absent,publish} from './compiler-io.mjs';
import {decodeQueenNodal2D} from './decoder.mjs';
import {decodeQueenExpressionTracks} from './expression-codec.mjs';
import {encodeQueenExpressionTracks} from './expression-encoder.mjs';
import {EXPRESSION_SCHEMA,PORTRAIT_RIG_SCHEMA,validateExpressionManifest} from './expression-tracks.mjs';
import {requireThat,LIMITS} from './schema.mjs';
import {validateAssistedExpression} from '../assisted-imagegen.mjs';
import {validateNativeExpression} from '../native-expression-generation.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/** Compile already prepared real observations. Never runs ML or invents coverage. */
export async function compileQueenExpressionTracks({observations,fitReceipt,media,output}){
 requireThat(typeof output==='string'&&path.extname(output)==='.queen','Fresh .queen output required');
 output=path.resolve(output);const receiptFile=output+'.receipt.json';await absent(output);await absent(receiptFile);
 const obs=await jsonFile(observations),b=obs.value;
 requireThat(['queen.face.expression-tracks-bank.v1','queen.face.expression-tracks-bank.v2'].includes(b.schema)&&b.targetPackUsed===false&&b.controlUnits==='observation-relative','Native expression track bank required');
 // This explicit input is the development head being extended, never a target
 // reference for fitting. Keep compile-head's general avatar-input ban intact.
 const headPath=await realpath(path.resolve(obs.dir,b.headArchive.path));
 requireThat(path.extname(headPath)==='.queen'&&(await stat(headPath)).size<=LIMITS.archiveBytes,'Bounded development head .queen required');
 const headBytes=await readFile(headPath),headFile={bytes:headBytes,sha256:sha(headBytes)};
 requireThat(headFile.sha256===b.headArchive.sha256&&headBytes.length===b.headArchive.bytes,'Development head archive hash/length mismatch');
 const head=await decodeQueenNodal2D(headBytes),h=head.manifest.nodes.length;
 requireThat(head.manifest.version===2&&b.head?.schema==='queen.head.observed-bank.v1'&&same(b.head.controlTopology,head.manifest.fan.patches)&&b.head.nodes?.length===h&&same(b.nodes.slice(0,h),b.head.nodes)&&same(b.grid,head.manifest.grid)&&same(b.size,head.manifest.size),'Exact accepted head bank required');
 const n=b.nodes.length,tracks=b.tracks;
 const fit=await jsonFile(fitReceipt),v=fit.value,local=v.schema==='queen.face.local-feature-fit.v1';
 requireThat((local||v.schema==='queen.face.expression-mesh-fit.v1')&&v.status==='complete'&&v.observations.sha256===obs.sha256&&v.headArchive.sha256===headFile.sha256&&v.targetPackUsed===false&&v.sourceRgbEdited===false&&v.sources?.length===tracks.length,'Completed bound expression mesh fit required');
 const portrait=v.authoringProfile==='portrait-v1-features';
 requireThat((b.authoringProfile??null)===(v.authoringProfile??null)&&(!portrait||local)&&(v.authoringProfile===undefined||portrait),'Unknown or unbound expression authoring profile');
 const manifest={schema:portrait?PORTRAIT_RIG_SCHEMA:EXPRESSION_SCHEMA,version:local?3:b.schema.endsWith('.v2')?2:1,type:'face-expression-tracks-nodal2D',diagnostic:true,grid:b.grid,size:b.size,nodes:b.nodes.map((r,i)=>i<h?[r.yaw,r.pitch,0,0]:[...head.manifest.nodes[tracks[i-h].anchor],Number(tracks[i-h].channel==='jawOpen')*(tracks[i-h].amount??1),Number(tracks[i-h].channel==='blink')*(tracks[i-h].amount??1)]),neutralNode:0,head:head.manifest,headArchiveSha256:headFile.sha256,controls:{order:['yaw','pitch','jawOpen','blink'],domain:[...head.manifest.controls.domain,[0,1],[0,1]],initial:[0,0,0,0],units:'observation-relative'},geometry:head.manifest.geometry,fan:{textureIds:b.nodes.map(r=>r.textureId)},tracks,...(local?{features:v.sources.map(r=>r.features)}:{meshes:v.sources.map((r,i)=>({trackId:r.trackId,chunk:n+2+i,vertices:r.vertices,triangles:r.triangles,encoding:'paired-xyuv-q14-triangles-v1',appearance:r.appearance}))}),media:{...head.manifest.media,banks:b.nodes.map((r,i)=>({textureId:r.textureId,imageChunk:i+2}))},observations:b.nodes.map((r,i)=>({label:r.label,sourceSha256:r.rgb.sha256,visiblePupils:i<h||tracks[i-h].channel!=='blink'||(tracks[i-h].amount??1)<1})),coverageInterpolation:head.manifest.coverageInterpolation??null};
 validateExpressionManifest(manifest);
 const evidence=[];
 for(let i=0;i<n;i++){
  const r=b.nodes[i];requireThat(r.pointId===i&&r.textureId===i,'Consecutive source IDs required');
  for(const role of ['rgb','alpha','landmarks']){const f=await checked(r[role],obs.dir);requireThat(path.extname(f.file)===(role==='landmarks'?'.json':'.png'),'Native PNG / Vision JSON required');if(role==='landmarks')requireThat(same(JSON.parse(f.bytes).imageSize,b.size),'Vision dimensions mismatch');else dimensions(f.bytes,f.file,b.size);evidence.push({pointId:i,role,sha256:f.sha256,bytes:f.bytes.length});}
  if(i>=h){
   const native=await checked(r.generationReceipt,obs.dir),v=JSON.parse(native.bytes),legacy=v.schema===undefined;
   if(v.schema==='queen.native-expression-generation.v1'){
    const t=tracks[i-h];await validateNativeExpression(v,{...r,...t},b.head.nodes[t.anchor],b.head.nodes[0].source.sha256);
    requireThat(same(r.hiddenLandmarks,t.channel==='blink'&&(t.amount??1)===1?['leftPupil','rightPupil']:[]),'Closed-eye visibility not declared');
    evidence.push({pointId:i,role:'nativeExpressionGenerationReceipt',sha256:native.sha256});continue;
   }
   if(v.schema==='queen.assisted-expression-generation.v1'){
    const t=tracks[i-h];await validateAssistedExpression(v,r,t,b.head.nodes);
    requireThat(same(r.hiddenLandmarks,t.channel==='blink'&&(t.amount??1)===1?['leftPupil','rightPupil']:[]),'Closed-eye visibility not declared');
    evidence.push({pointId:i,role:'assistedGenerationReceipt',sha256:native.sha256});
    continue;
   }
   requireThat(v.status==='complete'&&v.targetPackUsed===false&&v.posedGuideUsed===false,'Complete native generation receipt required');
   const match=(legacy?v.rows:v.frames)?.filter(x=>x.id===r.generationId);
   requireThat(match?.length===1&&match[0].sha256===r.rgb.sha256,'Native expression receipt image mismatch');
   const t=tracks[i-h],root=b.head.nodes[0].source.sha256;
   if(legacy)requireThat(v.rawPhotoOnly===true&&t.anchor===0&&t.channel==='jawOpen'&&match[0].mouthOpen===true&&match[0].inputs?.length===1&&match[0].inputs[0].sha256===root,'Legacy expression lineage mismatch');
   else requireThat(v.schema==='queen.face.expression-generation.v1'&&v.rootPhoto.sha256===root&&same(match[0].expression,{[t.channel]:t.amount??1})&&match[0].input.role===(t.anchor===0?'original-photo':b.nodes[t.anchor].nativeAcquisition?'native-acquired-observation':b.nodes[t.anchor].nativeCorrection?'native-neutral-observation':'native-head-observation')&&match[0].input.sha256===(t.anchor===0?root:b.nodes[t.anchor].rgb.sha256),'Expression anchor/channel lineage mismatch');
   if(t.anchor!==0&&b.nodes[t.anchor].nativeAcquisition){
    const anchor=b.nodes[t.anchor],acquired=anchor.nativeAcquisition,input=match[0].input;
    requireThat(!anchor.nativeCorrection&&acquired.schema==='queen.head.acquired-observation.v1'&&input.receipt===acquired.receipt.path&&input.receiptSha256===acquired.receipt.sha256,'Acquired expression anchor receipt differs');
    const imported=await checked(acquired.receipt,obs.dir);evidence.push({pointId:t.anchor,role:'nativeAcquisitionReceipt',sha256:imported.sha256});
   }
   requireThat(same(r.hiddenLandmarks,t.channel==='blink'&&(t.amount??1)===1?['leftPupil','rightPupil']:[]),'Closed-eye visibility not declared');
   evidence.push({pointId:i,role:'nativeGenerationReceipt',sha256:native.sha256});
  }
 }
 const nodeFields=head.nodeFields,meshes=[];
 for(let i=0;i<tracks.length;i++){
  const t=tracks[i],r=v.sources[i];requireThat(r.trackId===t.id&&same(r.nodes,[t.from??t.anchor,t.node])&&(local||(r.certificate?.flips===0&&r.certificate.minimumArea>0))&&r.visibleLandmarkErrorP95<1&&r.closedEyePupilsUsed===false&&same(r.omittedVisionIndices,t.channel==='blink'?[29,30,77,78,79,80,81,82,83,84,85,86]:[77,78,79,80,81,82,83,84,85,86]),'Expression fit/visibility gate failed');
  if(!local)meshes.push((await checked(r.mesh,fit.dir,128*1024)).bytes);
 }
 const med=await jsonFile(media),m=med.value;requireThat(m.status==='complete'&&m.observationsSha256===obs.sha256&&m.rows?.length===n&&m.targetPackUsed===false&&m.anatomyEdited===false&&m.alphaEdited===false&&m.recipe?.quality===85&&m.recipe?.alphaQuality===100&&m.recipe?.alphaFilter==='best'&&same(m.recipe?.size,b.size),'Bound Q85/lossless alpha receipt required');
 const banks=[];
 for(let i=0;i<n;i++){const r=m.rows[i],o=b.nodes[i];requireThat(r.textureId===i&&r.originalRgbSha256===o.rgb.sha256&&r.sourceAlphaSha256===o.alpha.sha256&&r.decodedAlphaSha256===o.alpha.decodedAlphaSha256&&r.sourceOpaqueRgbMaxDelta===0&&r.alphaMaxDelta===0,'Media source/alpha mismatch');const f=await checked({file:r.file,sha256:r.webpSha256,bytes:r.imageBytes},med.dir,LIMITS.mediaChunkBytes);if(i<h)requireThat(sha(head.media[i].image)===f.sha256,'Accepted head media changed');banks.push({textureId:i,image:f.bytes});}
 const encoded=encodeQueenExpressionTracks({manifest,nodeFields,media:banks,meshes}),decoded=await decodeQueenExpressionTracks(encoded.bytes);
 requireThat(decoded.nodeFields.every((v,i)=>v===nodeFields[i])&&decoded.media.every((v,i)=>sha(v.image)===sha(banks[i].image)),'Expression codec roundtrip mismatch');
 const receipt={schema:'queen.face.expression-tracks-compile.v1',status:'complete',diagnostic:true,headOnly:false,publicIntegration:false,visualAccepted:false,fullExpressionsValidated:false,reservedPortraitsValidated:false,containerMajor:2,manifestSchema:manifest.schema,output:{file:output,bytes:encoded.bytes.length,sha256:sha(encoded.bytes)},inputs:{observations:{sha256:obs.sha256},fitReceipt:{sha256:fit.sha256},media:{sha256:med.sha256},headArchive:{sha256:headFile.sha256,bytes:headFile.bytes.length},sources:evidence},checks:{nodes:n,tracks:tracks.length,headFieldsByteIdentical:true,headMediaByteIdentical:true,fieldsRoundtripExact:true,mediaRoundtripExact:true,continuousTriangleDomains:encoded.certificate.reduce((s,c)=>s+c.triangleDomains,0)+decoded.meshes.reduce((s,m)=>s+m.certificate.triangleDomains,0),continuousMinimumArea:Math.min(...encoded.certificate.map(c=>c.minimumArea))},certificate:{head:encoded.certificate,expressions:decoded.meshes.map(m=>m.certificate)},sizes:encoded.sizes,coverage:local?{head:portrait?'Original observed head fan preserved; private assembly data, not a standalone animation contract':'Original observed fan, preserved with both expressions active',expressions:portrait?'Five native mouths and one frontal blink consumed by the V1 portrait compiler':'Independent native mouth and blink at all head poses in the declared fan',composition:portrait?'portrait-v1-features':'native-local-features-v1',unsupported:'Every unnamed channel'}:{head:'Original observed fan, jawOpen=blink=0',expressions:tracks,unsupported:'All expressions away from their exact head anchors; simultaneous jawOpen+blink; every unnamed channel'}};
 await publish(output,encoded.bytes,receiptFile,receipt);return receipt;
}
async function cli(){const args=process.argv.slice(2),f={};requireThat(args.length===8,'Four named flags required');for(let i=0;i<args.length;i+=2){const k=args[i].slice(2);requireThat(args[i].startsWith('--')&&['observations','fit-receipt','media','output'].includes(k)&&!Object.hasOwn(f,k),'Invalid flag');f[k]=args[i+1];}const r=await compileQueenExpressionTracks({observations:f.observations,fitReceipt:f['fit-receipt'],media:f.media,output:f.output});console.log(JSON.stringify({output:r.output,checks:r.checks}));}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)cli().catch(e=>{console.error(e);process.exitCode=1;});
