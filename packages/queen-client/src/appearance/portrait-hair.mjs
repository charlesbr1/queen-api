import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../head/nodal2d/container-v2.mjs';
import {validateRuntimePhoto} from '../head/stable-appearance/runtime-codec.mjs';
import {validateManifest} from '../head/stable-appearance/schema.mjs';
import {decodeObservedHead} from '../head/stable-appearance/observed-head-codec.mjs';
import {compileObservedHeadFields} from '../head/stable-appearance/observed-head-fields.mjs';
import {defaultObservedHeadOptions,deriveObservedHeadBindings,observedHeadDataDigest} from '../head/stable-appearance/observed-head-bindings.mjs';
import {styleSha256} from './portrait-style.mjs';
import {validateNeckSkinContact} from '../body/neck-skin-contact.mjs';

export const HAIR_LIMITS=Object.freeze({bytes:16*1024*1024,chunks:64,vertices:65535,manifest:64*1024});
const need=(v,m)=>{if(!v)throw new RangeError('Queen hair: '+m);};
const exact=(o,keys)=>need(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(','),'unknown manifest fields');
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const groups={portrait:1,expressions:2,hair:2,face:2,volume:2};
export function hairMaterial(d,group,index){return group==='portrait'?d.media[index]:group==='expressions'?d.rig.media[index]:d[{hair:'hairAppearance',face:'faceAppearance',volume:'hairVolume'}[group]]?.media[index];}
export function validateHairManifest(m){
 const hasNeckContact=m!=null&&Object.hasOwn(m,'neckSkinContact');
 exact(m,['schema','version','category','id','name','reviewState','baseSha256','vertexCount','provenance','photos','masks','surface','fiber','thickness','volume',...(m?.version===2?['observedHead']:[]),...(hasNeckContact?['neckSkinContact']:[])]);
 need(m.schema==='queen.appearance.hair'&&[1,2].includes(m.version)&&m.category==='hair','unsupported format');
 if(hasNeckContact)validateNeckSkinContact(m.neckSkinContact);
 if(m.version===2)need(m.observedHead?.photographs?.kind==='observed-head-no-photographs-v1','a haircut can carry geometry-only rotation corrections');
 need(typeof m.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,95}$/.test(m.id),'invalid id');
 need(typeof m.name==='string'&&m.name.length>0&&m.name.length<=160&&['draft','approved'].includes(m.reviewState),'invalid name or review state');
 need(digest(m.baseSha256)&&Number.isInteger(m.vertexCount)&&m.vertexCount>=4&&m.vertexCount<=HAIR_LIMITS.vertices,'invalid base binding');
 exact(m.provenance,['recipeSha256','referenceSha256','reviewSha256']);need(Object.values(m.provenance).every(digest),'invalid provenance');
 need(Array.isArray(m.photos)&&m.photos.length>=2&&m.photos.length<=9,'invalid photo count');const targets=new Set();
 for(const p of m.photos){exact(p,['group','index','parts','imageSha256','baseImageSha256','size']);need(Object.hasOwn(groups,p.group)&&Number.isInteger(p.index)&&p.index>=0&&p.index<groups[p.group],'invalid photo target');need(Array.isArray(p.parts)&&p.parts.length>0&&p.parts.length<=16&&p.parts.every(v=>Number.isInteger(v)&&v>0)&&digest(p.imageSha256)&&digest(p.baseImageSha256),'invalid photo binding');need(Array.isArray(p.size)&&p.size.length===2&&p.size.every(v=>Number.isInteger(v)&&v>0&&v<=768),'invalid photo size');const key=p.group+':'+p.index;need(!targets.has(key),'duplicate photo target');targets.add(key);}
 const front=m.photos.find(p=>p.group==='portrait'),neutral=m.photos.find(p=>p.group==='expressions'&&p.index===0);
 need(front&&neutral&&front.imageSha256===neutral.imageSha256&&JSON.stringify(front.parts)===JSON.stringify(neutral.parts)&&JSON.stringify(front.size)==='[768,768]'&&JSON.stringify(neutral.size)==='[768,768]','one shared frontal master required');
 need(Array.isArray(m.masks)&&m.masks.length<=2,'invalid mask count');const masks=new Set();
 for(const p of m.masks){exact(p,['name','chunk','channels','pixelSha256']);need(['rim','fiber'].includes(p.name)&&p.channels===(p.name==='rim'?1:2)&&Number.isInteger(p.chunk)&&p.chunk>0&&digest(p.pixelSha256)&&!masks.has(p.name),'invalid mask');masks.add(p.name);}
 for(const[key,components]of[['surface',3],['fiber',8],['thickness',1]]){
  const f=m[key];if(f===null)continue;exact(f,['encoding','count','components','scales','indices','values']);
  need(f.encoding==='sparse-i16-v1'&&f.components===components&&Number.isInteger(f.count)&&f.count>0&&f.count<=m.vertexCount,'invalid correction count');
  need(Array.isArray(f.scales)&&f.scales.length===components&&f.scales.every(v=>Number.isFinite(v)&&v>0&&v<=2/32767),'invalid correction scales');
  need(Number.isInteger(f.indices)&&f.indices>0&&Number.isInteger(f.values)&&f.values>0&&f.indices!==f.values,'invalid correction chunks');
 }
 exact(m.volume,['terminalCaps','upperCapClosure']);need(m.volume.terminalCaps===null||(Array.isArray(m.volume.terminalCaps)&&m.volume.terminalCaps.length>0&&m.volume.terminalCaps.length<=2),'invalid cap metadata');need(m.volume.upperCapClosure===null||m.volume.upperCapClosure===true,'invalid upper cap metadata');
 return m;
}
export function decodeHairArray(raw,count,Type){
 need(raw.length===count*Type.BYTES_PER_ELEMENT,'numeric payload size');const bytes=new Uint8Array(raw.length),size=Type.BYTES_PER_ELEMENT;
 for(let lane=0;lane<size;lane++)for(let i=0;i<count;i++)bytes[i*size+lane]=raw[lane*count+i];
 const view=new DataView(bytes.buffer),out=new Type(count),get=Type===Int16Array?'getInt16':Type===Float32Array?'getFloat32':Type===Uint16Array?'getUint16':'getUint32';for(let i=0;i<count;i++)out[i]=view[get](i*size,true);return out;
}
export function encodeHairArray(array){
 const size=array.BYTES_PER_ELEMENT,raw=new Uint8Array(array.length*size),view=new DataView(raw.buffer),set=array instanceof Float32Array?'setFloat32':array instanceof Float64Array?'setFloat64':array instanceof Int16Array?'setInt16':array instanceof Uint16Array?'setUint16':'setUint32';
 array.forEach((v,i)=>view[set](i*size,v,true));const out=new Uint8Array(raw.length);for(let lane=0;lane<size;lane++)for(let i=0;i<array.length;i++)out[lane*array.length+i]=raw[i*size+lane];return out;
}
function losslessWebP(bytes){let lossless=false,lossy=false;const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);for(let i=12;i+8<=bytes.length;){const name=String.fromCharCode(...bytes.subarray(i,i+4)),size=view.getUint32(i+4,true);need(i+8+size<=bytes.length,'invalid mask RIFF');lossless||=name==='VP8L';lossy||=name==='VP8 ';i+=8+size+(size%2);}return lossless&&!lossy;}
export async function decodePortraitHair(input,{signal}={}){
 need((input instanceof ArrayBuffer||ArrayBuffer.isView(input))&&input.byteLength>0&&input.byteLength<=HAIR_LIMITS.bytes,'file size limit');
 const bytes=input instanceof ArrayBuffer?new Uint8Array(input.slice(0)):new Uint8Array(input.buffer,input.byteOffset,input.byteLength).slice(),c=parseQueenContainerV2(bytes);
 need(c.chunks.length>=2&&c.chunks.length<=HAIR_LIMITS.chunks&&c.totalLogicalByteLength<=64*1024*1024,'chunk count or logical budget');await verifyQueenContainerDirectoryV2(c,signal);
 need(c.chunks[0].kind===K.manifest&&c.chunks[0].logicalByteLength<=HAIR_LIMITS.manifest,'manifest size');
 const manifest=validateHairManifest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(c.chunks[0],signal)))),claimed=new Set([0]),cache=new Map();
 async function read(id,kind,size){signal?.throwIfAborted();const ch=c.chunks[id];need(ch?.kind===kind&&(kind!==K.webp||ch.codec===C.raw)&&(size===undefined?ch.logicalByteLength<=4*1024*1024:ch.logicalByteLength===size),'invalid payload');claimed.add(id);if(!cache.has(id))cache.set(id,decodeQueenContainerChunkV2(ch,signal));return cache.get(id);}
 const photos=[],assembled=new Map();for(const p of manifest.photos){
  const parts=await Promise.all(p.parts.map(id=>read(id,K.binary))),length=parts.reduce((sum,b)=>sum+b.length,0);need(length<=4*1024*1024,'assembled photo size');
  const key=p.parts.join(',');let image=assembled.get(key);if(!image){image=new Uint8Array(length);let offset=0;for(const part of parts){image.set(part,offset);offset+=part.length;}assembled.set(key,image);}
  need(await styleSha256(image)===p.imageSha256,'reconstructed photo integrity mismatch');validateRuntimePhoto(image,p.size);photos.push({...p,image});
 }
 const masks=[];for(const p of manifest.masks){const image=await read(p.chunk,K.webp);validateRuntimePhoto(image,[768,768]);need(losslessWebP(image),'numeric masks must be lossless');masks.push({...p,image});}
 const fields={};for(const key of['surface','fiber','thickness']){
  const f=manifest[key];if(!f){fields[key]=null;continue;}
  const indices=decodeHairArray(await read(f.indices,K.binary,f.count*4),f.count,Uint32Array),values=decodeHairArray(await read(f.values,K.binary,f.count*f.components*2),f.count*f.components,Int16Array);
  need(indices.every((v,i)=>v<manifest.vertexCount&&(!i||v>indices[i-1])),'unsorted or invalid correction index');
  for(let i=0;i<f.count;i++)need(values.subarray(i*f.components,(i+1)*f.components).some(v=>v!==0)&&values.subarray(i*f.components,(i+1)*f.components).every(v=>v!==-32768),'invalid correction row');
  fields[key]={...f,indices,values};
 }
 const observedHead=manifest.version===2?await decodeObservedHead(manifest.observedHead,{
  vertexCount:manifest.vertexCount,chartSize:[768,768],
  array:async(id,count,Type)=>decodeHairArray(await read(id,K.binary,count*Type.BYTES_PER_ELEMENT),count,Type),
 }):null;
 need(claimed.size===c.chunks.length,'unclaimed payload');signal?.throwIfAborted();return{manifest,photos,masks,fields,observedHead,bytes:bytes.length};
}
export async function readPortraitHair(source,{signal}={}){
 if(source instanceof ArrayBuffer||ArrayBuffer.isView(source))return decodePortraitHair(source,{signal});
 need(typeof source==='string'||source instanceof URL,'expected a hair URL or bytes');const response=await fetch(source,{signal});
 if(!response.ok){await response.body?.cancel().catch(()=>{});need(false,'download failed: HTTP '+response.status);}
 if(Number(response.headers.get('content-length'))>HAIR_LIMITS.bytes){await response.body?.cancel();need(false,'download too large');}
 need(response.body,'empty response');const reader=response.body.getReader(),parts=[];let length=0;
 try{for(;;){signal?.throwIfAborted();const r=await reader.read();if(r.done)break;length+=r.value.length;need(length<=HAIR_LIMITS.bytes,'download too large');parts.push(r.value);}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}return decodePortraitHair(bytes,{signal});
}
// The protected facial hull prevents hairstyle data from moving the eyes,
// lips or cheeks. Authors additionally certify every crossing triangle.
function facialHull(m){
 const p=m.motionRig.landmarks.slice(0,468).map(v=>v.slice(0,2)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]),cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const half=points=>{const h=[];for(const q of points){while(h.length>=2&&cross(h.at(-2),h.at(-1),q)<=0)h.pop();h.push(q);}return h;},a=half(p),b=half(p.slice().reverse());return[...a.slice(0,-1),...b.slice(0,-1)];
}
function facialPoint(q,hull){let inside=true,distance=Infinity;for(let i=0;i<hull.length;i++){const a=hull[i],b=hull[(i+1)%hull.length],dx=b[0]-a[0],dy=b[1]-a[1],cross=dx*(q[1]-a[1])-dy*(q[0]-a[0]);if(cross<0)inside=false;const t=Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy)));distance=Math.min(distance,Math.hypot(q[0]-a[0]-t*dx,q[1]-a[1]-t*dy));}return inside||distance<12/768;}
export function applyHairFields(base,hair){
 const m=structuredClone(base.manifest),geometry={...base.geometry,surfaceBasis:base.geometry.surfaceBasis.slice()},hull=facialHull(m),fields=hair.fields,n=m.vertices;
 if(fields.surface)for(const[i,index]of fields.surface.indices.entries()){
  need(!facialPoint([geometry.reference[index*2],geometry.reference[index*2+1]],hull),'correction touches protected facial geometry');
  for(let c=0;c<3;c++)geometry.surfaceBasis[index*3+c]+=fields.surface.values[i*3+c]*fields.surface.scales[c];
 }
 need(geometry.surfaceBasis.every(v=>Number.isFinite(v)&&Math.abs(v)<=2),'unsafe surface correction');
 const fiber=base.hairVolume.fiber.fields.slice();if(fields.fiber)for(const[i,index]of fields.fiber.indices.entries())for(let c=0;c<8;c++)fiber[Math.floor(c/2)*n*2+index*2+c%2]+=fields.fiber.values[i*8+c]*fields.fiber.scales[c];
 need(fiber.every(v=>Number.isFinite(v)&&Math.abs(v)<=.18),'unsafe fiber correction');
 if(fields.thickness)for(const[i,index]of fields.thickness.indices.entries())m.hairVolume.depthOffsets[index]+=fields.thickness.values[i]*fields.thickness.scales[0];
 for(const key of['terminalCaps','upperCapClosure']){delete m.hairVolume[key];if(hair.manifest.volume[key]!==null)m.hairVolume[key]=structuredClone(hair.manifest.volume[key]);}
 validateManifest(m);return{manifest:m,geometry,fiber};
}
async function decodeMask(p,signal){
 signal?.throwIfAborted();const bitmap=await createImageBitmap(new Blob([p.image],{type:'image/webp'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'});
 const canvas=new OffscreenCanvas(768,768);try{need(bitmap.width===768&&bitmap.height===768,'mask decoder size mismatch');const ctx=canvas.getContext('2d',{colorSpace:'srgb'});need(ctx,'mask decoder unavailable');ctx.drawImage(bitmap,0,0);const rgba=ctx.getImageData(0,0,768,768).data,out=new Uint8Array(768*768*p.channels);for(let i=0;i<768*768;i++){need(rgba[i*4+3]===255,'numeric mask must be opaque');for(let c=0;c<p.channels;c++)out[i*p.channels+c]=rgba[i*4+c];}return out;}finally{bitmap.close();canvas.width=canvas.height=1;}
}

/** Bind a geometry-only correction to the assembled haircut, including its
 * quantized surface, current photo payloads and shared render options. */
export async function bindHairRotation(decoded,source){
 const bindingOptions=defaultObservedHeadOptions(decoded.manifest);
 const {geometryBindings:bindings,materialSha256}=await deriveObservedHeadBindings(decoded,bindingOptions);
 const fields={...source,bindings};
 compileObservedHeadFields(fields,decoded.manifest.vertices,bindings);
 const landmarks=decoded.manifest.motionRig.landmarks;
 const protectedRegions=[[33,133,159,145],[362,263,386,374],[1,2,4,6,98,327],[61,291,0,17]].map(ids=>{
  const xy=ids.map(i=>landmarks[i]),pad=10/768;
  return [Math.min(...xy.map(p=>p[0]))-pad,Math.min(...xy.map(p=>p[1]))-pad,
   Math.max(...xy.map(p=>p[0]))+pad,Math.max(...xy.map(p=>p[1]))+pad];
 });
 for(const node of fields.nodes)for(const field of node.fields){
  if(field.layer==='rear-hair')continue;
  for(const [i,index] of field.indices.entries()){
   const x=decoded.geometry.reference[2*index],y=decoded.geometry.reference[2*index+1];
   need(!protectedRegions.some(([l,t,r,b])=>x>=l&&x<=r&&y>=t&&y<=b),'rotation correction touches protected facial features');
   if(field.layer==='skin')need(Math.hypot(field.xy[2*i],field.xy[2*i+1])<=12/768,'skin contour correction exceeds 12 pixels');
  }
 }
 return {kind:'observed-head-corrections-v1',fields,bindingOptions,
  photographs:{kind:'observed-head-no-photographs-v1',bindings,fieldsSha256:await observedHeadDataDigest(fields),materialSha256,patches:[]}};
}

export async function applyPortraitHair(base,hair,{baseSha256,signal,maskDecoder=decodeMask}={}){
 need(hair.manifest.baseSha256===baseSha256&&hair.manifest.vertexCount===base.manifest.vertices,'hair belongs to another .queen');need(!base.observedHead,'observed head corrections require a dedicated hair binding');
 const state=applyHairFields(base,hair),decoded={...base,manifest:state.manifest,geometry:state.geometry,media:base.media.slice(),rig:{...base.rig,media:base.rig.media.slice()},hairAppearance:{...base.hairAppearance,media:base.hairAppearance.media.slice()},faceAppearance:{...base.faceAppearance,media:base.faceAppearance.media.slice()},hairVolume:{...base.hairVolume,media:base.hairVolume.media.slice(),rim:{...base.hairVolume.rim},fiber:{...base.hairVolume.fiber,fields:state.fiber}}};
 const neckSkinContact=hair.manifest.neckSkinContact;
 delete decoded.neckSkinContact;
 if(neckSkinContact)decoded.neckSkinContact=neckSkinContact;
 if(base.bodyFoundation&&(neckSkinContact||base.bodyFoundation.manifest.neckSkinContact)){
  const manifest={...base.bodyFoundation.manifest};
  delete manifest.neckSkinContact;
  if(neckSkinContact)manifest.neckSkinContact=neckSkinContact;
  decoded.bodyFoundation={...base.bodyFoundation,manifest};
 }
 for(const p of hair.photos){signal?.throwIfAborted();const original=hairMaterial(base,p.group,p.index);need(original&&await styleSha256(original.image)===p.baseImageSha256,'photo binding mismatch');const size=original.size??base.manifest.size;need(JSON.stringify(size)===JSON.stringify(p.size),'photo dimensions differ');const target=hairMaterial(decoded,p.group,p.index),entry={...target,image:p.image};if(p.group==='portrait')decoded.media[p.index]=entry;else if(p.group==='expressions')decoded.rig.media[p.index]=entry;else{const key={hair:'hairAppearance',face:'faceAppearance',volume:'hairVolume'}[p.group];decoded[key].media[p.index]=entry;decoded.manifest[key].views[p.index].imageSha256=await styleSha256(p.image);}}
 for(const p of hair.masks){const pixels=await maskDecoder(p,signal);need(pixels instanceof Uint8Array&&pixels.length===768*768*p.channels&&await styleSha256(pixels)===p.pixelSha256,'mask pixel integrity mismatch');decoded.hairVolume[p.name].pixels=pixels;decoded.manifest.hairVolume[p.name==='rim'?'rimBlend':'fiberRegistration'].imageSha256=p.pixelSha256;}
 decoded.manifest.hairVolume.fiberRegistration.fieldSha256=await styleSha256(encodeHairArray(state.fiber));
 if(hair.observedHead){
  decoded.observedHead=await bindHairRotation(decoded,hair.observedHead.fields);
  const source=hair.observedHead.fields.bindings,target=decoded.observedHead.fields.bindings;
  need(source.meshSha256===target.meshSha256&&source.modelSha256===target.modelSha256,'rotation belongs to another mesh or projection model');
 }
 signal?.throwIfAborted();return decoded;
}
