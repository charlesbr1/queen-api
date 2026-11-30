import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,readEncodedImageDimensions,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../nodal2d/container-v2.mjs';
import {decodeQueenExpressionTracks} from '../nodal2d/expression-codec.mjs';
import {validateMediaEnvelope} from '../nodal2d/media.mjs';
import {LIMITS,need,validateManifest,validateGeometry,validateForelockDepth} from './schema.mjs';
import {MOUTH_BANK_LIMITS} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-schema.mjs';

import {validateAuthoringMouthBank as validateMouthBankRig} from '../nodal2d/authoring-features.mjs';

export function validateFacePhoto(bytes,size){
 const tag=i=>String.fromCharCode(...bytes.subarray(i,i+4));
 need(bytes.length>=25&&tag(0)==='RIFF'&&tag(8)==='WEBP'&&tag(12)==='VP8L','Expected a static lossless face WebP');
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),length=v.getUint32(16,true);
 need(v.getUint32(4,true)+8===bytes.length&&length>=5&&20+length+(length&1)===bytes.length&&bytes[20]===0x2f&&(v.getUint32(21,true)>>>29)===0,'Malformed face WebP envelope');
 const d=readEncodedImageDimensions(bytes,'image/webp');need(d.width===size[0]&&d.height===size[1],'Face photo dimensions differ from manifest');return d;
}

export async function decodeStableAppearance(input,{signal}={}){
 const view=input instanceof ArrayBuffer?new Uint8Array(input):ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):null;
 need(view&&view.length<=LIMITS.archive,'Invalid or oversized stable-appearance archive');
 const bytes=Uint8Array.from(view),container=parseQueenContainerV2(bytes);
 need(container.chunks.length>=12&&container.chunks.length<=27+MOUTH_BANK_LIMITS.tiles&&container.totalLogicalByteLength<=LIMITS.archive,'Stable-appearance resource limit');
 await verifyQueenContainerDirectoryV2(container,signal);
 async function read(id,kind,limit,exactLength){const c=container.chunks[id];need(c&&c.kind===kind&&c.logicalByteLength<=limit&&(exactLength===undefined||c.logicalByteLength===exactLength),'Chunk kind/length mismatch');if(kind===K.webp)need(c.codec===C.raw,'Compressed WebP storage unsupported');return decodeQueenContainerChunkV2(c,signal);}
 const manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await read(0,K.manifest,LIMITS.manifest))),info=validateManifest(manifest);
 need(container.chunks.length===info.chunkCount,'Unclaimed or missing appearance chunks');
 const sourceArchive=await read(1,K.binary,LIMITS.archive),rig=await decodeQueenExpressionTracks(sourceArchive,{signal});
 need(rig.manifest.version>=3&&JSON.stringify(rig.manifest.size)===JSON.stringify(manifest.size)&&rig.manifest.head.nodes.length===5,'Incompatible native expression rig');
 for(let i=0;i<5;i++)need(rig.manifest.head.observations[i].sourceSha256===manifest.sources[i].rgbSha256,'Appearance/native expression lineage mismatch');
 if(manifest.version===5)validateMouthBankRig(manifest.mouthBank,rig);
 const floats=async(id,count)=>{const b=await read(id,K.binary,count*4,count*4),a=new Float32Array(count),v=new DataView(b.buffer,b.byteOffset,b.byteLength);for(let i=0;i<count;i++)a[i]=v.getFloat32(i*4,true);return a;};
 const reference=await floats(2,info.vertices*2),source=await floats(3,info.vertices*info.photos*2),target=await floats(4,info.vertices*info.photos*2),ib=await read(5,K.binary,info.triangles*12,info.triangles*12),iv=new DataView(ib.buffer,ib.byteOffset,ib.byteLength),indices=new Uint32Array(info.triangles*3);
 for(let i=0;i<indices.length;i++)indices[i]=iv.getUint32(i*4,true);
 const geometry={reference,source,target,indices},certificate=validateGeometry(manifest,geometry),masks=await read(6,K.binary,info.maskBytes,info.maskBytes),media=[];
 for(let i=0;i<info.photos;i++){const image=await read(7+i,K.webp,8*1024*1024);(i===0?validateMediaEnvelope:validateFacePhoto)(image,manifest.size);media.push({textureId:i,image});}
 let nativeMouth;
 if(manifest.nativeMouth){const id=7+info.photos,image=await read(id,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===manifest.nativeMouth.imageSha256,'Native mouth image lineage mismatch');nativeMouth={image};}
 let mouthBank;
 if(manifest.version===5){
  const tiles=[],first=7+info.photos+(nativeMouth?1:0);
  for(const anchor of manifest.mouthBank.anchors)for(const [nodeIndex,node] of anchor.nodes.entries()){
   const textureId=tiles.length,id=first+textureId,image=await read(id,K.webp,MOUTH_BANK_LIMITS.tileBytes);validateFacePhoto(image,[256,256]);
   const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===node.imageSha256,'Mouth bank image lineage mismatch');
   tiles.push({textureId,index:anchor.index,nodeIndex,image});
  }
  mouthBank={tiles};
 }
 let hairAppearance;
 if(info.hairPhotos){
  const media=[],first=info.chunkCount-info.hairPhotos-info.facePhotos-info.volumePhotos-info.rimPhotos-info.fiberPhotos*2-info.forelockChunks;
  for(const [i,v]of manifest.hairAppearance.views.entries()){
   const id=first+i,image=await read(id,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);
   const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===v.imageSha256,'Hair image lineage mismatch');media.push({textureId:i,image});
  }
  hairAppearance={media};
 }
 let faceAppearance;
 if(info.facePhotos){
  const media=[],first=info.chunkCount-info.facePhotos-info.volumePhotos-info.rimPhotos-info.fiberPhotos*2-info.forelockChunks;
  for(const [i,v]of manifest.faceAppearance.views.entries()){
   const id=first+i,image=await read(id,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);
   const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===v.imageSha256,'Face image lineage mismatch');media.push({textureId:i,image});
  }
  faceAppearance={media};
 }
 let hairVolume;
 if(info.volumePhotos){
  const media=[],first=info.chunkCount-info.volumePhotos-info.rimPhotos-info.fiberPhotos*2-info.forelockChunks;
  for(const [i,v]of manifest.hairVolume.views.entries()){
   const id=first+i,image=await read(id,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);
   const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===v.imageSha256,'Hair volume image lineage mismatch');media.push({textureId:i,image});
  }
  let rim;
  if(info.rimPhotos){
   const id=info.chunkCount-info.forelockChunks-info.fiberPhotos*2-1,image=await read(id,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);
   const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===manifest.hairVolume.rimBlend.imageSha256,'Hair rim image lineage mismatch');rim={image};
  }
  let fiber;
  if(info.fiberPhotos){
   const id=info.chunkCount-info.forelockChunks-2,image=await read(id,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);
   const hash=Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');need(hash===manifest.hairVolume.fiberRegistration.imageSha256,'Hair fiber image lineage mismatch');
   const fields=await floats(id+1,info.vertices*8),fieldHash=Array.from(container.chunks[id+1].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');
   need(fields.every(v=>Number.isFinite(v)&&Math.abs(v)<=.18)&&fieldHash===manifest.hairVolume.fiberRegistration.fieldSha256,'Invalid hair fiber fields');fiber={image,fields};
  }
  hairVolume={media,...(rim?{rim}:{}),...(fiber?{fiber}:{})};
 }
 let forelock;
 if(info.forelockChunks){
  const first=info.chunkCount-3,depthOffsets=await floats(first,info.vertices);validateForelockDepth(depthOffsets,info.vertices);
  const hash=id=>Array.from(container.chunks[id].logicalSha256,x=>x.toString(16).padStart(2,'0')).join('');
  need(hash(first)===manifest.forelock.depthSha256,'Forelock depth lineage mismatch');
  const media=[];
  for(const [i,key]of ['underlaySha256','foregroundSha256'].entries()){
   const image=await read(first+1+i,K.webp,8*1024*1024);validateFacePhoto(image,manifest.size);
   need(hash(first+1+i)===manifest.forelock[key],'Forelock image lineage mismatch');media.push({textureId:i,image});
  }
  forelock={depthOffsets,media};
 }
 const pixels=768*768,gpuTextureBytes=(forelock?2*768*768*4+info.vertices*20+indices.byteLength:0)+(info.photos+info.hairPhotos+info.facePhotos+info.volumePhotos)*pixels*4+(info.rimPhotos+2*info.fiberPhotos)*pixels+info.fiberPhotos*info.vertices*32+(info.volumePhotos?info.vertices*12:0)+info.maskBytes+rig.media.length*pixels*4+pixels*4+(reference.length+source.length+target.length)*4+(nativeMouth?pixels*4:4)+info.mouthBankTiles*256*256*4;
 return {manifest,rig,sourceArchive,geometry,masks,media,nativeMouth,...(mouthBank?{mouthBank}:{}),...(hairAppearance?{hairAppearance}:{}),...(faceAppearance?{faceAppearance}:{}),...(hairVolume?{hairVolume}:{}),...(forelock?{forelock}:{}),certificate,productionAccepted:false,stats:{archiveBytes:bytes.length,gpuTextureBytes,geometryIndexBytes:indices.byteLength}};
}
