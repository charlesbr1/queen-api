import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {parseArgs} from 'node:util';
import {parseQueenContainerV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {decodePortraitStyle,validateStyleManifest,makeupPixelAllowed,replaceStyleRgb,assertStyleBaseSupport} from '../../../../packages/queen-client/src/appearance/portrait-style.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {tmpdir} from 'node:os';
import {describeAuthoringMedia,materializeAuthoringMedia} from './authoring-media.mjs';
import {assertNewStyleFiles} from './output-files.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),need=(v,m)=>{if(!v)throw Error(m);};
const json=async p=>JSON.parse(await fs.readFile(p,'utf8'));
async function verifyWholeLabialBank(container,descriptions,{python,directory}){
 const dir=path.join(directory,'labial-preflight');await fs.mkdir(dir,{recursive:false});const requests=[];
 for(const row of descriptions.filter(r=>r.group==='mouth'&&r.role!=='labial-attachment')){
  const stem=path.join(dir,'mouth-'+row.index),input=stem+'.webp',output=stem+'.png';
  await fs.writeFile(input,await decodeQueenContainerChunkV2(container.chunks[row.chunk]));requests.push({...row,input,output});
 }
 const rows=await materializeAuthoringMedia(requests,{python,requestFile:path.join(dir,'request.json')});
 for(const row of rows)need(row.lipReview?.sourceCoverage?.continuous===true,'Labial source has internal alpha gaps: mouth-'+row.index+'. Repair and re-inventory the whole .queen before exporting makeup.');
}
export async function main(args){
 const {values:v}=parseArgs({args,strict:true,options:{...Object.fromEntries(['base','edits','review','out','python','encoding','check'].map(k=>[k,{type:'string'}])),draft:{type:'boolean'},help:{type:'boolean'}}});
 if(v.help){console.log('queen:makeup --base MODEL.queen --edits edits.json --review review.json --out LOOK.makeup --python PYTHON [--encoding webp90|lossless] [--draft]\nqueen:makeup --base MODEL.queen --check LOOK.makeup [--python PYTHON]\nDefault encoding: webp90 (quality 90). Draft output must end in .draft.makeup. See docs/queen-collections/makeup-styles.md.');return;}
 need(v.base,'--base .queen is required');const baseBytes=await fs.readFile(path.resolve(v.base)),baseHash=hash(baseBytes),base=await decodeRuntimePortrait(baseBytes);
 if(v.check){
  need(v.check.endsWith('.makeup'),'Expected a .makeup file');
  const bytes=await fs.readFile(v.check),first=await decodePortraitStyle(bytes);need(first.manifest.baseSha256===baseHash,'Wrong base .queen');
  assertStyleBaseSupport(base,first.variants.map(v=>v.category));
  const c=parseQueenContainerV2(baseBytes),doc=JSON.parse(new TextDecoder().decode(await decodeQueenContainerChunkV2(c.chunks[0])));
  const descriptions=describeAuthoringMedia(doc,base),checks=[],work=v.python?await fs.mkdtemp(path.join(tmpdir(),'queen-style-check-')):null;
  try{
   if(work&&first.variants.some(v=>v.category==='mouth'))await verifyWholeLabialBank(c,descriptions,{python:path.resolve(v.python),directory:work});
   for(const item of first.variants){
    const style=item.id===first.manifest.id?first:await decodePortraitStyle(bytes,{variant:item.id});
    for(const p of style.patches){
     const description=descriptions.find(d=>d.group===p.group&&d.index===p.index);need(description,'Material missing in .queen');
     const image=await decodeQueenContainerChunkV2(c.chunks[description.chunk]);need(hash(image)===p.baseImageSha256,'Wrong base image binding');
     if(work){
      const stem=path.join(work,String(checks.length)),row={...description,category:item.category,input:stem+'.base.webp',patch:stem+'.patch.webp',patchSize:p.size,destination:p.destination,baseRgba:stem+'.base.rgba',patchRgba:stem+'.patch.rgba'};
      await fs.writeFile(row.input,image);await fs.writeFile(row.patch,p.image);checks.push(row);
     }
    }
   }
   if(work){
    const request=path.join(work,'request.json');await fs.writeFile(request,JSON.stringify({images:checks}));
    await promisify(execFile)(path.resolve(v.python),[path.join(import.meta.dirname,'check_pixels.py'),request],{maxBuffer:1024*1024});
    for(const row of checks)replaceStyleRgb(await fs.readFile(row.baseRgba),await fs.readFile(row.patchRgba),row.virtualSize,row.destination,row.patchSize,(x,y)=>makeupPixelAllowed(base,row.category,row.group,x,y,row.index));
   }
   console.log(JSON.stringify({valid:true,validation:work?'container-bindings-and-pixels':'container-and-bindings',pixelValidation:!!work,variants:first.variants,defaultVariant:first.defaultVariant,bytes:first.bytes}));return;
  }finally{if(work)await fs.rm(work,{recursive:true,force:true});}
 }
 for(const k of ['edits','review','out','python'])need(v[k],'Missing --'+k);
 const editsPath=path.resolve(v.edits),reviewPath=path.resolve(v.review),out=path.resolve(v.out),encoding=v.encoding??'webp90';need(out.endsWith('.makeup'),'Output must be .makeup');
 await assertNewStyleFiles(out);
 const editsBytes=await fs.readFile(editsPath),edits=JSON.parse(editsBytes),reviewBytes=await fs.readFile(reviewPath),review=JSON.parse(reviewBytes),reviewHash=hash(reviewBytes);
 need(edits.schema==='queen.makeup.edits.v1'&&edits.baseSha256===baseHash&&Array.isArray(edits.images)&&edits.images.length>0&&edits.images.length<=128,'Invalid reviewed edits');
 need(review.schema==='queen.makeup.review.v1'&&(review.approved===true||v.draft)&&review.editsSha256===hash(editsBytes)&&review.baseSha256===baseHash,'Review is not bound to these exact edits');
 need(!v.draft||out.endsWith('.draft.makeup'),'Draft output must end in .draft.makeup');
 need(['mouth','eyes'].includes(review.category),'Unsupported category');assertStyleBaseSupport(base,[review.category]);
 const required=review.category==='mouth'?['closedZero','closureTransition','roundAndWide','cornersAndRotations','paleRimMidpoint','skinAndOralPreserved']:['openAndClosedEyes','gazeAndWinks','cornersAndRotations','skinAndIrisPreserved'];
 need(v.draft||required.every(k=>review.qa?.[k]===true),'Visual review checklist is incomplete');
 const reference=path.resolve(path.dirname(reviewPath),review.reference.file);need(hash(await fs.readFile(reference))===review.reference.sha256,'Reference changed');
 const work=out+'.work';await fs.mkdir(work,{recursive:false});const container=parseQueenContainerV2(baseBytes),doc=JSON.parse(new TextDecoder().decode(await decodeQueenContainerChunkV2(container.chunks[0])));
 const rows=[],seen=new Set(),descriptions=describeAuthoringMedia(doc,base),materializations=[];
 if(review.category==='mouth')await verifyWholeLabialBank(container,descriptions,{python:path.resolve(v.python),directory:work});
 for(const e of edits.images){
  need(['portrait','expressions','mouth','face','volume','commissural','oral'].includes(e.group)&&Number.isSafeInteger(e.index),'Invalid material target');const key=e.group+'-'+e.index;need(!seen.has(key),'Duplicate edit target');seen.add(key);
  const descriptor=descriptions.find(d=>d.group===e.group&&d.index===e.index);need(descriptor,'Material missing in .queen');
  need(descriptor.role!=='labial-attachment','Labial attachment is jewelry, not a cosmetic lip target');
  const image=await decodeQueenContainerChunkV2(container.chunks[descriptor.chunk]),input=path.join(work,key+'.encoded.webp'),source=path.join(work,key+'.base.png');await fs.writeFile(input,image);
  materializations.push({...descriptor,input,output:source});
  rows.push({...e,source,edited:path.resolve(path.dirname(editsPath),e.file),mask:path.resolve(path.dirname(editsPath),e.mask),size:descriptor.virtualSize,output:path.join(work,key+'.patch.webp'),baseImageSha256:hash(image)});
 }
 const charts=await materializeAuthoringMedia(materializations,{python:path.resolve(v.python),requestFile:path.join(work,'materialize.json')});
 need(charts.length===rows.length,'Incomplete materialization');
 for(const [i,row]of rows.entries()){
  need(charts[i].group===row.group&&charts[i].index===row.index,'Materialization role mismatch');
  if(review.category==='mouth'&&row.group==='mouth')need(charts[i].lipReview?.sourceCoverage?.continuous===true,'Labial source has internal alpha gaps: '+row.group+'-'+row.index+'. Repair and re-inventory the .queen before exporting makeup.');
  row.source=charts[i].file;
 }
 const request={encoding,images:rows,report:path.join(work,'patches.json')};await fs.writeFile(path.join(work,'request.json'),JSON.stringify(request,null,2));
 await promisify(execFile)(path.resolve(v.python),[path.join(import.meta.dirname,'extract_patches.py'),path.join(work,'request.json')],{maxBuffer:1024*1024});
 const report=await json(request.report),chunks=[null],patches=[];
 for(const[i,p]of report.images.entries()){
  const rgba=await fs.readFile(p.rgba);for(let y=0;y<p.size[1];y++)for(let x=0;x<p.size[0];x++)if(rgba[(y*p.size[0]+x)*4+3])need(makeupPixelAllowed(base,review.category,p.group,x+p.destination[0],y+p.destination[1],p.index),'Edit outside makeup region');
  chunks.push({kind:K.webp,codec:C.raw,alignment:16,logicalBytes:await fs.readFile(p.image)});patches.push({group:p.group,index:p.index,destination:p.destination,size:p.size,chunk:i+1,baseImageSha256:rows[i].baseImageSha256});
 }
 const patchPayloadSha256=hash(Buffer.concat(chunks.slice(1).map(c=>c.logicalBytes)));
 need(v.draft||encoding==='lossless'||(review.compression?.encoding===encoding&&review.compression?.patchPayloadSha256===patchPayloadSha256),'Lossy encoding needs its own reviewed patch payload; export --draft first');
 const manifest=validateStyleManifest({schema:'queen.appearance.makeup',version:1,id:review.id,name:review.name,category:review.category,reviewState:v.draft?'draft':'approved',baseSha256:baseHash,operation:'replace-rgb-preserve-alpha-v1',provenance:{recipeSha256:hash(editsBytes),referenceSha256:review.reference.sha256,reviewSha256:reviewHash},patches});
 chunks[0]={kind:K.manifest,codec:C.gzip,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(manifest))};const bytes=encodeContainer(chunks);await decodePortraitStyle(bytes);
 await assertNewStyleFiles(out);
 need(hash(await fs.readFile(reviewPath))===reviewHash,'Review changed during export; repeat the review before exporting');
 await fs.writeFile(out,bytes,{flag:'wx'});const result={style:out,sha256:hash(bytes),bytes:bytes.length,encoding,reviewState:manifest.reviewState,patchPayloadSha256,patches:patches.length,baseSha256:baseHash,geometryIncluded:false,fullPortraitsIncluded:false,maximumRgbError:Math.max(...report.images.map(r=>r.maximumRgbError)),meanPatchRgbError:report.images.reduce((n,r)=>n+r.meanRgbError,0)/patches.length};
 await fs.writeFile(out+'.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result,null,2));
}
if(process.argv[1]===import.meta.filename)main(process.argv.slice(2)).catch(e=>{console.error(e.stack);process.exitCode=1;});
