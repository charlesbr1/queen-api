import {authenticateSeoRuntimeBank} from './seo-runtime-identity.mjs';
import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,readEncodedImageDimensions,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../nodal2d/container-v2.mjs';
import {LIMITS,need,validateManifest,validateDisk} from './schema.mjs';
import {compileRuntimeFeatures} from './runtime-features.mjs';
import {validateMediaRegions} from '../nodal2d/media-regions.mjs';
import {isPhotographicOralScene,validatePhotographicOralScene} from './photographic-oral-scene.mjs';
import {decodeObservedHead} from './observed-head-codec.mjs';
import {verifyObservedHeadBindings} from './observed-head-bindings.mjs';
import {compileObservedHeadFields} from './observed-head-fields.mjs';
import {compileObservedHeadPhotographs} from './observed-head-photographs.mjs';
import {validateOralOwnershipPrerequisites} from './observed-oral-ownership.mjs';
import {validateBodyFoundation,decodeBodyMask,isBodyCut} from '../../body/body-foundation.mjs';

// V5 adds at most 64 acquired oral crops, separately bounded to 64 MiB RGBA.
// Its measured partition curves are manifest data, never embedded pictures.
const SCENE_MANIFEST_LIMIT=8*1024*1024;
const littleEndian=new Uint8Array(Uint16Array.of(1).buffer)[0]===1;

export function validateSpeechRefinement(value){
 if(value===undefined)return;
 need(value&&Object.keys(value).length===(Object.hasOwn(value,'vowels')?3:2)&&
  Number.isFinite(value.spreadOpening)&&value.spreadOpening>=0&&value.spreadOpening<=.10&&
  Number.isFinite(value.labiodentalGain)&&value.labiodentalGain>=0&&value.labiodentalGain<=.5,
  'Invalid portrait speech refinement');
 if(Object.hasOwn(value,'vowels')){
  const v=value.vowels,limits={pucker:.14,roundedOpening:.20,roundedJaw:.10,spread:.20,stretch:.30};
  need(v&&Object.keys(v).length===Object.keys(limits).length&&
   Object.entries(limits).every(([key,max])=>Number.isFinite(v[key])&&v[key]>=0&&v[key]<=max),
   'Invalid portrait vowel refinement');
 }
 return value;
}

export function validateRuntimePhoto(bytes,size){
 const tag=i=>String.fromCharCode(...bytes.subarray(i,i+4));
 need(bytes.length>=20&&tag(0)==='RIFF'&&tag(8)==='WEBP','Expected static WebP');
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 need(v.getUint32(4,true)+8===bytes.length,'Truncated/extended WebP');
 let p=12;const tags=[];
 while(p<bytes.length){need(p+8<=bytes.length,'Truncated WebP chunk');const name=tag(p),n=v.getUint32(p+4,true);need(n>0&&p+8+n+(n&1)<=bytes.length,'Invalid WebP payload');tags.push(name);
  if(name==='VP8X')need(n===10&&(bytes[p+8]&~16)===0&&bytes.subarray(p+9,p+12).every(x=>x===0),'Only static WebP colour/alpha supported');
  p+=8+n+(n&1);
 }
 need(['VP8L','VP8 ','VP8X,ALPH,VP8 '].includes(tags.join(',')),'Unsupported WebP chunks');
 const d=readEncodedImageDimensions(bytes,'image/webp');need(d.width===size[0]&&d.height===size[1],'Image dimensions mismatch');return d;
}

/** Read the authenticated body resources without decoding the head. */
export async function readRuntimeBodyFoundation(doc, read, {validateOnly=false}={}) {
 const foundation=validateBodyFoundation(doc.body);
 need(foundation.portraitRgbSha256===doc.portrait?.sources?.[0]?.rgbSha256,'Body foundation belongs to another portrait');
 const images=Object.fromEntries(await Promise.all(Object.entries(foundation.images).map(async ([name,p])=>{
  const [,,w,h]=p.rect;
  if(isBodyCut(name)){
   const data=await read(p.chunk,K.binary,w*h*12);
   return [name,{pixels:decodeBodyMask(data,w,h,{validateOnly}),rect:p.rect}];
  }
  const bytes=await read(p.chunk,K.webp,4*1024*1024);
  validateRuntimePhoto(bytes,[w,h]);
  return [name,{bytes,rect:p.rect}];
 })));
 return {manifest:foundation,images};
}

/** Flat playback contract. V6 adds only cropped observed corrections and their
 * bounded reference maps; never an embedded archive or expression fitting mesh. */
export async function decodeRuntimePortrait(input,options){
 need(input instanceof ArrayBuffer||ArrayBuffer.isView(input),'Expected portrait archive bytes');
 need(input.byteLength<=LIMITS.archive,'Portrait archive resource limit');
 const view=input instanceof ArrayBuffer?new Uint8Array(input):new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
 return decodePortrait(Uint8Array.from(view),options);
}

function sameBytes(a,b){
 if(!b||a.byteLength!==b.byteLength)return false;
 const x=new Uint8Array(a.buffer,a.byteOffset,a.byteLength),y=new Uint8Array(b.buffer,b.byteOffset,b.byteLength);
 for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;
 return true;
}

/** The portrait loader owns these bytes for the entire prepared portrait. */
export function decodeOwnedRuntimePortrait(bytes,options){
 return decodePortrait(bytes,options,true);
}

async function decodePortrait(bytes,{signal,onObservedBindings,onMaterials,previousGeometry,imageDigests,headOnly=false,validateGeometry}={},owned=false){
 need(bytes instanceof Uint8Array&&bytes.byteLength<=LIMITS.archive,'Portrait archive resource limit');
 const c=parseQueenContainerV2(bytes);need(c.chunks.length>=10&&c.chunks.length<=187&&c.totalLogicalByteLength<=LIMITS.archive,'Portrait chunk resource limit');
 await verifyQueenContainerDirectoryV2(c,signal);
 const claimed=new Set(),cache=new Map();
 const hash=id=>Array.from(c.chunks[id].logicalSha256,v=>v.toString(16).padStart(2,'0')).join('');
 async function read(id,kind,limit,exact){
  const chunk=c.chunks[id];need(Number.isInteger(id)&&chunk&&chunk.kind===kind&&chunk.logicalByteLength<=limit&&(exact===undefined||chunk.logicalByteLength===exact),'Invalid portrait chunk reference');
  if(kind===K.webp)need(chunk.codec===C.raw,'WebP must use raw container storage');
  claimed.add(id);
  if(!cache.has(id)){
   const decoded=decodeQueenContainerChunkV2(chunk,signal);
   // Only private runtime snapshots can reuse a digest after this check.
   cache.set(id,owned&&imageDigests&&kind===K.webp?decoded.then(image=>{
    imageDigests.set(image,hash(id));
    return image;
   }):decoded);
  }
  return cache.get(id);
 }
 const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await read(0,K.manifest,SCENE_MANIFEST_LIMIT)));
 const headVersion=doc?.version===7?doc.headVersion:doc?.version,hasBody=doc?.version===7;
 const rootKeys=['features','geometry','images','masks','portrait','schema','version',...(headVersion===6?['observedHead']:[]),...(hasBody?['headVersion','body']:[]),...['speechRoundingGain','speechRefinement'].filter(key=>Object.hasOwn(doc??{},key))];
 need(doc&&Object.keys(doc).sort().join(',')===rootKeys.sort().join(',')&&doc.schema==='queen.portrait.runtime'&&[5,6,7].includes(doc.version)&&[5,6].includes(headVersion),'Unsupported final portrait contract');
 const speechRoundingGain=doc.speechRoundingGain??0;
 need(Number.isFinite(speechRoundingGain)&&speechRoundingGain>=0&&speechRoundingGain<=.5&&doc.speechRoundingGain!==null,'Invalid portrait speech rounding gain');
 const speechRefinement=validateSpeechRefinement(doc.speechRefinement);
 const extraChunks=hasBody?Object.keys(validateBodyFoundation(doc.body).images).length:0;
 need(c.chunks.length<=176+extraChunks,'Portrait chunk resource limit');
 if(headVersion===5)need(c.chunks.length<=136+(doc.portrait?.mouthBank?.commissuralTissue?.kind==='observed-commissural-tissue-v2'?23:doc.portrait?.mouthBank?.commissuralTissue?15:0)+extraChunks,'Portrait chunk resource limit');
 const m=doc.portrait;need(Number.isInteger(m?.vertices)&&m.vertices>=4&&m.vertices<=LIMITS.vertices,'Invalid runtime vertex count');
 need(m.version===5&&m.motionRig?.surfaceDepth&&m.mouthBank?.version===2&&isPhotographicOralScene(m.mouthBank.preparedMaterials)&&m.mouthBank.upperLipLift?.kind==='measured-upper-lip-lift-v1'&&!m.nativeMouth&&!m.forelock&&m.hairAppearance&&m.faceAppearance&&m.hairVolume?.rimBlend&&m.hairVolume?.fiberRegistration,'Incomplete final portrait');
 validatePhotographicOralScene(m.mouthBank.preparedMaterials);
 need(m.mouthBank.preparedMaterials.baseRgbSha256===m.sources?.[0]?.rgbSha256,'Oral scene belongs to another portrait');
 validateOralOwnershipPrerequisites(m.mouthBank);
 const commissural=!!m.mouthBank.commissuralTissue;
 const angularMatte=m.hairVolume.angularMatte;
 need(Object.keys(doc.geometry).sort().join(',')==='basis,depthCount,depthIndices,depthOffsets,fiber,hairDepth,indices,landmarks,reference'&&Object.keys(doc.images).sort().join(',')===((commissural?'commissural,':'')+'expressions,face,hair,mouth,oral,portrait,volume')&&Object.keys(doc.masks).sort().join(',')===(angularMatte?'angularMatte,fiber,rim':'fiber,rim'),'Unknown runtime payload');
 async function array(id,count,Type){
  const width=Type.BYTES_PER_ELEMENT,raw=await read(id,K.binary,count*width,count*width),values=new Type(count);
  const output=littleEndian?new Uint8Array(values.buffer):new Uint8Array(raw.length);
  for(let lane=0;lane<width;lane++)for(let i=0;i<count;i++)output[i*width+lane]=raw[lane*count+i];
  if(!littleEndian){
   const view=new DataView(output.buffer),get=Type===Float64Array?'getFloat64':Type===Float32Array?'getFloat32':Type===Uint16Array?'getUint16':'getUint32';
   for(let i=0;i<count;i++)values[i]=view[get](i*width,true);
  }
  need(values.every(Number.isFinite),'Nonfinite runtime geometry');return values;
 }
 need(!Object.hasOwn(m.motionRig,'landmarks')&&!Object.hasOwn(m.motionRig.surfaceDepth,'entries')&&!Object.hasOwn(m.hairVolume,'depthOffsets'),'Duplicate runtime numeric data');
 const count=doc.geometry.depthCount;need(Number.isInteger(count)&&count>0&&count<=m.vertices,'Invalid runtime depth count');
 const [depthIndices,depthOffsets,landmarks,hairDepth]=await Promise.all([
  array(doc.geometry.depthIndices,count,Uint32Array),array(doc.geometry.depthOffsets,count,Float64Array),
  array(doc.geometry.landmarks,478*3,Float64Array),array(doc.geometry.hairDepth,m.vertices,Float64Array),
 ]);
 m.motionRig.surfaceDepth.entries=Array.from(depthIndices,(index,i)=>[index,depthOffsets[i]]);
 m.motionRig.landmarks=Array.from({length:478},(_,i)=>Array.from(landmarks.subarray(i*3,i*3+3)));
 m.hairVolume.depthOffsets=Array.from(hairDepth);
 const info=validateManifest(m),n=m.vertices;
 const [reference,indices,surfaceBasis]=await Promise.all([
  array(doc.geometry.reference,n*2,Float32Array),array(doc.geometry.indices,m.triangles*3,Uint32Array),array(doc.geometry.basis,n*3,Float64Array),
 ]);
 need(reference.every(v=>v>=0&&v<=1)&&surfaceBasis.every(v=>Math.abs(v)<=2),'Unsafe runtime geometry');
 const reuseGeometry=owned&&previousGeometry&&sameBytes(reference,previousGeometry.reference)&&sameBytes(indices,previousGeometry.indices);
 if(!reuseGeometry){
  if(validateGeometry)await validateGeometry(reference,indices,n,signal);
  else validateDisk(reference,indices,n);
 }
 const geometry=reuseGeometry?{reference:previousGeometry.reference,indices:previousGeometry.indices,surfaceBasis}:{reference,indices,surfaceBasis};
 async function photos(ids,count,size){need(Array.isArray(ids)&&ids.length===count,'Runtime image count mismatch');return Promise.all(ids.map(async(id,textureId)=>{const image=await read(id,K.webp,8*1024*1024);validateRuntimePhoto(image,size);return {textureId,image};}));}
 async function regionalPhotos(entries,count,size){
  need(Array.isArray(entries)&&entries.length===count,'Runtime image count mismatch');
  return Promise.all(entries.map(async(entry,textureId)=>{
   need(entry&&Object.keys(entry).sort().join(',')==='image,regions,size','Unknown regional image fields');
   const region=validateMediaRegions(entry.size,entry.regions,size),image=await read(entry.image,K.webp,8*1024*1024);
   validateRuntimePhoto(image,region.size);return {textureId,image,...region};
  }));
 }
 async function oralPhotos(){
  const observations=m.mouthBank.preparedMaterials.observations;
  need(Array.isArray(doc.images.oral)&&doc.images.oral.length===observations.length,'Oral scene image count mismatch');
  let pixels=0;for(const o of observations)pixels+=o.texture.width*o.texture.height;
  need(pixels*4<=64*1024*1024,'Oral scene decoded pixel resource limit');
  return Promise.all(doc.images.oral.map(async(entry,textureId)=>{
   const t=observations[textureId].texture;
   need(entry&&Object.keys(entry).sort().join(',')==='image,size'&&Array.isArray(entry.size)&&entry.size.length===2&&entry.size[0]===t.width&&entry.size[1]===t.height,'Oral scene image dimensions mismatch');
   const image=await read(entry.image,K.webp,8*1024*1024);validateRuntimePhoto(image,entry.size);
   return {textureId,image,size:entry.size.slice()};
  }));
 }
 const [media,expressionMedia,tiles,commissuralMedia,oralMedia,hair,face,volume,rim,fiber,fields]=await Promise.all([
  photos([doc.images.portrait],1,m.size),
  regionalPhotos(doc.images.expressions,2,m.size),
  regionalPhotos(doc.images.mouth,info.mouthBankTiles,[256,256]),
  commissural?photos(doc.images.commissural,m.mouthBank.commissuralTissue.textures.length,[256,256]):undefined,
  oralPhotos(),photos(doc.images.hair,2,m.size),photos(doc.images.face,2,m.size),photos(doc.images.volume,2,m.size),
  read(doc.masks.rim,K.binary,768*768,768*768),read(doc.masks.fiber,K.binary,768*768*2,768*768*2),
  array(doc.geometry.fiber,n*8,Float32Array),
 ]);
 need(fields.every(v=>Math.abs(v)<=.18),'Invalid fiber displacements');
 const rig={manifest:{size:m.size},media:expressionMedia,plan:compileRuntimeFeatures(doc.features,m.calibration)};
 const mouthBank={tiles,oralMedia,...(commissural?{commissuralMedia}:{})};
 const hairAppearance={media:hair},faceAppearance={media:face},hairVolume={media:volume,rim:{pixels:rim},fiber:{pixels:fiber,fields}};
 if(angularMatte){
  need(hash(doc.masks.angularMatte)===angularMatte.imageSha256,'Angular hair matte lineage mismatch');
  hairVolume.angularMatte={pixels:await read(doc.masks.angularMatte,K.binary,768*768*2,768*768*2)};
 }
 const mouthImageId=i=>doc.images.mouth[i].image;
 if(m.mouthBank.labialAttachment)need(hash(mouthImageId(m.mouthBank.labialAttachment.textureId))===m.mouthBank.labialAttachment.imageSha256,'Attachment image lineage mismatch');
 let tile=0;for(const anchor of m.mouthBank.anchors)for(const node of anchor.nodes)need(hash(mouthImageId(tile++))===node.imageSha256,'Mouth image lineage mismatch');
 for(const [i,o]of m.mouthBank.preparedMaterials.observations.entries())need(hash(doc.images.oral[i].image)===o.texture.imageSha256,'Oral scene image lineage mismatch');
 if(commissural)for(const [i,t]of m.mouthBank.commissuralTissue.textures.entries())need(hash(doc.images.commissural[i])===t.imageSha256,'Commissural image lineage mismatch');
 for(const [key,group]of [['hairAppearance','hair'],['faceAppearance','face'],['hairVolume','volume']])for(const [i,view]of m[key].views.entries())need(hash(doc.images[group][i])===view.imageSha256,'Material lineage mismatch');
 need(hash(doc.masks.rim)===m.hairVolume.rimBlend.imageSha256&&hash(doc.masks.fiber)===m.hairVolume.fiberRegistration.imageSha256&&hash(doc.geometry.fiber)===m.hairVolume.fiberRegistration.fieldSha256,'Hair data lineage mismatch');
 const decoded={manifest:m,geometry,media,rig,mouthBank,hairAppearance,faceAppearance,hairVolume,speechRoundingGain,speechRefinement,hasObservedHead:headVersion===6,productionAccepted:false,stats:{archiveBytes:bytes.length,payloads:c.chunks.length}};
 // The images and their material bindings are already authenticated. Start
 // bounded CPU decoding while the independent head and body checks finish.
 onMaterials?.(decoded);
 let observedFields;
 async function observedCorrection(){
  if(headVersion!==6)return undefined;
  decoded.observedHead=await decodeObservedHead(doc.observedHead,{vertexCount:n,chartSize:m.size,array,binary:(id,size)=>read(id,K.binary,size,size)});
  // read() has already verified these material bytes against their chunk
  // digests. Reuse those digests for the independent observed-head binding.
  let digests;
  if(owned){
   digests=new Map([[media[0].image,hash(doc.images.portrait)],
    [rim,hash(doc.masks.rim)],[fiber,hash(doc.masks.fiber)]]);
   for(const [entries,ids] of [[hair,doc.images.hair],[face,doc.images.face],[volume,doc.images.volume]])
    for(const [i,entry] of entries.entries())digests.set(entry.image,hash(ids[i]));
  }
  const verified=await verifyObservedHeadBindings(decoded,undefined,digests);
  observedFields=compileObservedHeadFields(decoded.observedHead.fields,n,verified.geometryBindings);
  compileObservedHeadPhotographs(decoded.observedHead.photographs,{expectedBindings:verified.geometryBindings,fieldsSha256:verified.fieldsSha256,materialSha256:verified.materialSha256,nodeCount:decoded.observedHead.fields.nodes.length,nodeSupports:decoded.observedHead.fields.nodes.map(n=>n.support),chartSize:m.size});
  return verified;
 }
 const [observedBindings,foundation]=await Promise.all([
  observedCorrection(),hasBody?readRuntimeBodyFoundation(doc,read,{validateOnly:headOnly}):undefined,
 ]);
 if(foundation?.manifest.neckSkinContact)decoded.neckSkinContact=foundation.manifest.neckSkinContact;
 if(hasBody&&!headOnly)decoded.bodyFoundation=foundation;
 need(claimed.size===c.chunks.length,'Unclaimed portrait payload');
 await authenticateSeoRuntimeBank(bytes,m.mouthBank);
 if(observedBindings)onObservedBindings?.(observedBindings,observedFields);
 return decoded;
}
