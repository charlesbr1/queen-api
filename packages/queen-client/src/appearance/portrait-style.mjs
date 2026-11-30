import {parseQueenContainerV2,verifyQueenContainerDirectoryV2,decodeQueenContainerChunkV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../head/nodal2d/container-v2.mjs';
import {validateRuntimePhoto} from '../head/stable-appearance/runtime-codec.mjs';
import {rgbaChart} from '../head/stable-appearance/makeup-texture.mjs';

export const STYLE_LIMITS=Object.freeze({bytes:16*1024*1024,patches:128,pixels:8*1024*1024,variants:16,packChunks:256,packPixels:32*1024*1024});
const need=(v,m)=>{if(!v)throw new RangeError('Queen style: '+m);};
const exact=(v,keys)=>need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'unknown manifest fields');
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const styleSha256=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');

function validateSingleStyle(d){
 exact(d,['schema','version','id','name','category','reviewState','baseSha256','operation','provenance','patches']);
 need(d.schema==='queen.appearance.makeup'&&d.version===1,'unsupported format');
 need(['mouth','eyes'].includes(d.category),'unsupported appearance category');
 need(['draft','approved'].includes(d.reviewState),'invalid review state');
 need(typeof d.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,95}$/.test(d.id),'invalid style id');
 need(typeof d.name==='string'&&d.name.length>0&&d.name.length<=160,'invalid name');
 need(digest(d.baseSha256)&&d.operation==='replace-rgb-preserve-alpha-v1','invalid base or operation');
 exact(d.provenance,['recipeSha256','referenceSha256','reviewSha256']);
 need(Object.values(d.provenance).every(digest),'invalid provenance');
 need(Array.isArray(d.patches)&&d.patches.length>0&&d.patches.length<=STYLE_LIMITS.patches,'invalid patch count');
 let pixels=0;const targets=new Set();
 for(const p of d.patches){
  exact(p,['group','index','destination','size','chunk','baseImageSha256']);
  need(['portrait','expressions','mouth','face','volume','commissural','oral'].includes(p.group),'unsupported material');
  need(Number.isSafeInteger(p.index)&&p.index>=0&&p.index<4096&&(p.group!=='portrait'||p.index===0),'invalid material index');
  need(d.category!=='eyes'||!['mouth','commissural','oral'].includes(p.group),'eye makeup cannot change a mouth bank');
  need(Array.isArray(p.size)&&p.size.length===2&&p.size.every(v=>Number.isSafeInteger(v)&&v>0&&v<=768),'invalid patch dimensions');
  need(Array.isArray(p.destination)&&p.destination.length===2&&p.destination.every(v=>Number.isSafeInteger(v)&&v>=0),'invalid patch position');
  const extent=['mouth','commissural'].includes(p.group)?256:768;
  need(p.destination.every((v,i)=>v+p.size[i]<=extent),'patch exceeds material');
  need(p.group!=='mouth'||p.destination[1]+p.size[1]<=128,'oral interior is immutable');
  need(Number.isSafeInteger(p.chunk)&&p.chunk>0&&digest(p.baseImageSha256),'invalid patch binding');
  const key=p.group+':'+p.index;need(!targets.has(key),'duplicate material patch');targets.add(key);pixels+=p.size[0]*p.size[1];
 }
 need(pixels<=STYLE_LIMITS.pixels,'decoded pixel budget exceeded');return d;
}

/** V2 shares one base binding and image directory across selectable variants. */
export function validateStyleManifest(d){
 if(d?.version!==2)return validateSingleStyle(d);
 exact(d,['schema','version','baseSha256','operation','defaultVariant','variants']);
 need(d.schema==='queen.appearance.makeup'&&digest(d.baseSha256)&&d.operation==='replace-rgb-preserve-alpha-v1','unsupported format');
 need(Array.isArray(d.variants)&&d.variants.length>0&&d.variants.length<=STYLE_LIMITS.variants,'invalid variant count');
 const ids=new Set(),chunks=new Set();let pixels=0;
 for(const variant of d.variants){
  exact(variant,['id','name','category','reviewState','provenance','patches']);
  const single=validateSingleStyle(expandVariant(d,variant));
  need(!ids.has(single.id),'duplicate variant id');ids.add(single.id);
  for(const p of single.patches){chunks.add(p.chunk);pixels+=p.size[0]*p.size[1];}
 }
 need(ids.has(d.defaultVariant),'unknown default variant');
 need(chunks.size<=STYLE_LIMITS.packChunks&&pixels<=STYLE_LIMITS.packPixels,'pack resource budget exceeded');return d;
}
function expandVariant(pack,variant){return {schema:pack.schema,version:1,baseSha256:pack.baseSha256,operation:pack.operation,...variant};}
function variantsOf(manifest){return manifest.version===1?[manifest]:manifest.variants.map(v=>expandVariant(manifest,v));}

export async function decodePortraitStyle(bytes,{signal,variant}={}){
 need((bytes instanceof ArrayBuffer||ArrayBuffer.isView(bytes))&&bytes.byteLength>0&&bytes.byteLength<=STYLE_LIMITS.bytes,'file size limit');
 // Own the bytes before hashing/awaiting: callers cannot mutate cached retouches.
 bytes=bytes instanceof ArrayBuffer?new Uint8Array(bytes.slice(0)):new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength).slice();
 const select=await prepareOwnedStylePack(bytes,{signal});
 return select(variant);
}

/** Authenticate once over bytes owned by the player. Selected crops remain
 * views of the same compressed archive, with no retained decoded bitmaps. */
export async function prepareOwnedStylePack(bytes,{signal}={}){
 need(bytes instanceof Uint8Array&&bytes.byteLength>0&&bytes.byteLength<=STYLE_LIMITS.bytes,'file size limit');
 const c=parseQueenContainerV2(bytes);need(c.chunks.length>=2&&c.chunks.length<=STYLE_LIMITS.packChunks+1,'chunk count');
 await verifyQueenContainerDirectoryV2(c,signal);signal?.throwIfAborted();
 need(c.chunks[0].kind===K.manifest&&c.chunks[0].logicalByteLength<=256*1024,'manifest size');
 const pack=validateStyleManifest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await decodeQueenContainerChunkV2(c.chunks[0],signal))));
 const variants=variantsOf(pack),defaultVariant=pack.version===1?pack.id:pack.defaultVariant;
 const bindings=variants.flatMap(v=>v.patches),claimed=new Set(bindings.map(p=>p.chunk));
 need(c.chunks.length===claimed.size+1,'unclaimed chunks');const images=new Map();
 // Validate every resource, including dormant variants. No hidden/unverified payloads.
 for(const p of bindings){
  signal?.throwIfAborted();
  const chunk=c.chunks[p.chunk];need(chunk?.kind===K.webp&&chunk.codec===C.raw&&chunk.logicalByteLength<=4*1024*1024,'invalid patch chunk');
  if(!images.has(p.chunk))images.set(p.chunk,await decodeQueenContainerChunkV2(chunk,signal));
  validateRuntimePhoto(images.get(p.chunk),p.size);
 }
 return variant=>{
  need(variant===undefined||typeof variant==='string','invalid variant selector');
  const manifest=variants.find(v=>v.id===(variant??defaultVariant));need(manifest,'unknown variant');
  return {manifest,patches:manifest.patches.map(p=>({...p,image:images.get(p.chunk)})),bytes:bytes.byteLength,defaultVariant,
   variants:variants.map(({id,name,category,reviewState})=>({id,name,category,reviewState}))};
 };
}

export async function readPortraitStyle(selection,{signal}={}){
 let source=selection,variant;
 if(selection&&typeof selection==='object'&&!(selection instanceof URL)&&!(selection instanceof ArrayBuffer)&&!ArrayBuffer.isView(selection)){
  exact(selection,['source','variant']);({source,variant}=selection);need(typeof variant==='string'&&variant.length>0,'invalid variant selector');
 }
 if(source instanceof ArrayBuffer||ArrayBuffer.isView(source))return decodePortraitStyle(source,{signal,variant});
 need(typeof source==='string'||source instanceof URL,'expected a style URL or bytes');
 const response=await fetch(source,{...(signal?{signal}:{} )});
 if(!response.ok){await response.body?.cancel().catch(()=>{});need(false,'download failed: HTTP '+response.status);}
 const length=Number(response.headers.get('content-length'));if(length>STYLE_LIMITS.bytes){await response.body?.cancel();need(false,'download too large');}
 need(response.body,'empty response');const reader=response.body.getReader(),parts=[];let size=0;
 try{for(;;){signal?.throwIfAborted();const r=await reader.read();if(r.done)break;size+=r.value.length;need(size<=STYLE_LIMITS.bytes,'download too large');parts.push(r.value);}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}return decodePortraitStyle(bytes,{signal,variant});
}

// Measure distance inside the binary support. Pixels outside it remain untouched.
function styleEdgeDistances(patch, [width, height], radius) {
 const distance = Uint8Array.from({length: width * height}, (_, i) => patch[i * 4 + 3] ? radius : 0);
 for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const i = y * width + x;
  distance[i] = Math.min(distance[i], x ? distance[i - 1] + 1 : 1, y ? distance[i - width] + 1 : 1);
 }
 for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
  const i = y * width + x;
  distance[i] = Math.min(distance[i], x + 1 < width ? distance[i + 1] + 1 : 1,
    y + 1 < height ? distance[i + width] + 1 : 1);
 }
 return distance;
}

/** Support alpha is an exact binary copy mask, never the person's alpha. */
export function replaceStyleRgb(base,patch,size,destination,patchSize,allowed=()=>true,skipInvisible=false,featherEdges=false){
 const chart=rgbaChart(base,...size);
 need(chart,'invalid destination pixels');
 need(patch instanceof Uint8Array&&patch.length===patchSize[0]*patchSize[1]*4,'invalid patch pixels');
 const radius = 9, distance = featherEdges ? styleEdgeDistances(patch, patchSize, radius) : null;
 const [left,top,width,height]=chart.rect,pixels=chart.pixels,result=pixels.slice();let changed=0,supported=0;
 for(let y=0;y<patchSize[1];y++)for(let x=0;x<patchSize[0];x++){
  const s=(y*patchSize[0]+x)*4,a=patch[s+3];need(a===0||a===255,'copy mask must be binary');if(!a)continue;supported++;
  const dx=x+destination[0],dy=y+destination[1];need(dx>=0&&dy>=0&&dx<size[0]&&dy<size[1]&&allowed(dx,dy),'pixel outside makeup region');
  const localX=dx-left,localY=dy-top,k=(localY*width+localX)*4;
  const alpha=localX>=0&&localY>=0&&localX<width&&localY<height?pixels[k+3]:0;
  if(!alpha&&skipInvisible)continue;need(alpha>0,'cannot paint transparent background');
  const t = distance ? distance[s / 4] / radius : 1, weight = t * t * (3 - 2 * t);
  for (let channel = 0; channel < 3; channel++) {
   const painted = Math.floor((patch[s + channel] * alpha + 127) / 255);
   result[k + channel] = Math.round(pixels[k + channel] + weight * (painted - pixels[k + channel]));
  }
  changed++;
 }
 need(changed>0||(skipInvisible&&supported>0),'empty retouch');
 return base instanceof Uint8Array?result:{pixels:result,rect:chart.rect};
}

export function styleMaterial(decoded,group,index){
 if(group==='portrait')return decoded.media[index];
 if(group==='expressions')return decoded.rig.media[index];
 if(['mouth','commissural','oral'].includes(group))return decoded.mouthBank?.[{mouth:'tiles',commissural:'commissuralMedia',oral:'oralMedia'}[group]]?.[index];
 return decoded[group==='face'?'faceAppearance':'hairVolume']?.media[index];
}
export function styleMaterialSize(decoded,group,index){return ['mouth','commissural'].includes(group)?[256,256]:group==='oral'?styleMaterial(decoded,group,index)?.size:decoded.manifest.size;}
export function assertStyleBaseSupport(decoded,categories){
 const photographs=decoded.observedHead?.photographs;
 need(!categories.length||!decoded.observedHead||(photographs?.kind==='observed-head-no-photographs-v1'&&photographs.patches?.length===0),'observed-head correction photographs require their own reviewed style chart');
 if(categories.includes('mouth')){
  const bank=decoded.manifest?.mouthBank;
  need(!bank?.commissuralTissue||(['observed-commissural-tissue-v1','observed-commissural-tissue-v2'].includes(bank.commissuralTissue.kind)&&decoded.mouthBank?.commissuralMedia?.length===bank.commissuralTissue.textures?.length),'commissural correction photographs require their own reviewed style chart');
  const mobile=bank?.preparedMaterials?.anatomicalOwnership?.mobileLabial;
  need(!mobile?.length||mobile.every(m=>m.regions?.length&&bank.preparedMaterials.observations?.some((o,i)=>o.id===m.observation&&decoded.mouthBank?.oralMedia?.[i])),'oral mobile-labial copies require their own reviewed style chart');
 }
}
export function makeupPixelAllowed(decoded,category,group,x,y,index=0){
 if(group==='oral'){
  if(category!=='mouth')return false;
  const materials=decoded.manifest.mouthBank.preparedMaterials,o=materials?.observations?.[index];if(!o)return false;
  const [x0,y0,x1,y1]=o.texture.bounds,p=[x0+(x+.5)/o.texture.width*(x1-x0),y0+(y+.5)/o.texture.height*(y1-y0)];
  return materials.anatomicalOwnership?.mobileLabial?.filter(m=>m.observation===o.id).some(m=>m.regions.some(polygon=>insidePolygon(p,polygon)))??false;
 }
 if(group==='commissural'){
  const c=decoded.manifest.mouthBank.commissuralTissue;if(category!=='mouth'||!c||index>=c.textures.length)return false;
  const side=Math.floor(x/128),[x0,y0,x1,y1]=c.bounds,centre=c.blend.centres[side];
  return Math.hypot((x0+(x%128)/127*(x1-x0)-centre[0])/c.blend.radii[0],(y0+(y%128)/127*(y1-y0)-centre[1])/c.blend.radii[1])<1;
 }
 if(group==='mouth')return category==='mouth'&&y<128&&index<(decoded.manifest.mouthBank.anchors.length*9);
 if(category==='mouth'){
  const[cx,cy,fx,fy]=decoded.manifest.mouthBank.anchors[0].reference.frame,len=Math.hypot(fx,fy);
  return Math.abs(x-cx)<=len*.9&&Math.abs(y-cy)<=len*.75;
 }
 return decoded.rig.plan.routes.get('0:blink').features.some(f=>{const[cx,cy,fx,fy]=f.frames[0],r=Math.hypot(fx,fy);return Math.abs(x-cx)<r*1.2&&Math.abs(y-cy)<r*.95;});
}
function insidePolygon([x,y],points){let inside=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const [a,b]=points[i],[c,d]=points[j];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;}return inside;}
const bankKey={portrait:'photo',expressions:'features',mouth:'mouth',face:'face',volume:'volume',commissural:'commissuralPixels',oral:'oralPixels'};
const preloadedStylePixels=new WeakMap();
export async function preloadStylePixels(styles,signal){
 const patches=[...new Map(styles.flatMap(style=>style.patches).map(p=>[p.image,p])).values()];
 for(let index=0;index<patches.length;index+=4){
  signal?.throwIfAborted();
  await Promise.all(patches.slice(index,index+4).map(async patch=>{
   if(!preloadedStylePixels.has(patch.image))preloadedStylePixels.set(patch.image,await patchPixels(patch,signal));
  }));
 }
}

/** Keep just the natural textures needed for in-place updates and resets. */
export function makeupBaseMaterials(materials,targets){
 const base={};
 for(const [group,indices] of targets){
  const key=bankKey[group],source=materials[key];
  if(group==='oral')base[key]=source;
  else{
   const layers=new Array(source.length);
   for(const index of indices.keys())layers[index]=source[index];
   base[key]=layers;
  }
 }
 if(targets.has('commissural')&&!base.mouth)base.mouth=new Array(materials.mouth.length);
 return base;
}
async function patchPixels(p,signal){
 signal?.throwIfAborted();const bitmap=await createImageBitmap(new Blob([p.image],{type:'image/webp'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'});
 try{
  signal?.throwIfAborted();
  const canvas=new OffscreenCanvas(...p.size),ctx=canvas.getContext('2d',{colorSpace:'srgb',willReadFrequently:true});need(ctx,'2D decoder unavailable');
  ctx.drawImage(bitmap,0,0);
  const rgba=ctx.getImageData(0,0,...p.size).data;
  canvas.width=canvas.height=1;
  return new Uint8Array(rgba.buffer,rgba.byteOffset,rgba.byteLength);
 }finally{bitmap.close();}
}
/** Rebase every selection on immutable base materials. No cumulative tinting.
 * @param {any} options
 */
export async function prepareStyledMaterials(decoded,baseMaterials,baseSha256,styles,options={}){
 const{signal,bindingDecoded=decoded,skipInvisible=false,digests,targets:selection}=options;
 assertStyleBaseSupport(decoded,styles.map(s=>s.manifest.category));
 const result={...baseMaterials},copied=new Set(),occupied=new Map(),targets=new Set(),overlap=new Set();
 for(const {patches} of styles)for(const {group,index} of patches){
  const id=group+':'+index;
  if(targets.has(id))overlap.add(id);else targets.add(id);
 }
 const jobs=[];
 for(const style of styles){
  need(style.manifest.baseSha256===baseSha256,'style belongs to another .queen');
  for(const [index,p] of style.patches.entries()){
   if(!selection||selection.get(p.group)?.has(p.index))jobs.push({style,index,p});
  }
 }
 for(let start=0;start<jobs.length;){
  // Decode small crops together while bounding the number and size of live
  // bitmaps. Apply them in manifest order, including overlapping target layers.
  let end=start,pixelsInBatch=0;
  while(end<jobs.length&&end-start<4){
   const [width,height]=jobs[end].p.size,area=width*height;
   if(end>start&&pixelsInBatch+area>256*256)break;
   pixelsInBatch+=area;end++;
  }
  const batch=await Promise.allSettled(jobs.slice(start,end).map(async job=>{
   const {p}=job;
   signal?.throwIfAborted();const source=styleMaterial(bindingDecoded,p.group,p.index);need(source,'material binding mismatch');
   let hash=digests?.get(source.image);
   if(!hash){hash=styleSha256(source.image);digests?.set(source.image,hash);}
   need(await hash===p.baseImageSha256,'material binding mismatch');
   return {...job,source,pixels:preloadedStylePixels.get(p.image)??await patchPixels(p,signal)};
  }));
  for(const item of batch){
   if(item.status==='rejected')throw item.reason;
   signal?.throwIfAborted();
   const {style,index,p,source,pixels}=item.value;
   const key=bankKey[p.group],isMap=p.group==='oral';if(!copied.has(key)){need(isMap?result[key] instanceof Map:Array.isArray(result[key]),'material unavailable');result[key]=isMap?new Map(result[key]):result[key].slice();copied.add(key);}
   const size=styleMaterialSize(decoded,p.group,p.index),id=p.group+':'+p.index;
   let used=occupied.get(id);
   if(!used&&overlap.has(id)){used=new Set();occupied.set(id,used);}
   const allowed=(x,y)=>{
    if(used){const k=y*size[0]+x;need(!used.has(k),'overlapping makeup styles');used.add(k);}
    return makeupPixelAllowed(decoded,style.manifest.category,p.group,x,y,p.index);
   };
   // A shared patch carries the original complexion at its edge. Fade that
   // edge inward only when the selected haircut replaces the underlying photo.
   const rebound = style.haircutDigests?.has(id) && style.manifest.patches[index].baseImageSha256 !== p.baseImageSha256;
   const changedPhoto = decoded !== bindingDecoded && styleMaterial(decoded,p.group,p.index)?.image !== source.image;
   const featherEdges = style.manifest.category === 'eyes' && (rebound || changedPhoto);
   const base=isMap?result[key].get(p.index):result[key][p.index],painted=replaceStyleRgb(base,pixels,size,p.destination,p.size,allowed,skipInvisible,featherEdges);
   if(isMap)result[key].set(p.index,painted);else result[key][p.index]=painted;
  }
  start=end;
 }
 return result;
}
