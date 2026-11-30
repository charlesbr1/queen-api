import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {decodeQueenExpressionTracks} from './expression-codec.mjs';
import {encodeQueenExpressionTracks} from './expression-encoder.mjs';
import {createLowerGridPlan} from '../../../../packages/queen-client/src/head/nodal2d/lower-grid.mjs';
const requireThat=(v,m)=>{if(!v)throw Error(m);};
const hash=b=>createHash('sha256').update(b).digest('hex');
export async function compileQueenLowerGrid({archive,receipt,output}){
 const original=await fs.readFile(archive),rig=await decodeQueenExpressionTracks(original),r=JSON.parse(await fs.readFile(receipt,'utf8')),base=path.dirname(receipt),plan=createLowerGridPlan();
 requireThat(rig.manifest.version===3,'A native local-expression V3 archive is required');
 requireThat(r.schema==='queen.lower-grid.v1'&&r.archiveSha256===hash(original),'Lower-grid parent archive binding mismatch');
 requireThat(r.steps===8&&JSON.stringify(r.size)==='[384,160]'&&JSON.stringify(r.crop)==='[0,448,768,320]'&&r.nodes?.length===145,'Incomplete lower-grid recipe');
 async function asset(record){requireThat(record&&typeof record.file==='string'&&/^[a-zA-Z0-9_.-]+$/.test(record.file)&&record.file!=='.'&&record.file!=='..','Local bound asset filename required');const b=await fs.readFile(path.join(base,record.file));requireThat(b.length===record.bytes&&hash(b)===record.sha256,'Lower-grid asset hash/length mismatch');return new Uint8Array(b);}
 const faceAlpha=await asset(r.faceAlpha),media=[];
 for(const [i,n]of r.nodes.entries()){
  requireThat(n.yaw===plan.nodes[i][0]&&n.pitch===plan.nodes[i][1]&&Number.isFinite(n.minimumJacobian)&&n.minimumJacobian>0&&Number.isFinite(n.jawP95)&&n.jawP95<2,'Invalid lower-grid pose or folded/unregistered jaw warp');
  media.push({textureId:i,image:await asset(n)});
 }
 const manifest=structuredClone(rig.manifest);manifest.version=4;
 manifest.lowerGrid={version:1,steps:8,size:r.size,crop:r.crop,maskChunk:rig.media.length+2,firstImageChunk:rig.media.length+3,maskEncoding:'native-face-alpha-u8-v1',generation:{method:'rife-jaw-tps-v1',modelSha256:r.modelSha256,recipeSha256:r.recipeSha256}};
 const encoded=encodeQueenExpressionTracks({...rig,manifest,lowerGrid:{faceAlpha,media}}),decoded=await decodeQueenExpressionTracks(encoded.bytes);
 requireThat(decoded.media.every((m,i)=>hash(m.image)===hash(rig.media[i].image))&&Buffer.from(decoded.nodeFields.buffer).equals(Buffer.from(rig.nodeFields.buffer)),'Native head/expression data changed');
 await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,encoded.bytes,{flag:'wx'});
 const result={schema:'queen.lower-grid-compile.v1',status:'complete',diagnostic:true,headOnly:false,publicIntegration:false,fullExpressionsValidated:false,output:{file:path.resolve(output),sha256:hash(encoded.bytes),bytes:encoded.bytes.length},archiveSha256:hash(encoded.bytes),parentArchiveSha256:hash(original),sizes:encoded.sizes,decodedBytes:decoded.stats.decodedRgbaBytes,nativeTexturesUnchanged:true,headFieldsUnchanged:true,frames:145,minimumWarpJacobian:Math.min(...r.nodes.map(n=>n.minimumJacobian)),maximumJawP95:Math.max(...r.nodes.map(n=>n.jawP95)),visualAccepted:false,productionAccepted:false};
 await fs.writeFile(output+'.receipt.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});return result;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){const args={};for(let i=2;i<process.argv.length;i+=2)args[process.argv[i].replace(/^--/,'')]=process.argv[i+1];console.log(JSON.stringify(await compileQueenLowerGrid(args)));}
