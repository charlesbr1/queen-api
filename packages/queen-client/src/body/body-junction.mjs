import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../head/nodal2d/container-v2.mjs';
import {validateRuntimePhoto} from '../head/stable-appearance/runtime-codec.mjs';
import {validateNeckRig} from './neck-mesh.mjs';
import {validateHairRibbon} from './hair-ribbon.mjs';
import {validateGarmentRig} from './garment-mesh.mjs';
import {validateCervicalVolume} from './cervical-volume.mjs';
import {validateSkinKey,validateBodyLighting} from './body-lighting.mjs';
const need=(v,m)=>{if(!v)throw new RangeError('Queen body: '+m);};
const exact=(o,keys)=>need(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(','),'unknown fields');
export const BODY_JUNCTION_LIMITS=Object.freeze({bytes:4*1024*1024,pixels:4*1024*1024});
export function validateBodyJunction(d){
 exact(d,['schema','version','id','reviewState','baseSha256','size','rig','images','provenance',...(d?.version>=2?['hair']:[]),...(d?.version===3?['garment','anatomy','skinKey','lighting']:[]),...(d?.version===3&&d.guideModel!==undefined?['guideModel']:[])]);
 need(d.schema==='queen.body.junction'&&[1,2,3].includes(d.version),'unsupported body format');
 need(typeof d.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,95}$/.test(d.id)&&['draft','approved'].includes(d.reviewState),'body identity');
 need(/^[a-f0-9]{64}$/.test(d.baseSha256),'base binding');
 need(Array.isArray(d.size)&&d.size.length===2&&d.size.every(v=>Number.isInteger(v)&&v>=768&&v<=1536),'body chart size');
 validateNeckRig(d.rig);need(d.rig.profile[0][0]>=640,'neck must preserve face');need(d.rig.profile[0][2]<=768&&d.rig.profile.at(-1)[0]<=d.size[1]&&d.rig.profile.every(p=>p[2]<=d.size[0]),'neck outside body chart');
 if(d.version===3){validateCervicalVolume(d.anatomy);validateSkinKey(d.skinKey);validateBodyLighting(d.lighting);if(d.garment!==null)validateGarmentRig(d.garment);need(d.anatomy.profile[0][0]<=d.rig.profile[0][0]&&d.anatomy.profile.at(-1)[0]>=d.rig.profile.at(-1)[0],'anatomy must cover neck');}
 const hair=d.version>=2?d.hair:[];need(Array.isArray(hair)&&hair.length<=8,'hair ribbon count');const hairIds=new Set(),hairImages=new Set();
 for(const h of hair){validateHairRibbon(h);need(!hairIds.has(h.id)&&!hairImages.has(h.image),'duplicate hair ribbon');hairIds.add(h.id);hairImages.add(h.image);}
 exact(d.images,['base','neck','front','cut',...hairImages,...(d.version===3&&d.images?.skinGuide?['skinGuide']:[])]);const ids=new Set();let pixels=0;
 if(d.guideModel!==undefined)need(d.guideModel==='skin-unmix-v1'&&d.images.skinGuide,'skin separation model');
 for(const [name,p]of Object.entries(d.images)){
  exact(p,['chunk','rect']);need(Number.isInteger(p.chunk)&&p.chunk>0&&!ids.has(p.chunk),'image binding');ids.add(p.chunk);
  need(Array.isArray(p.rect)&&p.rect.length===4&&p.rect.every(Number.isInteger),'image rectangle');const[x,y,w,h]=p.rect;
  need(x>=0&&y>=0&&w>0&&h>0&&x+w<=d.size[0]&&y+h<=d.size[1],'image outside body chart');
  if(name==='cut')need(y>=640&&x+w<=768&&y+h<=768,'cut must preserve face');
  if(name==='skinGuide')need(y>=640&&x+w<=768&&y+h<=768,'skin reference must preserve face');
  if(name==='base'||name==='front'||name==='neck')need(y>=640,'body cannot contain a photographic face');
  if(name==='neck'&&d.version>=2)need(d.rig.profile.every(([row,left,right])=>row>=y&&row<=y+h&&left>=x&&right<=x+w),'neck texture must cover shoulder chart');
  if(hairImages.has(name))need(y>=640&&y<=740&&x+w<=768,'hair root chart');
  pixels+=w*h;
 }
 need(pixels<=BODY_JUNCTION_LIMITS.pixels&&ids.size===4+hair.length+(d.images.skinGuide?1:0),'body pixel budget');
 exact(d.provenance,['recipeSha256','reviewNote']);need(/^[a-f0-9]{64}$/.test(d.provenance.recipeSha256)&&typeof d.provenance.reviewNote==='string'&&d.provenance.reviewNote.length<=1000,'provenance');return d;
}
export async function decodeBodyJunction(input,{baseSha256,signal}={}){
 need((input instanceof ArrayBuffer||ArrayBuffer.isView(input))&&input.byteLength>0&&input.byteLength<=BODY_JUNCTION_LIMITS.bytes,'body bytes');
 input=input instanceof ArrayBuffer?new Uint8Array(input.slice(0)):new Uint8Array(input.buffer,input.byteOffset,input.byteLength).slice();
 const c=parseQueenContainerV2(input);need(c.chunks.length>=5&&c.chunks.length<=14,'body chunk count');await verifyQueenContainerDirectoryV2(c,signal);
 need(c.chunks[0].kind===K.manifest&&c.chunks[0].logicalByteLength<=32768,'body manifest');
 const manifest=validateBodyJunction(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(c.chunks[0],signal))));
 need(c.chunks.length===Object.keys(manifest.images).length+1,'unclaimed body chunks');
 need(typeof baseSha256==='string'&&manifest.baseSha256===baseSha256,'body belongs to another .queen');
 const images={};for(const [name,p]of Object.entries(manifest.images)){
  const chunk=c.chunks[p.chunk];need(chunk?.kind===K.webp&&chunk.codec===C.raw,'body image chunk');
  const bytes=await decodeQueenContainerChunkV2(chunk,signal);validateRuntimePhoto(bytes,p.rect.slice(2));images[name]={bytes,rect:p.rect.slice()};
 }
 signal?.throwIfAborted();return {manifest,images,bytes:input.byteLength};
}
export async function readBodyJunction(source,options){
 if(source instanceof ArrayBuffer||ArrayBuffer.isView(source))return decodeBodyJunction(source,options);
 need(typeof source==='string'||source instanceof URL,'body source');const r=await fetch(source,{...(options?.signal?{signal:options.signal}:{})});need(r.ok&&r.body,'body download');
 const reader=r.body.getReader(),parts=[];let n=0;
 try{for(;;){options?.signal?.throwIfAborted();const p=await reader.read();if(p.done)break;n+=p.value.length;need(n<=BODY_JUNCTION_LIMITS.bytes,'body download size');parts.push(p.value);}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const bytes=new Uint8Array(n);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length;}return decodeBodyJunction(bytes,options);
}
/** Prepare owned premultiplied pixels for WebGL uploads. */
export async function prepareBodyJunction(decoded,{signal}={}){
 const materials={};
 for(const[name,p]of Object.entries(decoded.images)){
  signal?.throwIfAborted();
  const {rect}=p;
  if(p.pixels instanceof Uint8Array){materials[name]={rect,pixels:p.pixels.slice()};continue;}
  const size=rect.slice(2);
  const bitmap=await createImageBitmap(new Blob([p.bytes],{type:'image/webp'}),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
  try{
   signal?.throwIfAborted();
   const canvas=new OffscreenCanvas(...size),ctx=canvas.getContext('2d',{colorSpace:'srgb'});
   need(ctx,'body decoder');
   ctx.drawImage(bitmap,0,0);
   const data=ctx.getImageData(0,0,...size).data;
   const pixels=new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
   for(let k=0;k<pixels.length;k+=4)for(let j=0;j<3;j++)pixels[k+j]=Math.floor((pixels[k+j]*pixels[k+3]+127)/255);
   materials[name]={rect,pixels};
  }finally{bitmap.close();}
 }
 signal?.throwIfAborted();return {...decoded,materials};
}
