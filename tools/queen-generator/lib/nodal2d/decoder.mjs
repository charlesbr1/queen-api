import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from './container-v2.mjs';
import {compileHeadMotion,validateFanCardinality,validateManifest,LIMITS,requireThat} from './schema.mjs';import {decodeNodalFields} from './geometry.mjs';import {validateMediaEnvelope} from './media.mjs';
export {decodeNodalMedia} from './media.mjs';export {SCHEMA,VERSION,LIMITS,NodalContractError} from './schema.mjs';
/** Dedicated nodal archive parser: container2 framing, ONLY observed nodal2D schema2.
 * No v1 head archive fallback, polynomial coeffs, shader flow or legacy layers.
 */
export async function decodeQueenNodal2D(source,{signal}={}){
 const view=source instanceof ArrayBuffer?new Uint8Array(source):ArrayBuffer.isView(source)?new Uint8Array(source.buffer,source.byteOffset,source.byteLength):null;requireThat(view&&view.length<=LIMITS.archiveBytes,'Invalid or oversized archive source');
 const bytes=Uint8Array.from(view),container=parseQueenContainerV2(bytes);requireThat(container.chunks.length<=2+LIMITS.nodes&&container.totalLogicalByteLength<=LIMITS.archiveBytes,'Nodal container memory limit');
 for(const c of container.chunks)requireThat(c.flags===0,'Storage transforms unsupported');
 await verifyQueenContainerDirectoryV2(container,signal);const zero=container.chunks[0];requireThat(zero.logicalByteLength<=LIMITS.manifestBytes,'Manifest limit');
 const manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(zero,signal))),info=validateManifest(manifest);requireThat(container.chunks.length===info.chunkCount,'Unclaimed or missing archive chunks');
 function chunk(id,kind,codec,max,exact){const c=container.chunks[id];requireThat(c&&c.kind===kind&&c.codec===codec&&c.logicalByteLength<=max&&(exact===undefined||c.logicalByteLength===exact),'Chunk kind/codec/length mismatch');return c;}
 const gc=chunk(1,K.binary,C.gzip,32+3*info.geometryValueCount),nodeFields=decodeNodalFields(await decodeQueenContainerChunkV2(gc,signal),info);
 const fanCompiled=compileHeadMotion(manifest),media=[];validateFanCardinality(manifest,fanCompiled);
 for(const b of manifest.media.banks){const image=await decodeQueenContainerChunkV2(chunk(b.imageChunk,K.webp,C.raw,LIMITS.mediaChunkBytes),signal);validateMediaEnvelope(image,manifest.size);media.push({textureId:b.textureId,image});}
 return {manifest,nodeFields,fanCompiled,media,neutralBodyPolicy:info.neutralBodyPolicy,containerVersion:container.version,sourceVersion:'diagnostic',visualAccepted:false,publicIntegration:false,stats:{archiveBytes:bytes.length,decodedFieldBytes:nodeFields.byteLength,decodedRgbaBytes:info.n*manifest.size[0]*manifest.size[1]*4,bodyPolicyApplied:false,sourceArchiveOwned:true}};
}
/** Internal descriptor bridge only; caller supplies decodeNodalMedia(decoded).
 * A dedicated native-fan renderer can consume these fields. The older TPS viewer is incompatible; no public client integration.
 */
export function nodalRenderPayload(decoded,banks){requireThat(Array.isArray(banks)&&banks.length===decoded.media.length&&banks.every(b=>b instanceof Uint8Array&&b.length===decoded.manifest.size[0]*decoded.manifest.size[1]*4),'Invalid decoded premult banks');return {descriptor:{sourceVersion:'diagnostic',nodes:decoded.manifest.nodes,grid:decoded.manifest.grid,size:decoded.manifest.size,nodeFields:'decoded-node-fields',motionInterpolation:'observed-simplex',banks:decoded.media.map((b,i)=>({textureId:b.textureId,file:'decoded-bank-'+i})),representation:'shared2DnodalXY-and-per-view-sourceUV'},nodeFields:decoded.nodeFields,banks,motionInterpolation:decoded.manifest.motionInterpolation};}

/** Compatibility for the parent's four-slot shader API, not an archive fallback.
 * Lean selector emits (-1,-1,0) unused; expose safe NEUTRAL field/texture with0
 * weight so unconditional shader fetches stay inside the bank/field arrays.
 * Valid frame path creates no arrays or objects; caller storage is reused.
 */
export function writeNativeFanPose(decoded,yaw,pitch,storage){const count=decoded.fanCompiled.writeInto(yaw,pitch,storage),neutral=decoded.manifest.neutralNode;for(let i=count;i<4;i++){storage.fields[i]=neutral;storage.textures[i]=decoded.manifest.fan.textureIds[neutral];}return count;}
