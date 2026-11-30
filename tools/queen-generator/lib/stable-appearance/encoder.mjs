import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../nodal2d/container-v2.mjs';
import {gzipSync} from 'node:zlib';
import {LIMITS,need,validateManifest,validateGeometry,validateForelockDepth} from './schema.mjs';
import {decodeStableAppearance} from './codec.mjs';

export async function encodeStableAppearance({manifest,sourceArchive,geometry,masks,media,nativeMouth,mouthBank,hairAppearance,faceAppearance,hairVolume,forelock}){
 const info=validateManifest(manifest);validateGeometry(manifest,geometry);
 need(masks instanceof Uint8Array&&masks.length===info.maskBytes&&Array.isArray(media)&&media.length===info.photos,'Incomplete appearance media');
 need(manifest.nativeMouth?nativeMouth?.image instanceof Uint8Array:nativeMouth===undefined,'Native mouth media/version mismatch');
 need(manifest.version===5?mouthBank&&Array.isArray(mouthBank.tiles)&&mouthBank.tiles.length===info.mouthBankTiles:mouthBank===undefined,'Mouth bank media/version mismatch');
 need(info.hairPhotos?Array.isArray(hairAppearance?.media)&&hairAppearance.media.length===info.hairPhotos:hairAppearance===undefined,'Hair appearance media/manifest mismatch');
 if(info.hairPhotos)for(const [i,p]of hairAppearance.media.entries())need(p&&Object.keys(p).sort().join(',')==='image,textureId'&&p.textureId===i&&p.image instanceof Uint8Array,'Hair material order mismatch');
 need(info.facePhotos?Array.isArray(faceAppearance?.media)&&faceAppearance.media.length===info.facePhotos:faceAppearance===undefined,'Face appearance media/manifest mismatch');
 if(info.facePhotos)for(const [i,p]of faceAppearance.media.entries())need(p&&Object.keys(p).sort().join(',')==='image,textureId'&&p.textureId===i&&p.image instanceof Uint8Array,'Face material order mismatch');
 need(info.volumePhotos?Array.isArray(hairVolume?.media)&&hairVolume.media.length===info.volumePhotos:hairVolume===undefined,'Hair volume media/manifest mismatch');
 if(info.volumePhotos)for(const [i,p]of hairVolume.media.entries())need(p&&Object.keys(p).sort().join(',')==='image,textureId'&&p.textureId===i&&p.image instanceof Uint8Array,'Hair volume material order mismatch');
 need(info.rimPhotos?hairVolume?.rim&&Object.keys(hairVolume.rim).join(',')==='image'&&hairVolume.rim.image instanceof Uint8Array:hairVolume?.rim===undefined,'Hair rim media/manifest mismatch');
 need(info.fiberPhotos?hairVolume?.fiber&&Object.keys(hairVolume.fiber).sort().join(',')==='fields,image'&&hairVolume.fiber.image instanceof Uint8Array&&hairVolume.fiber.fields instanceof Float32Array&&hairVolume.fiber.fields.length===info.vertices*8&&hairVolume.fiber.fields.every(v=>Number.isFinite(v)&&Math.abs(v)<=.18):hairVolume?.fiber===undefined,'Hair fiber media/manifest mismatch');
 need(info.forelockChunks?forelock&&Array.isArray(forelock.media)&&forelock.media.length===2:forelock===undefined,'Forelock media/manifest mismatch');
 if(forelock){validateForelockDepth(forelock.depthOffsets,info.vertices);for(const [i,p]of forelock.media.entries())need(p&&Object.keys(p).sort().join(',')==='image,textureId'&&p.textureId===i&&p.image instanceof Uint8Array,'Forelock material order mismatch');}
 if(manifest.version===5){let textureId=0;for(const anchor of manifest.mouthBank.anchors)for(let nodeIndex=0;nodeIndex<9;nodeIndex++){
  const tile=mouthBank.tiles[textureId];need(tile&&Object.keys(tile).sort().join(',')==='image,index,nodeIndex,textureId'&&tile.textureId===textureId&&tile.index===anchor.index&&tile.nodeIndex===nodeIndex&&tile.image instanceof Uint8Array,'Mouth bank media order mismatch');textureId++;
 }}
 const binary=(bytes,kind=K.binary,raw=false)=>({kind,codec:raw||bytes.length>128*gzipSync(bytes).length?C.raw:C.gzip,alignment:16,logicalBytes:bytes});
 const floatBytes=a=>{const b=new Uint8Array(a.length*4),v=new DataView(b.buffer);for(let i=0;i<a.length;i++)v.setFloat32(i*4,a[i],true);return b;};
 const ib=new Uint8Array(geometry.indices.length*4),iv=new DataView(ib.buffer);geometry.indices.forEach((v,i)=>iv.setUint32(i*4,v,true));
 const mb=new TextEncoder().encode(JSON.stringify(manifest));need(mb.length<=LIMITS.manifest,'Appearance manifest too large');
 const chunks=[binary(mb,K.manifest),binary(sourceArchive,K.binary,true),binary(floatBytes(geometry.reference)),binary(floatBytes(geometry.source)),binary(floatBytes(geometry.target)),binary(ib),binary(masks),...media.map(b=>binary(b.image,K.webp,true))];
 if(nativeMouth)chunks.push(binary(nativeMouth.image,K.webp,true));
 if(mouthBank)chunks.push(...mouthBank.tiles.map(tile=>binary(tile.image,K.webp,true)));
 if(hairAppearance)chunks.push(...hairAppearance.media.map(tile=>binary(tile.image,K.webp,true)));
 if(faceAppearance)chunks.push(...faceAppearance.media.map(tile=>binary(tile.image,K.webp,true)));
 if(hairVolume)chunks.push(...hairVolume.media.map(tile=>binary(tile.image,K.webp,true)));
 if(hairVolume?.rim)chunks.push(binary(hairVolume.rim.image,K.webp,true));
 if(hairVolume?.fiber)chunks.push(binary(hairVolume.fiber.image,K.webp,true),binary(floatBytes(hairVolume.fiber.fields)));
 if(forelock)chunks.push(binary(floatBytes(forelock.depthOffsets)),...forelock.media.map(p=>binary(p.image,K.webp,true)));
 need(chunks.reduce((s,c)=>s+c.logicalBytes.length,0)<=LIMITS.archive,'Appearance logical archive limit');
 const bytes=encodeContainer(chunks),decoded=await decodeStableAppearance(bytes);
 return {bytes,stats:decoded.stats,certificate:decoded.certificate};
}
