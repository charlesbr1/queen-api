import {encodeContainer} from './container-writer.mjs';
import {parseQueenContainerV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from './container-v2.mjs';
import {encodeNodalFields} from './geometry.mjs';
import {validateExpressionManifest,certifyExpressionGeometry} from './expression-tracks.mjs';
import {validateMediaEnvelope} from './media.mjs';
import {LIMITS,requireThat} from './schema.mjs';
import {decodeExpressionMesh} from './expression-mesh.mjs';
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
export function encodeQueenExpressionTracks({manifest,nodeFields,media,meshes,lowerGrid}){
 const info=validateExpressionManifest(manifest);requireThat(Array.isArray(media)&&media.length===info.n,'Wrong media count');
 const cert=certifyExpressionGeometry(nodeFields,manifest);requireThat(cert.every(c=>c.flips===0),'Continuous geometry certificate failed');
 const gb=encodeNodalFields(nodeFields,manifest.head),mb=new TextEncoder().encode(JSON.stringify(canonical(manifest)));
 requireThat(mb.length<=LIMITS.manifestBytes,'Manifest too large');
 const chunks=[{kind:K.manifest,codec:C.gzip,alignment:16,logicalBytes:mb},{kind:K.binary,codec:C.gzip,alignment:16,logicalBytes:gb}];
 for(let i=0;i<info.n;i++){const b=media[i];requireThat(b?.textureId===i&&b.image instanceof Uint8Array&&b.image.length<=LIMITS.mediaChunkBytes,'Invalid media route');validateMediaEnvelope(b.image,manifest.size);chunks.push({kind:K.webp,codec:C.raw,alignment:16,logicalBytes:b.image});}
 requireThat(Array.isArray(meshes)&&meshes.length===(manifest.meshes?.length??0),'Missing expression meshes');
 for(let i=0;i<meshes.length;i++){decodeExpressionMesh(meshes[i],manifest.meshes[i]);chunks.push({kind:K.binary,codec:C.gzip,alignment:16,logicalBytes:meshes[i]});}
 if(info.lower){
  requireThat(lowerGrid?.faceAlpha instanceof Uint8Array&&lowerGrid.faceAlpha.length===info.lower.maskBytes&&Array.isArray(lowerGrid.media)&&lowerGrid.media.length===info.lower.frames,'Missing lower-grid masks or images');
  chunks.push({kind:K.binary,codec:C.gzip,alignment:16,logicalBytes:lowerGrid.faceAlpha});
  for(const b of lowerGrid.media){requireThat(b.image instanceof Uint8Array&&b.image.length<=LIMITS.mediaChunkBytes,'Invalid lower-grid image');validateMediaEnvelope(b.image,manifest.lowerGrid.size);chunks.push({kind:K.webp,codec:C.raw,alignment:16,logicalBytes:b.image});}
 }else requireThat(lowerGrid===undefined,'Unexpected lower-grid data');
 requireThat(chunks.reduce((s,c)=>s+c.logicalBytes.length,0)<=LIMITS.archiveBytes,'Logical bytes limit');
 const bytes=encodeContainer(chunks);requireThat(bytes.length<=LIMITS.archiveBytes,'Archive bytes limit');
 const c=parseQueenContainerV2(bytes);return {bytes,certificate:cert,sizes:{archive:bytes.length,manifest:c.chunks[0].storedByteLength,geometry:c.chunks[1].storedByteLength,media:c.chunks.slice(2,2+info.n).reduce((a,c)=>a+c.storedByteLength,0),expressionMeshes:info.lower?0:c.chunks.slice(2+info.n).reduce((a,c)=>a+c.storedByteLength,0),lowerGrid:info.lower?c.chunks.slice(2+info.n).reduce((a,c)=>a+c.storedByteLength,0):0,chunkCount:chunks.length}};
}
