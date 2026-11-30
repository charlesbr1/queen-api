import fs from'node:fs/promises';import path from'node:path';import{createHash}from'node:crypto';import{parseArgs}from'node:util';import{execFile}from'node:child_process';import{promisify}from'node:util';
import{parseQueenContainerV2,decodeQueenContainerChunkV2}from'../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import{decodeRuntimePortrait}from'../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {describeAuthoringMedia,materializeAuthoringMedia} from './authoring-media.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const {values:v}=parseArgs({options:Object.fromEntries(['base','out','inventory','edited','reference','id','name','category','python'].map(k=>[k,{type:'string'}]))});
if(v.base){
 if(!v.out)throw Error('--out directory required');const out=path.resolve(v.out);await fs.mkdir(out,{recursive:false});
 const bytes=await fs.readFile(v.base),decoded=await decodeRuntimePortrait(bytes),c=parseQueenContainerV2(bytes),doc=JSON.parse(new TextDecoder().decode(await decodeQueenContainerChunkV2(c.chunks[0]))),images=[];
 if(!v.python)throw Error('--python is required to materialize all native image charts');
 const descriptions=describeAuthoringMedia(doc,decoded),requests=[];
 for(const row of descriptions){
  const image=await decodeQueenContainerChunkV2(c.chunks[row.chunk]),imageFile=row.group+'-'+row.index+'.source.webp',file=row.group+'-'+row.index+'.png';
  await fs.writeFile(path.join(out,imageFile),image);
  images.push({...row,file,imageFile,imageSha256:hash(image)});
  requests.push({...row,input:path.join(out,imageFile),output:path.join(out,file)});
 }
 const charts=await materializeAuthoringMedia(requests,{python:v.python,requestFile:path.join(out,'materialize.request.json'),mouthReference:decoded.manifest.mouthBank.anchors[0].reference});
 for(let i=0;i<images.length;i++)Object.assign(images[i],{file:path.basename(charts[i].file),sha256:charts[i].sha256,rgbaSha256:charts[i].rgbaSha256,lipReview:charts[i].lipReview,
  ...(charts[i].sharedExportFrom?{sharedExportFrom:charts[i].sharedExportFrom}:{})});
 const inventory={schema:'queen.makeup.inventory.v1',materialization:'straight-rgba-region-copy-v1',baseFile:path.resolve(v.base),baseSha256:hash(bytes),size:decoded.manifest.size,mouthReferences:decoded.manifest.mouthBank.anchors.map(a=>a.reference),images};
 await fs.writeFile(path.join(out,'inventory.json'),JSON.stringify(inventory,null,2)+'\n');console.log(JSON.stringify({inventory:path.join(out,'inventory.json'),images:images.length,groups:Object.fromEntries([...new Set(images.map(r=>r.group))].map(g=>[g,images.filter(r=>r.group===g).length]))}));
}else{
 for(const k of ['inventory','edited','reference','id','name','out','python'])if(!v[k])throw Error('Missing --'+k);
 const inventory=JSON.parse(await fs.readFile(v.inventory));if(inventory.schema!=='queen.makeup.inventory.v1')throw Error('Invalid inventory');
 const request={inventory,inventoryDirectory:path.dirname(path.resolve(v.inventory)),edited:path.resolve(v.edited),reference:path.resolve(v.reference),id:v.id,name:v.name,category:v.category??'mouth',out:path.resolve(v.out)};
 if(!['mouth','eyes'].includes(request.category))throw Error('Unknown category');
 const requestFile=path.resolve(v.out)+'.request.json';await fs.writeFile(requestFile,JSON.stringify(request,null,2),{flag:'wx'});
 const{stdout}=await promisify(execFile)(v.python,[path.join(import.meta.dirname,'draft_edits.py'),requestFile],{maxBuffer:1024*1024});console.log(stdout.trim());
}
