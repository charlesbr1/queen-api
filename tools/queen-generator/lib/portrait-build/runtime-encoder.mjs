import {isPreparedOralMaterial} from '../../../../packages/queen-client/src/head/stable-appearance/prepared-oral-material.mjs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../nodal2d/container-v2.mjs';
import {compileLocalFeatures} from '../nodal2d/authoring-features.mjs';
import {fitSurfaceBasis} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {validateManifest,validateGeometry,need} from '../stable-appearance/schema.mjs';
import {validateMediaRegions} from '../../../../packages/queen-client/src/head/nodal2d/media-regions.mjs';
import {isPhotographicOralScene,validatePhotographicOralScene} from '../../../../packages/queen-client/src/head/stable-appearance/photographic-oral-scene.mjs';
import {encodeObservedHead} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-codec.mjs';
import {verifyObservedHeadBindings} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-bindings.mjs';
import {compileObservedHeadFields} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-fields.mjs';
import {compileObservedHeadPhotographs} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-photographs.mjs';
import {encodeBodyFoundation} from '../body-junction/foundation.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const littleEndian=a=>{const b=new Uint8Array(a.length*a.BYTES_PER_ELEMENT),v=new DataView(b.buffer),setter=a instanceof Float64Array?'setFloat64':a instanceof Float32Array?'setFloat32':a instanceof Uint16Array?'setUint16':'setUint32';a.forEach((x,i)=>v[setter](i*a.BYTES_PER_ELEMENT,x,true));const shuffled=new Uint8Array(b.length);for(let lane=0;lane<a.BYTES_PER_ELEMENT;lane++)for(let i=0;i<a.length;i++)shuffled[lane*a.length+i]=b[i*a.BYTES_PER_ELEMENT+lane];return shuffled;};

/** The compiler boundary drops authoring-only photographs, meshes and masks.
 * Image policy is supplied once by the native builder; all remaining photos
 * share it. Numeric masks never pass through a lossy colour codec.
 * Store the observed open/closed eye images and contours; the shared client
 * owns their progressive skin/lash blend. No shader tuning is baked here.
 * Decoding proves format validity, not visual acceptance of a new portrait. */
export async function encodeRuntimePortrait(d,{images,bodyFoundation,speechProfile}){
 validateManifest(d.manifest);validateGeometry(d.manifest,d.geometry);
 need(d.manifest.version===5&&d.manifest.motionRig?.surfaceDepth&&!d.nativeMouth&&!d.forelock,'Only the final shared-surface recipe can be compiled');
 need(d.manifest.mouthBank?.upperLipLift?.kind==='measured-upper-lip-lift-v1','Measured upper lip lift required before runtime encoding');
 need(isPreparedOralMaterial(images.oralMaterial),'Prepared oral materials required before runtime encoding');
 const m=structuredClone(d.manifest),local=compileLocalFeatures(d.rig),routes=['jawOpen','blink'].map(c=>local.routes.get('0:'+c));
 m.mouthBank.preparedMaterials=structuredClone(images.oralMaterial);
 const scene=isPhotographicOralScene(images.oralMaterial);
 if(scene){validatePhotographicOralScene(m.mouthBank.preparedMaterials);need(m.mouthBank.preparedMaterials.baseRgbSha256===m.sources[0].rgbSha256,'Oral scene belongs to another portrait');}
 else need(!images.oral,'Independent oral images require the photographic scene contract');
 const chunks=[null],dedup=new Map();
 function add(bytes,kind=K.binary){
  const key=kind+':'+hash(bytes);if(dedup.has(key))return dedup.get(key);
  let codec=C.raw;
  // WebP is already compressed: the former gzip trial was always discarded.
  if(kind!==K.webp){const compressed=gzipSync(bytes);if(compressed.length<bytes.length&&bytes.length<=128*compressed.length)codec=C.gzip;}
  const id=chunks.length;chunks.push({kind,codec,alignment:16,logicalBytes:bytes});dedup.set(key,id);return id;
 }
 const features=routes.map(r=>r.features.map(f=>({frames:f.frames.map(fr=>Array.from(fr)),points:f.points.map(p=>p.map(v=>Array.from(v)))})));
 const basis=fitSurfaceBasis(m,d.geometry).basis;
 const geometry={reference:add(littleEndian(d.geometry.reference)),basis:add(littleEndian(basis)),indices:add(littleEndian(d.geometry.indices)),fiber:add(littleEndian(d.hairVolume.fiber.fields))};
 const photo=(key)=>{need(images[key]?.image instanceof Uint8Array,'Missing encoded photo: '+key);return add(images[key].image,K.webp);};
 const depthEntries=m.motionRig.surfaceDepth.entries;
 geometry.depthCount=depthEntries.length;geometry.depthIndices=add(littleEndian(Uint32Array.from(depthEntries,e=>e[0])));geometry.depthOffsets=add(littleEndian(Float64Array.from(depthEntries,e=>e[1])));
 geometry.hairDepth=add(littleEndian(Float64Array.from(m.hairVolume.depthOffsets)));geometry.landmarks=add(littleEndian(Float64Array.from(m.motionRig.landmarks.flat())));
 delete m.motionRig.surfaceDepth.entries;delete m.hairVolume.depthOffsets;delete m.motionRig.landmarks;
 const imageRefs={portrait:photo('portrait'),expressions:['expression-0','expression-2'].map(photo),mouth:d.mouthBank.tiles.map((_,i)=>photo('mouth-'+i)),hair:[0,1].map(i=>photo('hair-'+i)),face:[0,1].map(i=>photo('face-'+i)),volume:[0,1].map(i=>photo('volume-'+i))};
 if(m.mouthBank.commissuralTissue){
  need(scene&&Array.isArray(images.commissural)&&images.commissural.length===m.mouthBank.commissuralTissue.textures.length,'Complete declared commissural image bank required');
  imageRefs.commissural=images.commissural.map((input,i)=>{
   need(input?.image instanceof Uint8Array&&JSON.stringify(input.size)==='[256,256]'&&hash(input.image)===m.mouthBank.commissuralTissue.textures[i].imageSha256,'Commissural prepared image binding differs');
   return add(input.image,K.webp);
  });
 }else need(!images.commissural,'Undeclared exterior tissue images');
 need(!d.observedHead||scene,'Observed head corrections require the photographic oral contract');
 const version=d.observedHead?6:scene?5:['expression-0','expression-2'].some(key=>images[key].regions)?4:3;
 if(version>=4)imageRefs.expressions=['expression-0','expression-2'].map((key,i)=>({image:imageRefs.expressions[i],
  ...validateMediaRegions(images[key].size??m.size,images[key].regions??[{source:[0,0,...m.size],destination:[0,0]}],m.size)}));
 if(scene){
  imageRefs.mouth=imageRefs.mouth.map((image,i)=>{const input=images['mouth-'+i];return {image,...validateMediaRegions(input.size??[256,256],input.regions??[{source:[0,0,256,256],destination:[0,0]}],[256,256])};});
  need(Array.isArray(images.oral)&&images.oral.length===m.mouthBank.preparedMaterials.observations.length,'Oral scene image count mismatch');
  imageRefs.oral=images.oral.map((input,i)=>{
   const t=m.mouthBank.preparedMaterials.observations[i].texture;
   need(input?.image instanceof Uint8Array&&Array.isArray(input.size)&&input.size.length===2&&input.size[0]===t.width&&input.size[1]===t.height,'Oral scene image dimensions mismatch');
   t.imageSha256=hash(input.image);return {image:add(input.image,K.webp),size:input.size.slice()};
  });
 }
 let i=0;for(const anchor of m.mouthBank.anchors)for(const node of anchor.nodes)node.imageSha256=hash(images['mouth-'+i++].image);
 if(m.mouthBank.labialAttachment)m.mouthBank.labialAttachment.imageSha256=hash(images['mouth-'+m.mouthBank.labialAttachment.textureId].image);
 for(const [key,group]of [['hairAppearance','hair'],['faceAppearance','face'],['hairVolume','volume']])for(const [i,v]of m[key].views.entries())v.imageSha256=hash(images[group+'-'+i].image);
 const masks={rim:add(images.rim.pixels),fiber:add(images.fiber.pixels)};
 if(m.hairVolume.angularMatte){
  const {pixels}=d.hairVolume.angularMatte;
  need(pixels instanceof Uint8Array&&pixels.length===768*768*2&&
   hash(pixels)===m.hairVolume.angularMatte.imageSha256,'Invalid prepared angular hair matte');
  masks.angularMatte=add(pixels);
 }
 m.hairVolume.rimBlend.imageSha256=hash(images.rim.pixels);m.hairVolume.fiberRegistration.imageSha256=hash(images.fiber.pixels);
 m.hairVolume.fiberRegistration.fieldSha256=hash(littleEndian(d.hairVolume.fiber.fields));
 const doc={schema:'queen.portrait.runtime',version,portrait:m,features,geometry,images:imageRefs,masks};
 if(speechProfile){
  doc.speechRoundingGain=speechProfile.speechRoundingGain;
  doc.speechRefinement=speechProfile.speechRefinement;
 }
 if(d.observedHead){
  // Bind final encoded photos, resolved material descriptors and final basis,
  // before writing the corrections. No completed portrait is an ingredient.
  const bindingManifest=structuredClone(m);
  bindingManifest.motionRig.surfaceDepth.entries=depthEntries;
  bindingManifest.motionRig.landmarks=d.manifest.motionRig.landmarks;
  bindingManifest.hairVolume.depthOffsets=d.manifest.hairVolume.depthOffsets;
  const entries=group=>[0,1].map(textureId=>({...images[group+'-'+textureId],textureId}));
  const bound={manifest:bindingManifest,geometry:{reference:d.geometry.reference,indices:d.geometry.indices,surfaceBasis:basis},media:[{...images.portrait,textureId:0}],
   hairAppearance:{media:entries('hair')},faceAppearance:{media:entries('face')},hairVolume:{media:entries('volume'),rim:{pixels:images.rim.pixels},fiber:{pixels:images.fiber.pixels,fields:d.hairVolume.fiber.fields}},observedHead:d.observedHead};
  const verified=await verifyObservedHeadBindings(bound);
  compileObservedHeadFields(d.observedHead.fields,m.vertices,verified.geometryBindings);
  compileObservedHeadPhotographs(d.observedHead.photographs,{expectedBindings:verified.geometryBindings,fieldsSha256:verified.fieldsSha256,materialSha256:verified.materialSha256,nodeCount:d.observedHead.fields.nodes.length,nodeSupports:d.observedHead.fields.nodes.map(n=>n.support),chartSize:m.size});
  doc.observedHead=encodeObservedHead(d.observedHead,{vertexCount:m.vertices,add,encodeArray:littleEndian});
 }
 if(bodyFoundation){need(bodyFoundation.manifest.portraitRgbSha256===m.sources[0].rgbSha256,'Body foundation belongs to another portrait');doc.headVersion=version;doc.version=7;doc.body=encodeBodyFoundation(bodyFoundation,add);}
 const mb=new TextEncoder().encode(JSON.stringify(doc));chunks[0]={kind:K.manifest,codec:C.gzip,alignment:16,logicalBytes:mb};
 const bytes=encodeContainer(chunks),decoded=await decodeRuntimePortrait(bytes);
 return {bytes,format:`queen.portrait.runtime.v${doc.version}`,stats:decoded.stats,inventory:{chunks:chunks.length,...(m.mouthBank.commissuralTissue?{commissuralImages:m.mouthBank.commissuralTissue.textures.length,commissuralDecodedBytes:m.mouthBank.commissuralTissue.textures.length*256*256*4}:{}),photos:new Set(Object.values(imageRefs).flat().map(v=>typeof v==='object'?v.image:v)).size,observedHeadCrops:d.observedHead?.photographs.patches.length??0,observedHeadCropBytes:d.observedHead?.photographs.patches.reduce((n,p)=>n+p.pixels.byteLength,0)??0,nestedArchives:0,authoringOnlyPhotos:0,unclaimedChunks:0}};
}

export function runtimeImageInputs(d){
 const local=compileLocalFeatures(d.rig),nodes=[[0,0],[2,local.routes.get('0:blink').node]];
 return {portrait:d.media[0],...Object.fromEntries(nodes.map(([i,node])=>['expression-'+i,d.rig.media[node]])),...Object.fromEntries(d.mouthBank.tiles.map((tile,i)=>['mouth-'+i,tile])),...Object.fromEntries(['hair','face','volume'].flatMap((key,i)=>d[['hairAppearance','faceAppearance','hairVolume'][i]].media.map((p,j)=>[key+'-'+j,p]))),rim:d.hairVolume.rim,fiber:d.hairVolume.fiber};
}
