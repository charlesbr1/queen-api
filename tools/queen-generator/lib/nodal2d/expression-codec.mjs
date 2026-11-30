import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from './container-v2.mjs';
import {decodeNodalFields} from './geometry.mjs';
import {LIMITS,requireThat} from './schema.mjs';
import {validateMediaEnvelope} from './media.mjs';
import {validateExpressionManifest,compileExpressionTracks,validateExpressionCardinality,certifyExpressionGeometry} from './expression-tracks.mjs';
import {decodeExpressionMesh} from './expression-mesh.mjs';
import {compileLocalFeatures} from './authoring-features.mjs';
export {decodeNodalMedia} from './media.mjs';

export async function decodeQueenExpressionTracks(source,{signal}={}){
 const view=source instanceof ArrayBuffer?new Uint8Array(source):ArrayBuffer.isView(source)?new Uint8Array(source.buffer,source.byteOffset,source.byteLength):null;
 requireThat(view&&view.length<=LIMITS.archiveBytes,'Invalid or oversized expression archive');
 const bytes=Uint8Array.from(view),container=parseQueenContainerV2(bytes);
 requireThat(container.chunks.length>=3&&container.chunks.length<=163&&container.totalLogicalByteLength<=LIMITS.archiveBytes,'Expression container memory limit');
 for(const c of container.chunks)requireThat(c.flags===0,'Storage transforms unsupported');
 await verifyQueenContainerDirectoryV2(container,signal);
 const zero=container.chunks[0];requireThat(zero.kind===K.manifest&&zero.codec===C.gzip&&zero.logicalByteLength<=LIMITS.manifestBytes,'Manifest kind/codec/limit mismatch');
 const manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(zero,signal))),info=validateExpressionManifest(manifest);
 requireThat(container.chunks.length===info.chunkCount,'Unclaimed or missing chunks');
 function chunk(id,kind,codec,max){const c=container.chunks[id];requireThat(c&&c.kind===kind&&c.codec===codec&&c.logicalByteLength<=max,'Chunk kind/codec/limit mismatch');return c;}
 const nodeFields=decodeNodalFields(await decodeQueenContainerChunkV2(chunk(1,K.binary,C.gzip,32+3*info.geometryValueCount),signal),info.head);
 const certificate=certifyExpressionGeometry(nodeFields,manifest);requireThat(certificate.every(c=>c.flips===0),'Folded expression/head geometry');
 let fanCompiled;if(manifest.version<3){fanCompiled=compileExpressionTracks(manifest);validateExpressionCardinality(manifest,fanCompiled);}
 const media=[];for(const b of manifest.media.banks){const image=await decodeQueenContainerChunkV2(chunk(b.imageChunk,K.webp,C.raw,LIMITS.mediaChunkBytes),signal);validateMediaEnvelope(image,manifest.size);media.push({textureId:b.textureId,image});}
 const meshes=[];for(const d of manifest.meshes??[])meshes.push(decodeExpressionMesh(await decodeQueenContainerChunkV2(chunk(d.chunk,K.binary,C.gzip,16+8*d.vertices+6*d.triangles),signal),d));
 let lowerGrid;
 if(info.lower){
  const descriptor=manifest.lowerGrid,faceAlpha=await decodeQueenContainerChunkV2(chunk(descriptor.maskChunk,K.binary,C.gzip,info.lower.maskBytes),signal);
  requireThat(faceAlpha.length===info.lower.maskBytes,'Lower-grid mask length mismatch');
  const images=[];for(let i=0;i<info.lower.frames;i++){const image=await decodeQueenContainerChunkV2(chunk(descriptor.firstImageChunk+i,K.webp,C.raw,LIMITS.mediaChunkBytes),signal);validateMediaEnvelope(image,descriptor.size);images.push({textureId:i,image});}
  lowerGrid={descriptor,faceAlpha,media:images};
 }
 if(manifest.version>=3)fanCompiled=compileLocalFeatures({manifest,nodeFields,media});
 return {lowerGrid,manifest,nodeFields,media,meshes,fanCompiled,certificate,containerVersion:container.version,visualAccepted:false,stats:{archiveBytes:bytes.length,decodedFieldBytes:nodeFields.byteLength,decodedRgbaBytes:info.n*manifest.size[0]*manifest.size[1]*4+(info.lower?.rgbaBytes??0)+(info.lower?.maskBytes??0)}};
}
