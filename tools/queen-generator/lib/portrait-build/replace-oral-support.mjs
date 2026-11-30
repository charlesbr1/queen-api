import {createHash} from 'node:crypto';
import {parseQueenContainerV2,decodeQueenContainerChunkV2} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const need=(ok,message)=>{if(!ok)throw new RangeError(message);};

/** Replace one acquired support, keeping unrelated archive chunks byte-exact.
 * Native preparation and the standard oral encoder supply the descriptor and
 * encoding proof. This operation is not a visual acceptance of the result. */
export async function replaceOralSupport({archive,archiveSha256,descriptor,image,encoding}){
 need(hash(archive)===archiveSha256,'Source archive binding changed');
 await decodeRuntimePortrait(archive);
 const container=parseQueenContainerV2(archive),logical=await Promise.all(container.chunks.map(ch=>decodeQueenContainerChunkV2(ch)));
 const doc=JSON.parse(new TextDecoder().decode(logical[0]));
 const scene=doc.portrait.mouthBank.preparedMaterials,index=descriptor?.texture?.imageRef;
 const old=scene.observations.find(o=>o.texture.imageRef===index);
 need(old&&old.role==='support'&&descriptor.role==='support'&&old.plate===descriptor.plate&&JSON.stringify(old.viewPose)===JSON.stringify(descriptor.viewPose),'Replacement must preserve support role and pose');
 need(encoding?.encodedSha256===hash(image)&&encoding.bytes===image.length&&encoding.alphaExact===true&&encoding.resampled===false&&['webp90','lossless-webp'].includes(encoding.encoding),'Invalid standard oral encoding proof');
 need(encoding.size?.[0]===descriptor.texture.width&&encoding.size?.[1]===descriptor.texture.height,'Prepared dimensions differ from encoded support');
 // These masks refer to pixels of a particular acquisition, not just its ID.
 // Re-author them explicitly rather than silently retaining stale ownership.
 const sourceBound=[...(scene.anatomicalOwnership?.softExclusions??[]),...(scene.anatomicalOwnership?.lowerArcades??[]),...(scene.anatomicalOwnership?.cavityDomains??[]),...(scene.upperArcadeProjection?.contextPairs??[])];
 need(!sourceBound.some(row=>JSON.stringify(row).includes(JSON.stringify(old.id))),'Source-bound ownership needs a new reviewed preparation');
 const next=structuredClone(descriptor);next.texture.imageSha256=hash(image);
 scene.observations[scene.observations.indexOf(old)]=next;
 for(const view of scene.views)for(const plate of ['upper','lower'])if(view.support?.[plate]===old.id)view.support[plate]=next.id;
 const ref=doc.images.oral[index];need(ref&&Number.isInteger(ref.image),'Missing oral image chunk');
 const chunk=ref.image;ref.size=encoding.size.slice();
 const bytes=encodeContainer(container.chunks.map((ch,i)=>({kind:ch.kind,codec:ch.codec,alignment:ch.alignment,logicalBytes:i===0?new TextEncoder().encode(JSON.stringify(doc)):i===chunk?image:logical[i]})));
 await decodeRuntimePortrait(bytes);
 const result=parseQueenContainerV2(bytes);
 for(let i=1;i<logical.length;i++)if(i!==chunk)need(hash(await decodeQueenContainerChunkV2(result.chunks[i]))===hash(logical[i]),'Unrelated archive chunk changed');
 return {bytes,receipt:{schema:'queen.oral-support-replacement.v1',originalSha256:archiveSha256,sha256:hash(bytes),bytes:bytes.length,index,chunk,originalObservation:old.id,observation:next.id,sourceRgbSha256:next.sourceRgbSha256,evidenceSha256:next.evidenceSha256,imageSha256:hash(image),encoding:encoding.encoding,nonTargetChunksExact:true,visualAccepted:false}};
}
