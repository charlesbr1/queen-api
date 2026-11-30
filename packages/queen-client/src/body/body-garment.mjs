import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../head/nodal2d/container-v2.mjs';
import {validateRuntimePhoto} from '../head/stable-appearance/runtime-codec.mjs';
import {validateGarmentRig} from './garment-mesh.mjs';
import {decodeBodyMask} from './body-foundation.mjs';
import {LIMITS} from '../head/stable-appearance/schema.mjs';
const need=(v,m)=>{if(!v)throw new RangeError('Queen garment: '+m);};
const exact=(o,keys)=>need(o&&Object.keys(o).sort().join(',')===keys.slice().sort().join(','),'fields');
/** Apply coverage to a private premultiplied copy; never paint or mutate the
 * shared skin RGB. Other garments and the bare foundation remain reusable. */
export function applyGarmentSkinMask(neck,mask){
 need(JSON.stringify(mask.rect)===JSON.stringify(neck.rect)&&mask.pixels.length===neck.pixels.length,'skin mask must match the common skin chart');
 const pixels=neck.pixels.slice();for(let k=0;k<pixels.length;k+=4)for(let c=0;c<4;c++)pixels[k+c]=Math.floor((pixels[k+c]*mask.pixels[k]+127)/255);
 return {...neck,pixels};
}
function validateGarmentImage(image,chunk){
 exact(image,['chunk','rect','encoding']);need(image.chunk===chunk&&image.encoding==='webp90','texture');
 const r=image.rect;
 need(Array.isArray(r)&&r.length===4&&r.every(Number.isInteger)&&r[0]>=0&&r[1]>=640&&r[2]>0&&r[3]>0&&r[0]+r[2]<=1536&&r[1]+r[3]<=1536&&r[2]*r[3]<=1024*1024,'rectangle');
}
export function validateBodyGarment(d){
 const fields=['schema','version','id','reviewState','baseSha256','garment','contact','image','skinMask','provenance'];
 if(d?.rear!==undefined)fields.push('rear');
 exact(d,fields);need(d.schema==='queen.body.garment'&&d.version===1,'format');
 need(/^[a-z0-9][a-z0-9._-]{0,95}$/.test(d.id)&&['draft','approved'].includes(d.reviewState)&&/^[a-f0-9]{64}$/.test(d.baseSha256),'identity');validateGarmentRig(d.garment);
 exact(d.contact,['radius','opacity']);need(Number.isFinite(d.contact.radius)&&d.contact.radius>=0&&d.contact.radius<=8&&Number.isFinite(d.contact.opacity)&&d.contact.opacity>=0&&d.contact.opacity<=.35,'contact');
 validateGarmentImage(d.image,1);
 if(d.rear!==undefined)validateGarmentImage(d.rear,3);
 exact(d.skinMask,['chunk','rect','encoding']);need(d.skinMask.chunk===2&&d.skinMask.encoding==='premultiplied-rgba8-rle','skin mask');
 const q=d.skinMask.rect;need(Array.isArray(q)&&q.length===4&&q.every(Number.isInteger)&&q[0]>=0&&q[1]>=640&&q[2]>0&&q[3]>0&&q[0]+q[2]<=1536&&q[1]+q[3]<=1536&&q[2]*q[3]<=1024*1024,'skin mask rectangle');
 exact(d.provenance,['recipeSha256']);need(/^[a-f0-9]{64}$/.test(d.provenance.recipeSha256),'provenance');return d;
}
/** @param {ArrayBuffer|ArrayBufferView} input
 * @param {{baseSha256?: string, signal?: AbortSignal, maxBytes?: number}} [options] */
export async function decodeBodyGarment(input,{baseSha256,signal,maxBytes=LIMITS.archive}={}){
 need(Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=LIMITS.archive,'byte limit');
 need((input instanceof ArrayBuffer||ArrayBuffer.isView(input))&&input.byteLength>0&&input.byteLength<=maxBytes,'file budget');
 input=input instanceof ArrayBuffer?new Uint8Array(input.slice(0)):new Uint8Array(input.buffer,input.byteOffset,input.byteLength).slice();
 const c=parseQueenContainerV2(input);need(c.chunks.length===3||c.chunks.length===4,'chunk count');await verifyQueenContainerDirectoryV2(c,signal);
 need(c.chunks[0].kind===K.manifest&&c.chunks[0].logicalByteLength<=16384,'manifest');
 const manifest=validateBodyGarment(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(c.chunks[0],signal))));need(manifest.baseSha256===baseSha256,'belongs to another .queen');
 need(c.chunks.length===(manifest.rear?4:3),'chunk count');
 async function readImage(image){
  const chunk=c.chunks[image.chunk];need(chunk.kind===K.webp&&chunk.codec===C.raw,'image');
  const bytes=await decodeQueenContainerChunkV2(chunk,signal);validateRuntimePhoto(bytes,image.rect.slice(2));
  return {bytes,rect:image.rect.slice()};
 }
 const mask=c.chunks[2],[,,w,h]=manifest.skinMask.rect;need(mask.kind===K.binary&&mask.logicalByteLength<=w*h*12,'skin mask chunk');
 const pixels=decodeBodyMask(await decodeQueenContainerChunkV2(mask,signal),w,h);
 for(let k=0;k<pixels.length;k+=4)need(pixels[k]===pixels[k+1]&&pixels[k]===pixels[k+2]&&pixels[k+3]===255,'skin mask must be opaque grayscale');
 const images={front:await readImage(manifest.image),skinMask:{pixels,rect:manifest.skinMask.rect.slice()}};
 if(manifest.rear)images.rear=await readImage(manifest.rear);
 return {manifest,images,bytes:input.byteLength};
}
