import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {parseQueenContainerV2,decodeQueenContainerChunkV2} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {encodeBodyFoundation} from './foundation.mjs';
import {validateBodyGarment,decodeBodyGarment} from '../../../../packages/queen-client/src/body/body-garment.mjs';
import {validateBodyFoundation,encodeBodyMask,isBodyCut} from '../../../../packages/queen-client/src/body/body-foundation.mjs';
import {validateNeckSkinContact} from '../../../../packages/queen-client/src/body/neck-skin-contact.mjs';
import {validateBodyMaster} from './masters.mjs';
import {verifyMinimumPhotoWatermark} from '../portrait-build/runtime-images.mjs';
export const bodyHash=b=>createHash('sha256').update(b).digest('hex');
const need=(v,m)=>{if(!v)throw Error('Body authoring: '+m);};
function recipeRoles(r){
 need(['queen.body.foundation.recipe.v1','queen.body.garment.recipe.v1'].includes(r.schema),'recipe format');
 if(Object.hasOwn(r,'neckSkinContact')){
  need(r.schema==='queen.body.foundation.recipe.v1','neck skin contact requires a foundation recipe');
  validateNeckSkinContact(r.neckSkinContact);
 }
 if(r.schema==='queen.body.foundation.recipe.v1')need(r.hair===undefined||Array.isArray(r.hair)&&r.hair.length===0,'a common body foundation must be independent of hair; keep hair in the portrait');
 const names=r.schema==='queen.body.foundation.recipe.v1'?['neck','cut','skinGuide']:['front','skinMask'];
 if(r.schema==='queen.body.foundation.recipe.v1'&&r.images?.alternateCut!==undefined)names.push('alternateCut','alternateSkinGuide');
 if(r.schema==='queen.body.garment.recipe.v1'&&r.images?.rear!==undefined)names.push('rear');
 need(r.images&&typeof r.images==='object'&&Object.keys(r.images).sort().join(',')===names.slice().sort().join(','),'recipe image roles');
 return names;
}
export async function verifyBodyRecipeInput(recipePath,{sourcePhotoSha256}={}){
 const raw=await fs.readFile(recipePath),r=JSON.parse(raw),dir=path.dirname(path.resolve(recipePath));
 need(r.schema==='queen.body.foundation.recipe.v1'&&r.encoding==='webp90','common foundation recipe / WebP90');
 const names=recipeRoles(r);
 if(sourcePhotoSha256!==undefined)need(r.sourcePhotoSha256===sourcePhotoSha256,'common foundation belongs to another source photograph');
 need(Array.isArray(r.sources)&&r.sources.length>0,'source records');
 for(const p of r.sources)need(bodyHash(await fs.readFile(path.resolve(dir,p.file)))===p.sha256,'body master changed');
 const prepared={recipe:r,recipeSha256:bodyHash(raw)};
 validateBodyFoundation({...preparedFoundation(prepared).manifest,images:Object.fromEntries(names.map((name,i)=>[name,{chunk:i+1,rect:r.images[name].rect,encoding:isBodyCut(name)?'premultiplied-rgba8-rle':'webp90'}]))});
 for(const name of names){const p=r.images[name],bytes=await fs.readFile(path.resolve(dir,p.file));need(bodyHash(bytes)===p.sha256,'body master changed');validateBodyMaster(bytes,p.rect,name);}
 return {recipeSha256:prepared.recipeSha256,sourcePhotoSha256:r.sourcePhotoSha256??null,images:Object.values(r.images).map(({sha256})=>sha256)};
}
export async function prepareBodyRecipe(recipePath,{python,baseSha256,portraitRgbSha256,sourcePhotoSha256,runPython,writeRoot}={}){
 const raw=await fs.readFile(recipePath),r=JSON.parse(raw),dir=path.dirname(path.resolve(recipePath));
 need(['queen.body.foundation.recipe.v1','queen.body.garment.recipe.v1'].includes(r.schema),'recipe format');
 need(r.encoding==='webp90','WebP quality 90 is mandatory');
 if(baseSha256!==undefined)need(r.baseSha256===baseSha256,'recipe belongs to another .queen');
 else need(sourcePhotoSha256&&r.sourcePhotoSha256===sourcePhotoSha256,'recipe belongs to another source photograph');
 if(r.schema==='queen.body.foundation.recipe.v1')need(r.portraitRgbSha256===portraitRgbSha256,'native portrait binding');
 const names=recipeRoles(r);
 need(Array.isArray(r.sources)&&r.sources.length>0,'reviewed source records required');
 for(const s of r.sources)need(bodyHash(await fs.readFile(path.resolve(dir,s.file)))===s.sha256,'source changed: '+s.file);
 const work=await fs.mkdtemp(path.join(writeRoot??tmpdir(),'queen-body-'));
 try{
  const rows=names.map((name,i)=>{const p=r.images[name],mask=isBodyCut(name)||name==='skinMask';need(Array.isArray(p.rect)&&p.rect.length===4&&p.rect.every(Number.isInteger)&&p.rect[2]>0&&p.rect[3]>0,'image rectangle');return {name,source:path.resolve(dir,p.file),sha256:p.sha256,size:p.rect.slice(2),role:mask?'mask':'texture',output:path.join(work,i+(mask?'.rgba':'.webp'))};});
  for(const row of rows){const master=await fs.readFile(row.source);need(bodyHash(master)===row.sha256,'master changed: '+row.source);validateBodyMaster(master,r.images[row.name].rect,row.name);row.source=path.join(work,row.name+'.source.png');await fs.writeFile(row.source,master);}
  const request=path.join(work,'request.json');await fs.writeFile(request,JSON.stringify(rows));
  const file=path.join(import.meta.dirname,'encode.py');
  if(runPython)await runPython(file,[request]);else await promisify(execFile)(python,[file,request],{
   env:{...process.env,HF_HUB_OFFLINE:'1',PYTHONDONTWRITEBYTECODE:'1'},maxBuffer:1024*1024,timeout:1200000,
  });
  const encoding=JSON.parse(await fs.readFile(request+'.report.json')),images={};
  for(const row of rows){const data=new Uint8Array(await fs.readFile(row.output));images[row.name]={rect:r.images[row.name].rect.slice(),...(row.role==='mask'?{pixels:data}:{bytes:data})};}
  verifyMinimumPhotoWatermark(rows.filter(row=>row.role==='texture').map(row=>({key:row.name,role:'photo',bytes:images[row.name].bytes})),encoding,r.schema==='queen.body.garment.recipe.v1'?'.body':'.queen');
  return {recipe:r,recipeSha256:bodyHash(raw),images,encoding};
 }finally{await fs.rm(work,{recursive:true,force:true});}
}
export function preparedFoundation(p){
 const r=p.recipe;recipeRoles(r);return {manifest:{schema:'queen.body.foundation',version:1,id:r.id,portraitRgbSha256:r.portraitRgbSha256,size:r.size,rig:r.rig,anatomy:r.anatomy,skinKey:r.skinKey,lighting:r.lighting,guideModel:r.guideModel,provenance:{recipeSha256:p.recipeSha256},...(Object.hasOwn(r,'neckSkinContact')?{neckSkinContact:r.neckSkinContact}:{})},images:p.images};
}
export async function appendBodyFoundation(base,input){
 const decoded=await decodeRuntimePortrait(base);need(!decoded.bodyFoundation,'foundation already exists');need(input.manifest.portraitRgbSha256===decoded.manifest.sources[0].rgbSha256,'foundation belongs to another portrait');
 const c=parseQueenContainerV2(base),chunks=await Promise.all(c.chunks.map(async row=>({kind:row.kind,codec:row.codec,alignment:16,logicalBytes:await decodeQueenContainerChunkV2(row)}))),doc=JSON.parse(new TextDecoder().decode(chunks[0].logicalBytes));
 const add=(bytes,kind=5)=>{const zipped=gzipSync(bytes,{level:9}),codec=kind!==7&&zipped.length<bytes.length&&bytes.length<=128*zipped.length?1:0,id=chunks.length;chunks.push({kind,codec,alignment:16,logicalBytes:bytes});return id;};
 doc.headVersion=doc.version;doc.version=7;doc.body=encodeBodyFoundation(input,add);chunks[0].logicalBytes=new TextEncoder().encode(JSON.stringify(doc));
 const bytes=encodeContainer(chunks);await decodeRuntimePortrait(bytes);return bytes;
}
export async function encodeGarment(base,p){
 const decoded=await decodeRuntimePortrait(base);need(decoded.bodyFoundation,'.queen has no common foundation');const r=p.recipe;
 const rear=p.images.rear;
 const manifest=validateBodyGarment({schema:'queen.body.garment',version:1,id:r.id,reviewState:'draft',baseSha256:bodyHash(base),garment:r.garment,contact:r.contact,image:{chunk:1,rect:p.images.front.rect,encoding:'webp90'},skinMask:{chunk:2,rect:p.images.skinMask.rect,encoding:'premultiplied-rgba8-rle'},...(rear?{rear:{chunk:3,rect:rear.rect,encoding:'webp90'}}:{}),provenance:{recipeSha256:p.recipeSha256}});
 const [bw,bh]=decoded.bodyFoundation.manifest.size;
 for(const image of [p.images.front,rear])if(image){const [x,y,w,h]=image.rect;need(x+w<=bw&&y+h<=bh,'garment exceeds foundation');}
 need(JSON.stringify(manifest.skinMask.rect)===JSON.stringify(decoded.bodyFoundation.images.neck.rect),'skin mask must match the common chart');
 const pixels=p.images.skinMask.pixels;for(let k=0;k<pixels.length;k+=4)need(pixels[k]===pixels[k+1]&&pixels[k]===pixels[k+2]&&pixels[k+3]===255,'skin mask must be an opaque grayscale field');
 const runs=encodeBodyMask(pixels),gzip=gzipSync(runs,{level:9}),codec=gzip.length<runs.length&&runs.length<=128*gzip.length?1:0;
 const chunks=[{kind:0,codec:1,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(manifest))},{kind:7,codec:0,alignment:16,logicalBytes:p.images.front.bytes},{kind:5,codec,alignment:16,logicalBytes:runs}];
 if(rear)chunks.push({kind:7,codec:0,alignment:16,logicalBytes:rear.bytes});
 const bytes=encodeContainer(chunks);await decodeBodyGarment(bytes,{baseSha256:manifest.baseSha256});return bytes;
}
