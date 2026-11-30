import {shaderKey} from './shader-key.mjs';
import {packSparseAngularHair,sparseAngularHairShader} from './sparse-angular-hair.mjs';
import {selectColorEncoder,supportedColorCodecs} from './color-encoder.mjs';
import {createMobilePortraitOutput} from './mobile-portrait-output.mjs';
import {createMobileFrontHairOutput} from './mobile-front-hair-output.mjs';

const sharedWorkerScope=typeof SharedWorkerGlobalScope!=='undefined'&&globalThis instanceof SharedWorkerGlobalScope;

async function openDevice(signal,colorCompression){
 signal.throwIfAborted();
 let adapter=await navigator.gpu.requestAdapter();
 if(!adapter)throw Error('Adaptateur WebGPU indisponible');
 const candidates=supportedColorCodecs(adapter.features,colorCompression);
 // Enable the candidates on one device so a shader failure can try the next format.
 // A driver that rejects the combination gets fresh requests for individual formats.
 const attempts=[candidates];
 if(candidates.length>1)attempts.push(...candidates.map(codec=>[codec]));
 if(candidates.length)attempts.push([]);
 for(const choice of attempts){
  signal.throwIfAborted();
  const codecs=choice.filter(codec=>adapter.features.has(codec.feature));
  if(choice.length&&!codecs.length)continue;
  const requiredFeatures=['float32-filterable',...codecs.map(codec=>codec.feature)];
  if(codecs.length&&adapter.features.has('texture-compression-unaligned'))requiredFeatures.push('texture-compression-unaligned');
  try{
   const device=await adapter.requestDevice({requiredFeatures,
    requiredLimits:{maxTextureDimension2D:Math.min(adapter.limits.maxTextureDimension2D,8192)}});
   return {device,codecs};
  }catch(error){
   if(!choice.length)throw error;
   signal.throwIfAborted();
   adapter=await navigator.gpu.requestAdapter();
   if(!adapter)throw error;
  }
 }
}

function warmInWorker(scene,signal,workerURL,shared){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const worker=shared?new SharedWorker(workerURL,{type:'module',name:'portrait-webgpu-warm'}):new Worker(workerURL,{type:'module'});
  const channel=shared?worker.port:worker;
  const finish=error=>{
   clearTimeout(timeout);
   signal.removeEventListener('abort',abort);
   if(shared)channel.close();else worker.terminate();
   if(error)reject(error);else resolve();
  };
  const abort=()=>finish(signal.reason);
  const timeout=setTimeout(()=>finish(Error('Préchauffage WebGPU trop long')),30000);
  signal.addEventListener('abort',abort,{once:true});
  channel.onmessage=({data})=>finish(data.error?Error(data.error):null);
  worker.onerror=event=>finish(Error(event.message||'Préchauffage WebGPU indisponible'));
  channel.onmessageerror=()=>finish(Error('Réponse WebGPU illisible'));
  try{channel.postMessage(scene);}
  catch(error){finish(error);}
 });
}

async function warmInBackground(start,signal){
 // On WebKit a SharedWorker runs in a separate WebContent process. A dedicated
 // worker keeps a GPU device of its own but can still delay the page's compositor.
 if(typeof SharedWorker==='function'){
  try{await start(true);return;}
  catch{signal.throwIfAborted();}
 }
 await start(false);
}

/**
 * @param {AbortSignal} signal
 * @param {{loadScene?: (signal: AbortSignal) => Promise<any>,
 *   loadMouth?: (signal: AbortSignal) => Promise<any>, workerURL?: string | URL,
 *   warmAfterViews?: number, deferBasicPipelines?: boolean, mirrorPreview?: boolean,
 *   colorCompression?: boolean | 'auto' | 'bc7' | 'astc' | 'etc2' | ('bc7' | 'astc' | 'etc2')[],
 *   sparseHair?: boolean, poseLighting?: boolean, unifiedPhotoBody?: boolean, warmScene?: any}} [options]
 */
export async function createPortraitWebGpuRenderer(signal,{loadScene,loadMouth,workerURL,warmAfterViews,deferBasicPipelines=false,mirrorPreview=false,colorCompression=true,sparseHair=false,poseLighting=false,unifiedPhotoBody=false,warmScene}={}) {
 if(!navigator.gpu){
  throw new Error('Rendu des portraits WebGPU indisponible sur ce navigateur');
 }
 const webKit=navigator.vendor==='Apple Computer, Inc.';
 const paceMouth=warmScene===undefined&&navigator.userAgent.includes('Firefox/');
 const views=new Map(),inFlight=new Map(),painted=new Set(),idleOverlap=new WeakSet();
 const cachedPortraits=new WeakMap(), photoRequests=new Map();
 let mobileOutput,mobileFrontHair;
 let pendingFrames=0;
 const lightPoses=new WeakMap(),neutralLight=new Float32Array(4);
 let lightBuffer,lastLightX=0,lastLightY=0,lastLightZ=0;
 const lastPresent=paceMouth?new WeakMap():null;
 const canvasSizes=webKit?new WeakMap():null;
 const mirror={view:null,source:null,size:0,output:null,pending:false};
 const display=warmScene===undefined;
 const warmLifetime=display&&workerURL&&webKit?new AbortController():null;
 const warmSignal=warmLifetime&&AbortSignal.any([signal,warmLifetime.signal]);
 let fault,mouthReady,prepareMouth,basicReady,mouthSources,sharedMouthReady,captureView,disposed=false;
 function reportFault(error){
  if(disposed||fault)return;
  fault=error;
  console.error('WebGPU portrait renderer',error);
  for(const view of views.keys())view.dispatchEvent(new Event('webglcontextlost'));
 }
 let device,scene,mouthTable,C,outputFormat,showPipeline,showGroupLayout,mirrorPipeline,mirrorLayout,mirrorSampler,default2d,defaultArray,colorEncoder,colorBlockSize=1;
 // This intermediate is read once by the body pass before the RGBA8 output.
 const neckBinding=21,neckFormat='rgba16float';
 function configureCanvas(context,view){
  context.configure({device,format:outputFormat,alphaMode:'premultiplied'});
  canvasSizes?.set(context,[view.width,view.height]);
 }
 function drawable(context,view){
  const size=canvasSizes?.get(context);
  if(size&&(size[0]!==view.width||size[1]!==view.height))configureCanvas(context,view);
  return context.getCurrentTexture().createView();
 }
 function letPortraitsPresent(){
  if(!views.size||document.hidden)return;
  const waiting=new Map([...views.keys()].map(view=>[view,lastPresent.get(view)]));
  return new Promise(resolve=>{
   let frame;
   const finish=()=>{cancelAnimationFrame(frame);clearTimeout(timeout);resolve();};
   const timeout=setTimeout(finish,100);
   const check=()=>{
    for(const [view,last] of waiting){
     if(!views.has(view)||lastPresent.get(view)!==last)waiting.delete(view);
    }
    if(!waiting.size||disposed||fault)finish();
    else frame=requestAnimationFrame(check);
   };
   frame=requestAnimationFrame(check);
  });
 }
 const modules=new Map(),pipelines=new Map(),samplers=new Map();
 const uniformBatchBytes=64*1024;
 const align=(x,a)=>Math.ceil(x/a)*a;
 const flags={gpuTexture:()=>GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT};
 const gpuFormat=x=>new Map([[32856,'rgba8unorm'],[6408,'rgba8unorm'],[33321,'r8unorm'],[33323,'rg8unorm'],[33326,'r32float'],[33328,'rg32float'],[34836,'rgba32float'],[33190,'depth24plus'],[33189,'depth16unorm']]).get(x);
 const pixelBytes={rgba8unorm:4,r8unorm:1,rg8unorm:2,r32float:4,rg32float:8,rgba32float:16};
 const compare=x=>({512:'never',513:'less',514:'equal',515:'less-equal',516:'greater',517:'not-equal',518:'greater-equal',519:'always'})[x];
 const blendFactor=x=>({0:'zero',1:'one',768:'src',769:'one-minus-src',770:'src-alpha',771:'one-minus-src-alpha',772:'dst-alpha',773:'one-minus-dst-alpha',774:'dst',775:'one-minus-dst',776:'src-alpha-saturated',32769:'constant',32770:'one-minus-constant',32771:'constant',32772:'one-minus-constant'})[x];
 const operation=x=>({32774:'add',32778:'subtract',32779:'reverse-subtract',32775:'min',32776:'max'})[x];
 const vertexFormat=n=>n===1?'float32':'float32x'+n;
 const isMouth=({id})=>scene.descriptors[id].mouth;
 const dims=(width,height,layers=1)=>({width,height,depthOrArrayLayers:layers});
 const position=(x,y)=>({x,y,z:0});
 const defaultOptions={min:9728,mag:9728,wrapS:33071,wrapT:33071};
 // The photograph already contains its reference lighting. Add only the
 // low-frequency change due to rotation, after eyes, lips and skin have been
 // composited. A premultiplied colour stays within the original silhouette.
 const lightSource=poseLighting?`
 fn applyPoseLight(color:vec4f,uv:vec2f,rotation:vec3f)->vec4f{
   if(dot(rotation,rotation)<.0000001||color.a<=0.0){return color;}
   let face=(uv-vec2f(.50,.375))/vec2f(.255,.283);
   let r=dot(face,face);
   if(r>=1.0){return color;}
   let surface=vec3f(.85*face.x,-.66*face.y,sqrt(max(.15,1.0-.85*r)));
   let key=vec3f(-.33,.49,.81);
   let change=clamp(.72*dot(cross(rotation,surface),key),-.055,.045);
   let gain=1.0+(1.0-smoothstep(.44,1.0,r))*change;
   return vec4f(min(color.rgb*gain,vec3f(color.a)),color.a);
 }`:'';
 const previewSource=`
 ${poseLighting?'@group(0) @binding(1) var<uniform> lightRotation:vec4f;':''}
 ${lightSource}
 @group(0) @binding(0) var source:texture_2d<f32>;
 @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
   let p=vec2f(f32((i<<1u)&2u),f32(i&2u));
   return vec4f(p*2.0-1.0,0.0,1.0);
 }
 @fragment fn fs(@builtin(position) p:vec4f)->@location(0) vec4f{
   let xy=vec2i(p.xy);
   let color=textureLoad(source,vec2i(xy.x,i32(textureDimensions(source).y)-1-xy.y),0);
   return ${poseLighting?'applyPoseLight(color,p.xy/vec2f(textureDimensions(source)),lightRotation.xyz)':'color'};
 }`;
 const mirrorSource=`
 ${poseLighting?'@group(0) @binding(2) var<uniform> lightRotation:vec4f;':''}
 ${lightSource}
 @group(0) @binding(0) var source:texture_2d<f32>;
 @group(0) @binding(1) var imageSampler:sampler;
 struct MirrorVertex {
   @builtin(position) position:vec4f,
   @location(0) uv:vec2f,
 }
 @vertex fn vs(@builtin(vertex_index) i:u32)->MirrorVertex {
   let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
   return MirrorVertex(vec4f(uv*2.0-1.0,0.0,1.0),uv);
 }
 @fragment fn fs(@location(0) uv:vec2f)->@location(0) vec4f{
   let color=textureSample(source,imageSampler,uv);
   return ${poseLighting?'applyPoseLight(color,vec2f(uv.x,1.0-uv.y),lightRotation.xyz)':'color'};
 }`;
 function texture(width,height,format,count=1,layers=1){
  const usage=count>1||format.startsWith('depth')?GPUTextureUsage.RENDER_ATTACHMENT:format==='rgba8unorm'?flags.gpuTexture():GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING;
  const gpu=device.createTexture({size:dims(width,height,layers),format,sampleCount:count,usage});
  return {gpu,width,height,format,count,layers,view:gpu.createView({dimension:'2d',arrayLayerCount:1}),options:{...defaultOptions}};
 }
 function sampler(opts){
  if(opts.gpuSampler)return opts.gpuSampler;
  const key=[opts.min,opts.mag,opts.wrapS,opts.wrapT].join(',');
  if(!samplers.has(key)){
   const filter=x=>x===9729||x===9985||x===9987?'linear':'nearest';
   const address=x=>x===10497?'repeat':x===33648?'mirror-repeat':'clamp-to-edge';
   samplers.set(key,device.createSampler({minFilter:filter(opts.min),magFilter:filter(opts.mag),addressModeU:address(opts.wrapS),addressModeV:address(opts.wrapT)}));
  }
  return opts.gpuSampler=samplers.get(key);
 }
 function key(v){
  return JSON.stringify([v.id,v.mode,v.color,v.samples,v.depth,v.test,v.test?v.depthCompare:0,
   v.test&&v.depthWrite,v.blend,v.blend?v.eq:null,v.cull,v.front,v.mask,v.attrs]);
 }
 function translateVariant(v){
  const attrs=Object.entries(v.attributes).map(([loc,a])=>[+loc,a[0],a[3]||a[0]*4,a[4]]);
  const single=isMouth(v);
  return {id:v.id,mode:v.mode,color:gpuFormat(v.color?.format??C.RGBA8),samples:!single&&v.color?.samples===2?4:1,
   depth:!single&&v.depth?gpuFormat(v.depth.format):null,test:v.depthTest,depthCompare:v.depthCompare,depthWrite:v.depthWrite,
   blend:v.blend,eq:v.eq,cull:v.cull,front:v.front,mask:v.mask,attrs};
 }
 function shaderModule(record,stage){
  const {desc}=record;
  // WebKit can recompile mutated shader IR when several startup pipelines
  // share a module (WebKit #325378). Keep those compilations independent.
  const reusable=!webKit||desc.mouth;
  const resident=reusable?record[stage]?.deref():undefined;
  if(resident)return resident;
  const shader=device.createShaderModule({code:desc[stage],label:'Portrait '+stage+' '+desc.id});
  // Compiled pipelines stay cached while the browser can reclaim the module
  // and its compiler data between pipeline builds.
  if(reusable)record[stage]=new WeakRef(shader);
  return shader;
 }
 function pipelineSpec(v,neckMode,directModule){
  const m=modules.get(v.id);
  const vertex={module:shaderModule(m,'vertex'),entryPoint:'main',buffers:v.attrs.map(([loc,n,stride])=>({arrayStride:stride,attributes:[{shaderLocation:loc,offset:0,format:vertexFormat(n)}]}))};
  const primitive={topology:v.mode===C.TRIANGLE_STRIP?'triangle-strip':'triangle-list',frontFace:v.front===C.CCW?'cw':'ccw',
   cullMode:v.cull===C.FRONT?'front':v.cull===C.BACK?'back':'none'};
  if(neckMode==='prepass')return {layout:m.neck.layout,vertex,primitive,fragment:{
   module:device.createShaderModule({code:m.desc.neckFragment,label:'Portrait neck prepass '+v.id}),
   entryPoint:'main',targets:[{format:neckFormat}],
  }};
  const blend=v.blend?{
   color:{srcFactor:blendFactor(v.blend[0]),dstFactor:blendFactor(v.blend[1]),operation:operation(v.eq[0])},
   alpha:{srcFactor:blendFactor(v.blend[2]),dstFactor:blendFactor(v.blend[3]),operation:operation(v.eq[1])},
  }:undefined;
  const directNeck=neckMode==='direct';
  const spec={...(directNeck?{label:'Portrait direct neck'}:{}),layout:directNeck?m.neck.layout:m.layout,
   vertex,primitive,
   fragment:{module:directModule??shaderModule(m,'fragment'),entryPoint:'main',
    targets:[{format:v.color,blend,writeMask:v.mask.reduce((x,b,i)=>x+(b?1<<i:0),0)}]},
   multisample:{count:v.samples}};
  if(v.depth)spec.depthStencil={format:v.depth,depthCompare:v.test?compare(v.depthCompare):'always',depthWriteEnabled:v.test&&v.depthWrite};
  return spec;
 }
 function directNeckPipeline(v){
  const {desc,neck}=modules.get(v.id);
  const id=key(v);
  let entry=neck.directPipelines.get(id);
  if(!entry){
   entry={};
   neck.directPipelines.set(id,entry);
   let module=neck.directModule?.deref();
   if(!module){
    // Match the original rgba16float conversion before blending.
    const code=desc.neckFragment.replace(/return color;(?=\s*\}\s*$)/,'return quantizeToF16(color);');
    if(code===desc.neckFragment)return undefined;
    module=device.createShaderModule({code,label:'Portrait direct neck '+v.id});
    neck.directModule=new WeakRef(module);
   }
   void device.createRenderPipelineAsync(pipelineSpec(v,'direct',module)).then(pipeline=>{entry.pipeline=pipeline;},()=>{});
  }
  return entry.pipeline;
 }
 function neckPipeline(v,compileAsync=false){
  const m=modules.get(v.id),neck=m.neck;
  const id=JSON.stringify([v.mode,v.cull,v.front,v.attrs]);
  const existing=neck.pipelines.get(id);
  if(existing?.pipeline)return existing.pipeline;
  if(compileAsync&&existing?.pending)return existing.pending;
  const spec=pipelineSpec(v,'prepass');
  const entry=existing??{};
  if(compileAsync){
   entry.pending=device.createRenderPipelineAsync(spec).then(pipeline=>{
    entry.pipeline??=pipeline;
    delete entry.pending;
    return entry.pipeline;
   });
  }else entry.pipeline=device.createRenderPipeline(spec);
  neck.pipelines.set(id,entry);
  return entry.pipeline??entry.pending;
 }
 function needPipeline(v){
  const k=key(v);
  if(!pipelines.has(k)){
   pipelines.set(k,device.createRenderPipeline(pipelineSpec(v)));
  }
  return pipelines.get(k);
 }
 async function prime(v,pipeline){
  const m=modules.get(v.id),color=texture(16,16,v.color,v.samples),depth=v.depth?texture(16,16,v.depth,v.samples):null;
  const encoder=device.createCommandEncoder();
  const descriptor={colorAttachments:[{view:color.view,loadOp:'clear',storeOp:'store'}]};
  if(depth)descriptor.depthStencilAttachment={view:depth.view,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'};
  const pass=encoder.beginRenderPass(descriptor);
  const b=device.createBuffer({size:Math.max(256,m.desc.byteLength),usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const bytes=new DataView(new ArrayBuffer(m.desc.byteLength));
  bytes.setFloat32(m.desc.viewportOffset,1,true);
  bytes.setFloat32(m.desc.viewportOffset+4,1,true);
  for(const f of m.desc.fields){
   const values=f.name==='imageSize'?[16,16]:f.name==='targetFrame'?[8,8,6,0]:f.name==='outerContourCount'?[20]:null;
   if(values)for(let i=0;i<values.length;i++)bytes[f.type==='int'?'setInt32':'setFloat32'](f.offset+4*i,values[i],true);
  }
  const entries=[{binding:0,resource:{buffer:b,size:m.desc.byteLength}}];
  if(m.desc.tableBinding!==undefined)entries.push({binding:m.desc.tableBinding,resource:{buffer:mouthTable}});
  for(const t of m.desc.textures){
   const array=t.type==='sampler2DArray';
   entries.push({binding:t.binding,resource:(array?defaultArray:default2d).gpu.createView({dimension:array?'2d-array':'2d'})},
    {binding:t.binding+1,resource:sampler(defaultOptions)});
  }
  device.queue.writeBuffer(b,0,bytes);
  const vertex=device.createBuffer({size:512,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(vertex,0,new Float32Array([-1,-1,1,-1,1,1,-1,-1,1,1,-1,1]));
  pass.setPipeline(pipeline);
  // Gecko requires the default blend constant to be set explicitly.
  if(v.blend)pass.setBlendConstant([0,0,0,0]);
  const group=device.createBindGroup({layout:m.group,entries});
  pass.setBindGroup(0,group,[0]);
  for(let i=0;i<v.attrs.length;i++)pass.setVertexBuffer(i,vertex);
  pass.draw(6);
  pass.end();
  try{
   device.queue.submit([encoder.finish()]);
   await device.queue.onSubmittedWorkDone();
  }finally{
   color.gpu.destroy();depth?.gpu.destroy();b.destroy();vertex.destroy();
  }
 }
 async function compile(variant,warm=false){
  const cacheKey=key(variant);
  const pipeline=pipelines.get(cacheKey)??await device.createRenderPipelineAsync(pipelineSpec(variant));
  pipelines.set(cacheKey,pipeline);
  if(modules.get(variant.id).neck)await neckPipeline(variant,true);
  if(warm)await prime(variant,pipeline);
 }
 function loadMouthSources(){
  if(!loadMouth)return Promise.resolve();
  return mouthSources??=Promise.resolve().then(()=>loadMouth(signal)).then(({descriptors,tableBytes})=>{
    scene.tableBytes=tableBytes;
    for(const {id,vertex,fragment,tableBinding} of descriptors)Object.assign(scene.descriptors[id],{vertex,fragment,tableBinding});
   }).catch(error=>{
    mouthSources=undefined;
    throw error;
   });
 }
 function warmMouthWorker(shared){
  if(shared&&sharedMouthReady)return sharedMouthReady;
  const pending=warmInWorker({
   constants:scene.constants,tableBytes:scene.tableBytes,
   descriptors:scene.descriptors.map(d=>d.mouth?d:{id:d.id,mouth:false}),
   variants:scene.variants.filter(isMouth),
  },warmSignal,workerURL,shared);
  if(shared)sharedMouthReady=pending;
  return pending;
 }
 function startModules(descriptors){
  for(const d of descriptors){
   if(modules.has(d.id))continue;
   const entries=[{binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage',hasDynamicOffset:true,minBindingSize:d.byteLength}}];
   for(const t of d.textures){
    const visibility=t.stages.reduce((x,stage)=>x|(stage==='vert'?GPUShaderStage.VERTEX:GPUShaderStage.FRAGMENT),0);
    entries.push({binding:t.binding,visibility,texture:{sampleType:'float',viewDimension:t.type==='sampler2DArray'?'2d-array':'2d'}},
     {binding:t.binding+1,visibility,sampler:{type:'filtering'}});
   }
   if(d.tableBinding!==undefined){
    if(!mouthTable){
     const bytes=Uint8Array.from(atob(scene.tableBytes),value=>value.charCodeAt(0));
     mouthTable=device.createBuffer({label:'Mouth curve tables',size:bytes.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
     device.queue.writeBuffer(mouthTable,0,bytes);
    }
    entries.push({binding:d.tableBinding,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}});
   }
   const record={desc:d};
   if(d.neckFragment){
    const group=device.createBindGroupLayout({entries});
    record.neck={group,layout:device.createPipelineLayout({bindGroupLayouts:[group]}),
     modeOffset:d.fields.find(field=>field.name==='mode').offset,
     shirtBandModeOffset:d.neckShirtFacing?d.fields.find(field=>field.name==='shirtBandMode').offset:undefined,
     hasJewelsOffset:d.fields.find(field=>field.name==='hasJewels')?.offset,
     pipelines:new Map(),directPipelines:new Map()};
    entries.push({binding:neckBinding,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'unfilterable-float'}});
   }
   record.group=device.createBindGroupLayout({entries});
   record.layout=device.createPipelineLayout({bindGroupLayouts:[record.group]});
   modules.set(d.id,record);
  }
 }
 signal.addEventListener('abort',dispose,{once:true});
 try{
  const data=warmScene??Promise.resolve().then(()=>loadScene(signal));
  let encoderReady;
  const deviceReady=openDevice(signal,display&&colorCompression).then(({device:next,codecs})=>{
   if(disposed){next.destroy();throw signal.reason??Error('Rendu WebGPU fermé');}
   device=next;
   device.addEventListener('uncapturederror',event=>reportFault(event.error));
   device.lost.then(info=>{if(info.reason!=='destroyed')reportFault(Error(info.message));});
   if(codecs.length)encoderReady=selectColorEncoder(device,codecs,signal);
  });
  const [catalogue]=await Promise.all([data,deviceReady]);
  scene={...catalogue,descriptors:catalogue.descriptors.map(descriptor=>({...descriptor}))};
  if(sparseHair){
   for(const descriptor of scene.descriptors){
    if(descriptor.fragment&&descriptor.textures.some(texture=>texture.name==='hairPhotos')){
     descriptor.fragment=sparseAngularHairShader(descriptor.fragment);
    }
   }
  }
  signal.throwIfAborted();
  C={...scene.constants,NO_ERROR:0,ZERO:0,ONE:1,FRAMEBUFFER_BINDING:36006,DRAW_FRAMEBUFFER_BINDING:36006};
  default2d=texture(1,1,'rgba8unorm');defaultArray=texture(1,1,'rgba8unorm');
  const variants=scene.variants.map(translateVariant);
  const oral=variants.filter(isMouth);
  prepareMouth=async(backgroundWarmup=true)=>{
   if(display)await loadMouthSources();
   if(warmSignal&&backgroundWarmup){
    try{
     await warmInBackground(warmMouthWorker,warmSignal);
    }
    catch(error){
     warmSignal.throwIfAborted();
     console.warn('Préchauffage WebGPU sur le worker',error);
    }
   }
   signal.throwIfAborted();
   startModules(scene.descriptors.filter(isMouth));
   // Limit compiler contention while the visible canvases are still loading.
   if(!display&&sharedWorkerScope)for(const variant of oral)await compile(variant);
   for(const [index,variant] of oral.entries()){
    await compile(variant,true);
    if(paceMouth&&index+1<oral.length){
     await letPortraitsPresent();
     signal.throwIfAborted();
     if(fault)throw fault;
    }
   }
   if(fault)throw fault;
  };
  if(display){
   outputFormat=navigator.gpu.getPreferredCanvasFormat();
   if(poseLighting)lightBuffer=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
   if(unifiedPhotoBody)mobileOutput=createMobilePortraitOutput(device,outputFormat,lightSource,lightBuffer);
   startModules(scene.descriptors.filter(d=>!isMouth(d)));
   const preview=device.createShaderModule({code:previewSource});
   const presentationPipeline=module=>device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',targets:[{format:outputFormat}]}});
   const previewReady=presentationPipeline(preview);
   const mirrorReady=mirrorPreview?presentationPipeline(device.createShaderModule({code:mirrorSource})):undefined;
   basicReady=Promise.all(variants.filter(variant=>!isMouth(variant)).map(variant=>compile(variant)));
   void basicReady.catch(reportFault);
   [showPipeline,mirrorPipeline,colorEncoder]=await Promise.all([previewReady,mirrorReady,encoderReady]);
   if(colorEncoder&&!device.features.has('texture-compression-unaligned'))colorBlockSize=4;
   showGroupLayout=showPipeline.getBindGroupLayout(0);
   if(mirrorPipeline){
    mirrorLayout=mirrorPipeline.getBindGroupLayout(0);
    mirrorSampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
   }
   if(!deferBasicPipelines)await basicReady;
  }
  if(fault)throw fault;
 }catch(error){
  dispose();
  throw error;
 }

 function rgbaData(pixels,width,height,channels,store,alignment=4){
  const bpe=pixels.BYTES_PER_ELEMENT;
  const length=(store.rowLength||width)*channels;
  const stride=align(length*bpe,alignment)/bpe;
  const skip=store.skipRows*stride+store.skipPixels*channels;
  if(!store.flip&&stride===width*channels&&!skip)return pixels;
  const out=new pixels.constructor(width*height*channels);
  for(let y=0;y<height;y++){
   const src=skip+(store.flip?height-1-y:y)*stride;
   out.set(pixels.subarray(src,src+width*channels),y*width*channels);
  }
  return out;
 }

 class PortraitGPU {
  constructor(canvas,settings){
   this.canvas=canvas;this.settings=settings;
   this.storageRing=device.createBuffer({size:uniformBatchBytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
   this.submission=0;
   this.uniformUpload=new Uint8Array(uniformBatchBytes);
   this.uniformSize=0;
   Object.assign(this,C);
   this.enabled=new Set([C.DITHER]);this.program=null;this.bound2D=[];this.boundArrays=[];this.vao={attrs:{},index:null};
   this.textureUnit=0;this.read=null;this.draw=null;this.renderbuffer=null;this.arrayBuffer=null;
   this.state={blend:[1,0,1,0],eq:[C.FUNC_ADD,C.FUNC_ADD],constant:[0,0,0,0],depth:C.LESS,depthWrite:true,mask:[true,true,true,true],front:C.CCW,cull:C.BACK};
   this.viewportValues=[0,0,canvas.width,canvas.height];this.scissorValues=[0,0,canvas.width,canvas.height];
   this.clearValues={r:0,g:0,b:0,a:0};this.clearZ=1;
   this.store=new Map([[C.PACK_ALIGNMENT,4],[C.UNPACK_ALIGNMENT,4],[C.UNPACK_COLORSPACE_CONVERSION_WEBGL,C.BROWSER_DEFAULT_WEBGL]]);
   this.programIds=new Map(scene.descriptors.flatMap(d=>(d.sourceKeys??[d.sourceKey]).map(key=>[key,d.id])));
   this.baseTargets=new Map();
   this.neckTargets=new Map();
   if(mobileOutput)this.setMobileFrontHair=(plate,size,clippedLeft,clippedRight,revision)=>{
    this.nextFrontHair={plate,size,clippedLeft,clippedRight,revision};
   };
  }
  get drawingBufferWidth(){return this.canvas.width;}
  get drawingBufferHeight(){return this.canvas.height;}
  get colorBlockSize(){return colorBlockSize;}
  renderForCapture(view,render){
   // A synchronous snapshot needs a fresh canvas texture in this task.
   const previous=captureView;
   captureView=view;
   try{return render();}
   finally{captureView=previous;}
  }
  getExtension(){return null;}
  getContextAttributes(){return this.settings;}
  isContextLost(){return Boolean(fault);}
  getError(){return C.NO_ERROR;}
  getInternalformatParameter(){return new Int32Array([2,1]);}
  getParameter(name){
   switch(name){
    case C.MAX_TEXTURE_SIZE:case C.MAX_RENDERBUFFER_SIZE:return device.limits.maxTextureDimension2D;
    case C.MAX_ARRAY_TEXTURE_LAYERS:return device.limits.maxTextureArrayLayers;
    case C.MAX_TEXTURE_IMAGE_UNITS:return device.limits.maxSampledTexturesPerShaderStage;
    case C.ACTIVE_TEXTURE:return C.TEXTURE0+this.textureUnit;
    case C.TEXTURE_BINDING_2D:return this.bound2D[this.textureUnit]??null;
    case C.ARRAY_BUFFER_BINDING:return this.arrayBuffer;
    case C.CURRENT_PROGRAM:return this.program;
    case C.VERTEX_ARRAY_BINDING:return this.vao;
    case C.FRAMEBUFFER_BINDING:return this.draw;
    case C.READ_FRAMEBUFFER_BINDING:return this.read;
    case C.READ_BUFFER:return this.read?C.COLOR_ATTACHMENT0:C.BACK;
    case C.BLEND_COLOR:return this.state.constant;
    case C.BLEND_SRC_RGB:return this.state.blend[0];
    case C.BLEND_DST_RGB:return this.state.blend[1];
    case C.BLEND_SRC_ALPHA:return this.state.blend[2];
    case C.BLEND_DST_ALPHA:return this.state.blend[3];
    case C.PIXEL_PACK_BUFFER_BINDING:return null;
    case C.UNPACK_FLIP_Y_WEBGL:case C.UNPACK_PREMULTIPLY_ALPHA_WEBGL:return this.store.get(name)??false;
    default:if(this.store.has(name))return this.store.get(name);
   }
   throw Error('WebGPU portrait renderer has no getParameter '+name);
  }
  getShaderPrecisionFormat(){return {rangeMin:127,rangeMax:127,precision:23};}
  createShader(type){return {type};}
  shaderSource(shader,source){
   shader.source=source;
  }
  compileShader(){}
  deleteShader(){}
  getShaderInfoLog(){return '';}
  getShaderParameter(){return true;}
  createProgram(){return {shaders:[],attrs:{},fields:new Map(),textures:new Map(),uniforms:new Map(),groups:[]};}
  attachShader(program,shader){program.shaders.push(shader);}
  bindAttribLocation(program,location,name){program.attrs[name]=location;}
  linkProgram(program){
   const vertex=program.shaders.find(s=>s.type===C.VERTEX_SHADER)?.source;
   const fragment=program.shaders.find(s=>s.type===C.FRAGMENT_SHADER)?.source;
   const id=this.programIds.get(shaderKey(vertex,fragment));
   if(id===undefined)throw Error('Shader absent du catalogue WebGPU des portraits ('+shaderKey(vertex,fragment)+')');
   const m=modules.get(id)??{desc:scene.descriptors[id]};
   program.id=id;program.module=m;program.uniformBytes=new Uint8Array(m.desc.byteLength);
   program.locations=Object.values(m.desc.attributes).sort((a,b)=>a-b);
   program.uniformView=new DataView(program.uniformBytes.buffer);
   for(const f of m.desc.fields)program.fields.set(f.name,f);
   for(const t of m.desc.textures)program.textures.set(t.name,t);
  }
  useProgram(p){this.program=p;}
  deleteProgram(program){
   if(program)program.groups.length=0;
  }
  getProgramParameter(p,which){if(which===C.LINK_STATUS)return p.module!==undefined;if(which===C.ACTIVE_UNIFORMS)return p.fields.size+p.textures.size;return true;}
  getProgramInfoLog(){return '';}
  getAttribLocation(p,name){return p.attrs[name]??p.module.desc.attributes[name]??-1;}
  getUniformLocation(p,name){
   const match=/^(\w+)(?:\[(\d+)\])?$/.exec(name);
   if(!match)return null;
   const field=p.fields.get(match[1]),texture=p.textures.get(match[1]);
   if(texture)return {p,texture};
   const index=Number(match[2]??0);
   if(!field||index>=field.count)return null;
   const {type,count,components,stride}=field;
   const setter=type==='bool'?'setUint32':(type==='int'||type.startsWith('ivec'))?'setInt32':'setFloat32';
   return {p,offset:field.offset+index*stride,length:(count-index)*components,components,stride,setter};
  }
  uniformScalar(u,value){
   if(!u)return;
   if(u.texture)u.p.uniforms.set(u.texture.name,value);
   else u.p.uniformView[u.setter](u.offset,value,true);
  }
  uniform(u,values){
   if(!u)return;
   if(u.texture){u.p.uniforms.set(u.texture.name,values[0]);return;}
   const {components,stride,offset,setter}=u,limit=Math.min(values.length,u.length);
   const view=u.p.uniformView;
   for(let i=0,at=offset;i<limit;at+=stride){
    const count=Math.min(components,limit-i);
    for(let j=0;j<count;j++)view[setter](at+4*j,values[i++],true);
   }
  }
  uniform1i(u,x){this.uniformScalar(u,x);} uniform1f(u,x){this.uniformScalar(u,x);}
  uniform2f(u,x,y){this.uniform(u,[x,y]);} uniform3f(u,x,y,z){this.uniform(u,[x,y,z]);}
  uniform4f(u,x,y,z,w){this.uniform(u,[x,y,z,w]);}
  uniform1fv(u,a){this.uniform(u,a);} uniform2fv(u,a){this.uniform(u,a);}
  uniform3fv(u,a){this.uniform(u,a);} uniform4fv(u,a){this.uniform(u,a);}
  uniformMatrix3fv(u,transpose,a){this.uniform(u,a);}
  uniform1iv(u,a){this.uniform(u,a);} uniform2iv(u,a){this.uniform(u,a);}
  uniform3iv(u,a){this.uniform(u,a);} uniform4iv(u,a){this.uniform(u,a);}
  createVertexArray(){return {attrs:{},index:null};}
  bindVertexArray(vao){this.vao=vao??(this.defaultVao??={attrs:{},index:null});}
  deleteVertexArray(){}
  createBuffer(){return {slots:[]};}
  bindBuffer(target,b){if(target===C.ARRAY_BUFFER)this.arrayBuffer=b;if(target===C.ELEMENT_ARRAY_BUFFER)this.vao.index=b;}
  deleteBuffer(buffer){
   if(!buffer?.slots.length)return;
   this.flush();
   for(const slot of buffer.slots)slot.gpu.destroy();
   buffer.slots.length=0;buffer.current=null;
  }
  bufferData(target,data){
   const buffer=target===C.ARRAY_BUFFER?this.arrayBuffer:this.vao.index;
   const bytes=ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):new Uint8Array(data);
   const size=align(bytes.length,4)||4;
   const padded=size===bytes.length?bytes:new Uint8Array(size);
   if(padded!==bytes)padded.set(bytes);
   // A queued draw keeps its slot until the command buffer is submitted.
   // Across submissions, queue order protects the earlier draws from writes.
   let slot=buffer.slots.find(candidate=>candidate.used!==this.submission);
   if(!slot){
    slot={capacity:0};
    buffer.slots.push(slot);
   }
   if(slot.capacity<size){
    slot.gpu?.destroy();
    slot.gpu=device.createBuffer({size,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
    slot.capacity=size;
   }
   buffer.current=slot;
   slot.length=size;
   device.queue.writeBuffer(slot.gpu,0,padded);
  }
  enableVertexAttribArray(){}
  disableVertexAttribArray(){}
  vertexAttribPointer(location,n,type,normalized,stride,offset){
   if(type!==C.FLOAT||normalized)throw Error('Unsupported portrait attribute');
   this.vao.attrs[location]={n,stride:stride||4*n,offset,buffer:this.arrayBuffer};
  }
  createTexture(){return {options:{...defaultOptions}};}
  activeTexture(unit){this.textureUnit=unit-C.TEXTURE0;}
  textureUnits(target){
   if(target===C.TEXTURE_2D)return this.bound2D;
   if(target===C.TEXTURE_2D_ARRAY)return this.boundArrays;
   this.otherBindings??=new Map();
   let units=this.otherBindings.get(target);
   if(!units){units=[];this.otherBindings.set(target,units);}
   return units;
  }
  bindTexture(target,t){this.textureUnits(target)[this.textureUnit]=t;}
  textureBinding(target){return this.textureUnits(target)[this.textureUnit];}
  deleteTexture(t){if(t?.gpu){this.flush();t.gpu.destroy();t.destroyed=true;}}
  texParameteri(target,name,value){
   const t=this.textureBinding(target);
   if(!t)return;
   const k=({[C.TEXTURE_MIN_FILTER]:'min',[C.TEXTURE_MAG_FILTER]:'mag',[C.TEXTURE_WRAP_S]:'wrapS',[C.TEXTURE_WRAP_T]:'wrapT'})[name];
   if(k&&t.options[k]!==value){t.options[k]=value;t.options.gpuSampler=undefined;}
  }
  allocate(t,internal,w,h,layers=1,sample=1){
   const format=gpuFormat(internal);
   if(!format)throw Error('Unknown portrait texture format '+internal);
   if(t.gpu){this.flush();t.gpu.destroy();}
   const options=t.options??{...defaultOptions};
   if(t.colorUpload&&format==='rgba8unorm'&&sample===1&&colorEncoder.supports(w,h,layers)){
    Object.assign(t,{gpu:null,view:null,arrayView:null,width:w,height:h,format,count:sample,layers,options});
    t.colorUpload.pending=true;
    return;
   }
   Object.assign(t,texture(w,h,format,sample,layers),{options});
   t.arrayView=layers>1?t.gpu.createView({dimension:'2d-array'}):undefined;
  }
  uploadColorTexture(t,write){
   if(!colorEncoder){write();return;}
   const upload=t.colorUpload={pending:false,pixels:null,scratch:null};
   try{
    write();
    if(!upload.pending)return;
    const {width,height,layers}=t;
    const gpu=device.createTexture({label:'Queen compressed color',size:dims(width,height,layers),format:colorEncoder.format,
     usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    t.gpu=gpu;
    t.view=gpu.createView({dimension:'2d',arrayLayerCount:1});
    t.arrayView=layers>1?gpu.createView({dimension:'2d-array'}):undefined;
    this.flush();
    if(!upload.pixels)upload.pixels=upload.scratch=this.acquireColorUpload(width*height*layers*4);
    colorEncoder.encode(gpu,position(0,0),width,height,layers,upload.pixels);
    return Math.ceil(width/4)*Math.ceil(height/4)*16*layers;
   }finally{
    if(upload.scratch)this.releaseColorUpload(upload.scratch);
    delete t.colorUpload;
   }
  }
  acquireColorUpload(size){
   const scratch=this.colorUploadScratch;
   this.colorUploadScratch=undefined;
   if(!scratch||scratch.length<size)return new Uint8Array(size);
   scratch.fill(0,0,size);
   return scratch;
  }
  releaseColorUpload(scratch){
   // writeBuffer has already copied the input. Keep the largest temporary
   // array for the current batch of atlas uploads, then drop it before idle.
   if(!this.colorUploadReleaseQueued){
    this.colorUploadReleaseQueued=true;
    queueMicrotask(()=>{
     this.colorUploadScratch=undefined;
     this.colorUploadReleaseQueued=false;
    });
   }
   if(!this.colorUploadScratch||scratch.length>this.colorUploadScratch.length)this.colorUploadScratch=scratch;
  }
  isCompressedColor(t){return !!colorEncoder&&t.gpu?.format===colorEncoder.format;}
  texStorage2D(target,levels,internal,w,h){this.allocate(this.textureBinding(target),internal,w,h);}
  texStorage3D(target,levels,internal,w,h,layers){this.allocate(this.textureBinding(target),internal,w,h,layers);}
  uploadAngularHair(texture,layers,region){
   if(!sparseHair)return 0;
   const packed=packSparseAngularHair(layers,768,region);
   if(!packed)return 0;
   const {width,height,pixels}=packed;
   this.allocate(texture,C.RGBA8,width,height,layers.length);
   this.upload(texture,0,0,0,width,height,layers.length,pixels);
   return pixels.byteLength;
  }
  texImage2D(target,level,internal,w,h,border,format,type,source){
   if(arguments.length===6){source=border;w=source.width;h=source.height;}
   const t=this.textureBinding(target);
   this.allocate(t,internal,w,h);
   if(source)this.upload(t,0,0,0,w,h,1,source);
  }
  texSubImage2D(target,level,x,y,w,h,format,type,source,offset=0){
   if(arguments.length===7){source=format;h=source.height;w=source.width;}
   this.upload(this.textureBinding(target),x,y,0,w,h,1,ArrayBuffer.isView(source)?source.subarray(offset):source);
  }
  texSubImage3D(target,level,x,y,z,w,h,layers,format,type,source,offset=0){
   this.upload(this.textureBinding(target),x,y,z,w,h,layers,ArrayBuffer.isView(source)?source.subarray(offset):source);
  }
  upload(t,x,y,z,w,h,layers,source){
   if(!ArrayBuffer.isView(source)){
    // The accessory painter supplies a small 2D canvas. Snapshot it before
    // the next stamp can change its pixels.
    source=source.getContext('2d').getImageData(0,0,w,h).data;
    if(this.store.get(C.UNPACK_PREMULTIPLY_ALPHA_WEBGL)){
     for(let i=0;i<source.length;i+=4){
      const alpha=source[i+3]/255;
      source[i]=Math.round(source[i]*alpha);
      source[i+1]=Math.round(source[i+1]*alpha);
      source[i+2]=Math.round(source[i+2]*alpha);
     }
    }
   }
   const flip=!!this.store.get(C.UNPACK_FLIP_Y_WEBGL);
   const channels=pixelBytes[t.format]/source.BYTES_PER_ELEMENT;
   const pixelStore={flip,rowLength:this.store.get(C.UNPACK_ROW_LENGTH)??0,skipPixels:this.store.get(C.UNPACK_SKIP_PIXELS)??0,skipRows:this.store.get(C.UNPACK_SKIP_ROWS)??0};
   const alignment=this.store.get(C.UNPACK_ALIGNMENT)??4;
   const staged=t.colorUpload;
   if(staged?.pending){
    const stride=layers===1?align((pixelStore.rowLength||w)*4,alignment):w*4;
    const skip=layers===1?pixelStore.skipRows*stride+pixelStore.skipPixels*4:0;
    const reverse=layers===1&&flip;
    if(!x&&!y&&!z&&w===t.width&&h===t.height&&layers===t.layers&&stride===w*4&&!skip&&!reverse){
     staged.pixels=source.subarray(0,w*h*layers*4);
    }
    else{
     if(!staged.scratch)staged.scratch=this.acquireColorUpload(t.width*t.height*t.layers*4);
     if(staged.pixels&&staged.pixels!==staged.scratch)staged.scratch.set(staged.pixels);
     const pixels=staged.pixels=staged.scratch;
     // Copy each chart directly into the encoder input; avoid allocating an
     // intermediate RGBA crop for every row-strided upload.
     for(let layer=0;layer<layers;layer++)for(let row=0;row<h;row++){
      const from=skip+(layer*h+(reverse?h-1-row:row))*stride;
      const to=(((z+layer)*t.height+y+row)*t.width+x)*4;
      pixels.set(source.subarray(from,from+w*4),to);
     }
    }
    return;
   }
   const data=layers===1?rgbaData(source,w,h,channels,pixelStore,alignment):source;
   if(this.commands||this.pendingClear)this.flush();
   if(this.isCompressedColor(t)){
    if(x%4||y%4||(w%4&&x+w!==t.width)||(h%4&&y+h!==t.height))throw Error('Unaligned compressed color update');
    colorEncoder.encode(t.gpu,{x,y,z},w,h,layers,data);
    return;
   }
   const destination={texture:t.gpu,origin:{x,y,z}},layout={bytesPerRow:w*pixelBytes[t.format],rowsPerImage:h},size=dims(w,h,layers);
   device.queue.writeTexture(destination,data,layout,size);
  }
  pixelStorei(k,v){this.store.set(k,v);}
  createRenderbuffer(){return {};}
  bindRenderbuffer(target,b){this.renderbuffer=b;}
  renderbufferStorage(target,internal,w,h){this.allocate(this.renderbuffer,internal,w,h);}
  renderbufferStorageMultisample(target,count,internal,w,h){this.allocate(this.renderbuffer,internal,w,h,1,count===2?4:count);}
  deleteRenderbuffer(r){this.deleteTexture(r);}
  createFramebuffer(){return {color:null,depth:null};}
  bindFramebuffer(target,f){if(target!==C.READ_FRAMEBUFFER)this.draw=f;if(target!==C.DRAW_FRAMEBUFFER)this.read=f;}
  attach(target,point,t){
   const f=target===C.READ_FRAMEBUFFER?this.read:this.draw;
   if(this.pendingClear?.target===f)this.applyPendingClear();
   if(this.activePass?.target===f)this.endPass();
   f[point===C.COLOR_ATTACHMENT0?'color':'depth']=t;
  }
  framebufferTexture2D(target,point,textureType,t){this.attach(target,point,t);}
  framebufferRenderbuffer(target,point,renderType,t){this.attach(target,point,t);}
  checkFramebufferStatus(){return C.FRAMEBUFFER_COMPLETE;}
  deleteFramebuffer(f){
   if(f&&this.pendingClear?.target===f)this.applyPendingClear();
   if(f?.mouthOverlay)this.deleteTexture(f.mouthOverlay.color);
  }
  readBuffer(){}
  viewport(...v){this.viewportValues=v;}
  scissor(...v){this.scissorValues=v;}
  enable(x){this.enabled.add(x);}
  disable(x){this.enabled.delete(x);}
  isEnabled(x){return this.enabled.has(x);}
  colorMask(...v){this.state.mask=v;}
  depthMask(x){this.state.depthWrite=x;}
  depthFunc(x){this.state.depth=x;}
  frontFace(x){this.state.front=x;}
  cullFace(x){this.state.cull=x;}
  blendFunc(a,b){this.state.blend=[a,b,a,b];}
  blendFuncSeparate(...v){this.state.blend=v;}
  blendEquation(a){this.state.eq=[a,a];}
  blendEquationSeparate(...v){this.state.eq=v;}
  blendColor(...v){this.state.constant=v;}
  clearColor(r,g,b,a){this.clearValues={r,g,b,a};}
  clearDepth(d){this.clearZ=d;}
  target(frame,needsDepth=false){
   if(frame)return frame;
   const w=this.canvas.width,h=this.canvas.height;
   const key=w+'x'+h;
   let target=this.baseTargets.get(key);
   if(target)this.baseTargets.delete(key);
   else{
    if(this.baseTargets.size===3){
     const oldest=this.baseTargets.keys().next().value;
     const previous=this.baseTargets.get(oldest);
     this.flush();
     previous.color.gpu.destroy();
     previous.depth?.gpu.destroy();
     this.baseTargets.delete(oldest);
    }
    target={color:texture(w,h,'rgba8unorm')};
   }
   // Composited bodies do not depth-test. A direct portrait can still opt in.
   if(needsDepth&&!target.depth){
    if(this.activePass?.target===target)this.endPass();
    target.depth=texture(w,h,'depth24plus');
   }
   this.baseTargets.set(key,target);
   return target;
  }
  releaseIdleSurfaces(){
   this.flush();
   for(const {color,depth} of this.baseTargets.values()){
    color.gpu.destroy();
    depth?.gpu.destroy();
   }
   this.baseTargets.clear();
   for(const target of this.neckTargets.values())target.gpu.destroy();
   this.neckTargets.clear();
  }
  neckTarget(width,height){
   const key=width+'x'+height;
   let target=this.neckTargets.get(key);
   if(target)this.neckTargets.delete(key);
   else{
    if(this.neckTargets.size===3){
     const oldest=this.neckTargets.keys().next().value;
     this.flush();
     this.neckTargets.get(oldest).gpu.destroy();
     this.neckTargets.delete(oldest);
    }
    const gpu=device.createTexture({size:{width,height},format:neckFormat,
     usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    target={gpu,view:gpu.createView()};
   }
   this.neckTargets.set(key,target);
   return target.view;
  }
  encoder(){return this.commands??=device.createCommandEncoder();}
  endPass(){
   if(this.activePass){this.activePass.pass.end();this.activePass=null;}
  }
  stageUniforms(bytes){
   let offset=align(this.uniformSize,device.limits.minStorageBufferOffsetAlignment);
   if(offset+bytes.byteLength>uniformBatchBytes){
    this.flush();
    offset=0;
   }
   const size=offset+bytes.byteLength;
   this.uniformUpload.set(bytes,offset);
   this.uniformSize=size;
   return offset;
  }
  flush(wait=false){
   if(!disposed)this.applyPendingClear();
   this.endPass();
   if(!this.commands||disposed)return;
   if(this.uniformSize){
    // Queue ordering lets the next batch reuse these offsets after submission.
    device.queue.writeBuffer(this.storageRing,0,this.uniformUpload.subarray(0,this.uniformSize));
    this.uniformSize=0;
   }
   const buffers=[this.commands.finish()];
   this.commands=null;
   this.submission++;
   device.queue.submit(buffers);
   if(wait)return device.queue.onSubmittedWorkDone();
  }
  beginPass(target,clear,resolveTarget){
   const mask=clear?.mask??0;
   const colorAttachment={view:target.color.view,loadOp:mask&C.COLOR_BUFFER_BIT?'clear':'load',storeOp:'store'};
   if(mask&C.COLOR_BUFFER_BIT)colorAttachment.clearValue=clear.color;
   if(resolveTarget)colorAttachment.resolveTarget=resolveTarget;
   const desc={colorAttachments:[colorAttachment]};
   if(target.depth){
    const depthLoadOp=mask&C.DEPTH_BUFFER_BIT?'clear':'load';
    desc.depthStencilAttachment={view:target.depth.view,depthLoadOp,depthStoreOp:'store'};
    if(depthLoadOp==='clear')desc.depthStencilAttachment.depthClearValue=clear.depth;
   }
   return this.encoder().beginRenderPass(desc);
  }
  applyPendingClear(){
   const clear=this.pendingClear;
   if(!clear)return;
   this.pendingClear=null;
   this.beginPass(clear.target,clear).end();
  }
  pass(target,resolveTarget){
   this.endPass();
   if(this.pendingClear?.target===target&&!resolveTarget){
    const clear=this.pendingClear;
    this.pendingClear=null;
    return this.beginPass(target,clear);
   }
   this.applyPendingClear();
   return this.beginPass(target,null,resolveTarget);
  }
  // Fold the clear into the next draw on this target. Copies and attachment
  // changes materialize it first, even if the target never receives a draw.
  clear(mask){
   const target=this.target(this.draw,Boolean(mask&C.DEPTH_BUFFER_BIT));
   mask&=C.COLOR_BUFFER_BIT|(target.depth?C.DEPTH_BUFFER_BIT:0);
   if(!mask)return;
   this.endPass();
   if(this.pendingClear?.target!==target)this.applyPendingClear();
   const clear=this.pendingClear??={target,mask:0};
   clear.mask|=mask;
   if(mask&C.COLOR_BUFFER_BIT){
    target.mouthRendered=false;
    clear.color=this.clearValues;
   }
   if(mask&C.DEPTH_BUFFER_BIT)clear.depth=this.clearZ;
  }
  blitFramebuffer(x,y,w,h,dx,dy,dw,dh,mask){
   const from=this.target(this.read),to=this.target(this.draw);
   if(x||y||dx||dy||w!==dw||h!==dh||mask!==C.COLOR_BUFFER_BIT)throw Error('Unsupported portrait framebuffer blit');
   // A color resolve can run before a depth-only clear. Fold that clear into
   // the next depth attachment instead of submitting an empty render pass.
   if(this.pendingClear?.mask&C.COLOR_BUFFER_BIT)this.applyPendingClear();
   this.endPass();
   if(from.mouthRendered){
    const overlay=from.mouthOverlay.color;
    // Both surfaces are equal RGBA targets. Hand the completed mouth surface
    // to the compositor, and keep the former resolved surface for next time.
    [overlay.gpu,to.color.gpu]=[to.color.gpu,overlay.gpu];
    [overlay.view,to.color.view]=[to.color.view,overlay.view];
    from.mouthRendered=false;
   }else if(from.color.count>1)this.beginPass({color:from.color},null,to.color.view).end();
   else this.encoder().copyTextureToTexture({texture:from.color.gpu},{texture:to.color.gpu},dims(w,h));
  }
  copyTexSubImage2D(target,level,dx,dy,x,y,w,h){
   this.applyPendingClear();
   this.endPass();
   const from=this.target(this.read).color,to=this.textureBinding(target);
   this.encoder().copyTextureToTexture({texture:from.gpu,origin:position(x,y)},{texture:to.gpu,origin:position(dx,dy)},dims(w,h));
  }
  variant(target,mode){
   const s=this.state,p=this.program;
   const attrs=p.locations.map(loc=>{
    const a=this.vao.attrs[loc];
    if(!a)throw Error('Missing vertex attribute '+loc);
    return [loc,a.n,a.stride,a.offset];
   });
   return {id:p.id,mode,color:target.color.format,samples:target.color.count,depth:target.depth?.format??null,
    test:this.enabled.has(C.DEPTH_TEST),depthCompare:s.depth,depthWrite:s.depthWrite,
    blend:this.enabled.has(C.BLEND)?s.blend:null,eq:s.eq,cull:this.enabled.has(C.CULL_FACE)?s.cull:null,front:s.front,mask:s.mask,attrs};
  }
  bindGroup(program,entries){
   const groups=program.groups;
   // The storage buffer is fixed for this context. Each draw supplies its offset separately.
   for(let index=groups.length-1;index>=0;index--){
    const cached=groups[index];
    let i=1;
    while(i<entries.length&&entries[i].resource===cached.entries[i].resource)i++;
    if(i===entries.length){
     if(index!==groups.length-1){groups.splice(index,1);groups.push(cached);}
     return cached.group;
    }
   }
   if(groups.length===24)groups.shift();
   const group=device.createBindGroup({layout:program.module.group,entries});
   groups.push({entries,group});
   return group;
  }
  drawCommand(mode,first,count,indexType,instances=1){
   const nativeTarget=this.target(this.draw,this.enabled.has(C.DEPTH_TEST)),p=this.program;
   let target=nativeTarget;
   if(isMouth(p)&&target.color.count>1){
    const {width,height,format}=target.color;
    const overlay=target.mouthOverlay??={color:texture(width,height,format)};
    this.pass({color:target.color},overlay.color.view).end();
    target.mouthRendered=true;
    target=overlay;
   }
   const v=this.variant(target,mode);
   if(!p.module.layout){
    if(!modules.has(p.id))startModules([p.module.desc]);
    p.module=modules.get(p.id);
   }
   const {byteLength:size,viewportOffset,textures,tableBinding}=p.module.desc;
   let [x,y,w,h]=this.viewportValues;
   const {width,height}=target.color;
   const uniforms=p.uniformView;
   const neck=p.module.neck;
   const portraitMode=neck&&uniforms.getInt32(neck.modeOffset,true);
   const directNeck=mobileOutput&&v.samples===1&&!v.depth&&portraitMode===2&&neck.hasJewelsOffset!==undefined&&
    !uniforms.getUint32(neck.hasJewelsOffset,true)&&directNeckPipeline(v);
   const pipeline=directNeck||needPipeline(v);
   const drawNeck=!directNeck&&(portraitMode===2||portraitMode===6||portraitMode===8||
    portraitMode===7&&neck.shirtBandModeOffset!==undefined&&uniforms.getInt32(neck.shirtBandModeOffset,true)===2);
   const neckView=neck&&!directNeck&&this.neckTarget(drawNeck?width:1,drawNeck?height:1);
   if(x<0||y<0||x+w>width||y+h>height){
    // The shoulder strip keeps the full body projection and crops against a
    // shorter texture. Encode that viewport in clip space on WebGPU.
    uniforms.setFloat32(viewportOffset,w/width,true);
    uniforms.setFloat32(viewportOffset+4,h/height,true);
    uniforms.setFloat32(viewportOffset+8,(2*x+w-width)/width,true);
    uniforms.setFloat32(viewportOffset+12,(height-2*y-h)/height,true);
    x=0;y=0;w=width;h=height;
   }else{
    uniforms.setFloat32(viewportOffset,1,true);
    uniforms.setFloat32(viewportOffset+4,1,true);
    uniforms.setFloat32(viewportOffset+8,0,true);
    uniforms.setFloat32(viewportOffset+12,0,true);
   }
   const entries=[{binding:0,resource:{buffer:this.storageRing,size}}];
   if(tableBinding!==undefined)entries.push({binding:tableBinding,resource:{buffer:mouthTable}});
   for(const t of textures){
    const isArray=t.type==='sampler2DArray';
    const unit=p.uniforms.get(t.name)??0;
    const source=(isArray?this.boundArrays:this.bound2D)[unit];
    const gpu=source?.gpu?source:(isArray?defaultArray:default2d);
    const view=isArray?(gpu.arrayView??=gpu.gpu.createView({dimension:'2d-array'})):gpu.view;
    entries.push({binding:t.binding,resource:view},{binding:t.binding+1,resource:sampler(gpu.options)});
   }
   const uniformOffset=this.stageUniforms(p.uniformBytes);
   const neckProgram=(directNeck||drawNeck)?(p.neckProgram??={module:neck,groups:[]}):null;
   if(drawNeck){
    this.endPass();
    if(this.pendingClear?.target!==target)this.applyPendingClear();
    const prepass=this.encoder().beginRenderPass({colorAttachments:[{view:neckView,loadOp:'clear',storeOp:'store'}]});
    this.encodeDraw(prepass,neckPipeline(v),this.bindGroup(neckProgram,entries),uniformOffset,[x,y,w,h],target.color,v,first,count,indexType,instances,false);
    prepass.end();
   }
   const bindings=neck&&!directNeck?[...entries,{binding:neckBinding,resource:neckView}]:entries;
   const group=this.bindGroup(directNeck?neckProgram:p,bindings);
   let pass=this.activePass?.target===target?this.activePass.pass:undefined;
   if(!pass){
    pass=this.pass(target);
    this.activePass={target,pass};
   }
   this.encodeDraw(pass,pipeline,group,uniformOffset,[x,y,w,h],target.color,v,first,count,indexType,instances,true);
  }
  encodeDraw(pass,pipeline,group,uniformOffset,viewport,{width,height},v,first,count,indexType,instances,blend){
   pass.setPipeline(pipeline);
   pass.setBindGroup(0,group,[uniformOffset]);
   pass.setViewport(...viewport,0,1);
   if(this.enabled.has(C.SCISSOR_TEST)){
    const [sx,sy,sw,sh]=this.scissorValues;
    const left=Math.max(0,Math.min(width,sx)),bottom=Math.max(0,Math.min(height,sy));
    pass.setScissorRect(left,bottom,Math.max(0,Math.min(width,sx+sw)-left),Math.max(0,Math.min(height,sy+sh)-bottom));
   }else pass.setScissorRect(0,0,width,height);
   if(blend&&v.blend?.some(x=>x===32771||x===32772))pass.setBlendConstant([this.state.constant[3],this.state.constant[3],this.state.constant[3],this.state.constant[3]]);
   else if(blend&&v.blend?.some(x=>x===32769||x===32770))pass.setBlendConstant(this.state.constant);
   for(const [i,[loc]] of v.attrs.entries()){
    const a=this.vao.attrs[loc],slot=a.buffer.current;
    slot.used=this.submission;
    pass.setVertexBuffer(i,slot.gpu,a.offset,slot.length-a.offset);
   }
   if(indexType){
    const slot=this.vao.index.current,format=indexType===C.UNSIGNED_INT?'uint32':'uint16';
    slot.used=this.submission;
    pass.setIndexBuffer(slot.gpu,format,first,slot.length-first);
    pass.drawIndexed(count,instances);
   }else pass.draw(count,1,first);
  }
  drawArrays(mode,first,count){this.drawCommand(mode,first,count);}
  drawElements(mode,count,type,offset){this.drawCommand(mode,offset,count,type);}
  drawElementsInstanced(mode,count,type,offset,instances){this.drawCommand(mode,offset,count,type,instances);}
  presentMirror(base){
   const {view,size}=mirror;
   if(view.width!==size||view.height!==size)view.width=view.height=size;
   if(!mirror.output){
    mirror.output=view.getContext('webgpu');
    if(!mirror.output)throw Error('Aperçu WebGPU indisponible');
    configureCanvas(mirror.output,view);
   }
   const pass=this.encoder().beginRenderPass({colorAttachments:[{view:drawable(mirror.output,view),loadOp:'clear',storeOp:'store'}]});
   base.mirrorGroup??=device.createBindGroup({layout:mirrorLayout,entries:[
    {binding:0,resource:base.color.view},{binding:1,resource:mirrorSampler},
    ...(lightBuffer?[{binding:2,resource:{buffer:lightBuffer}}]:[]),
   ]});
   const scale=size/Math.max(base.color.width,base.color.height);
   const width=base.color.width*scale,height=base.color.height*scale;
   pass.setViewport((size-width)/2,(size-height)/2,width,height,0,1);
   pass.setPipeline(mirrorPipeline);
   pass.setBindGroup(0,base.mirrorGroup);
   pass.draw(3);
   pass.end();
   mirror.pending=false;
  }
  present(output,view,cached,capture=false){
   this.applyPendingClear();
   this.endPass();
   const base=cached?.base??this.target(null);
   if(mobileOutput){
    if(!cached){
     cached={context:this,base,frontHair:this.nextFrontHair};
     cachedPortraits.set(view,cached);
     this.nextFrontHair=undefined;
    }
    cancelAnimationFrame(photoRequests.get(view)??0);
    photoRequests.delete(view);
   }
   const photo=mobileOutput?.frame(this.encoder(),view,base.color);
   const pass=this.encoder().beginRenderPass({colorAttachments:[{view:photo?.target??drawable(output,view),loadOp:'clear',storeOp:'store'}]});
   pass.setPipeline(photo?.pipeline??showPipeline);
   if(lightBuffer){
    const rotation=lightPoses.get(view)??neutralLight;
    const [x,y,z]=rotation;
    if(x!==lastLightX||y!==lastLightY||z!==lastLightZ){
     device.queue.writeBuffer(lightBuffer,0,rotation);
     lastLightX=x;lastLightY=y;lastLightZ=z;
    }
   }
   if(photo?.group)pass.setBindGroup(0,photo.group);
   else{
    base.presentation??=device.createBindGroup({layout:showGroupLayout,entries:[
     {binding:0,resource:base.color.view},...(lightBuffer?[{binding:1,resource:{buffer:lightBuffer}}]:[]),
    ]});
    pass.setBindGroup(0,base.presentation);
   }
   pass.draw(3);
   pass.end();
   if(mobileOutput)mobileFrontHair.present(this.encoder(),view,cached.frontHair,capture||captureView===view);
   if(mirror.source===view)this.presentMirror(base);
   const presented=this.flush(true);
   const flight=inFlight.get(view)??{count:0,presented:null};
   flight.count++;pendingFrames++;flight.presented=presented;
   inFlight.set(view,flight);
   presented.then(()=>{
    if(inFlight.get(view)!==flight)return;
    pendingFrames--;
    if(--flight.count===0)inFlight.delete(view);
    lastPresent?.set(view,presented);
    if(disposed||warmAfterViews===undefined)return;
    if(!painted.has(view)){
     painted.add(view);
     if(painted.size===1){
      const sources=loadMouthSources();
      // The dedicated-worker fallback can compete with the first portrait draws.
      const early=warmSignal&&typeof SharedWorker==='function'?sources.then(()=>warmMouthWorker(true)):sources;
      void early.catch(()=>{});
     }
     if(painted.size===warmAfterViews)prepareSpeech().catch(error=>{
      if(!disposed&&!fault)console.warn('Préchauffage de la parole indisponible',error);
     });
    }
   },reportFault);
  }
 }
 function prepareSpeech(backgroundWarmup=true){
  return mouthReady??=prepareMouth(backgroundWarmup).catch(error=>{
   mouthReady=undefined;
   throw error;
  });
 }
 function canRender(view){
  return !disposed&&!fault&&views.has(view)&&(captureView===view||!inFlight.has(view)||
   idleOverlap.has(view)&&inFlight.get(view).count<2&&pendingFrames<4);
 }
 function requestPhotoFrame(view){
  if(photoRequests.has(view)||!views.has(view)||fault||disposed||document.hidden)return;
  photoRequests.set(view,requestAnimationFrame(()=>{
   photoRequests.delete(view);
   const cached=cachedPortraits.get(view);
   if(!cached||!views.has(view)||fault||disposed||document.hidden||view.closest('[hidden]')||cached.frontHair?.plate.texture.destroyed)return;
   if(canRender(view))cached.context.present(views.get(view),view,cached);
   else requestPhotoFrame(view);
  }));
 }
 function dispose(){
  if(disposed)return;
  disposed=true;
  warmLifetime?.abort();
  signal.removeEventListener('abort',dispose);
  for(const frame of photoRequests.values())cancelAnimationFrame(frame);
  photoRequests.clear();
  for(const [view,context] of views){
   if(mobileOutput)mobileOutput.detach(view);
   else context.unconfigure();
   delete view.dataset.renderBackend;
  }
  views.clear();
  mirror.output?.unconfigure();
  inFlight.clear();
  painted.clear();
  mobileFrontHair?.dispose();
  mobileOutput?.dispose();
  device?.destroy();
 }
 return {
  cropMaterials:true,
  readyToDraw:()=>basicReady,
  waitForUploads:()=>device.queue.onSubmittedWorkDone(),
  createContext:(canvas,attributes)=>new PortraitGPU(canvas,attributes),
  attach(view){
   const context=mobileOutput?.context??view.getContext('webgpu');
   if(!context)throw Error('Surface WebGPU indisponible');
   if(mobileOutput){
    const request=()=>requestPhotoFrame(view);
    mobileOutput.attach(view,request);
    mobileFrontHair??=createMobileFrontHairOutput(device,outputFormat,configureCanvas,drawable,
     webKit?globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'):undefined);
    mobileFrontHair.attach(view,()=>{
     // DOM wardrobe and visibility changes are delivered before paint. Use
     // the current pose in the same turn so neither layer flashes uncovered.
     const cached=cachedPortraits.get(view);
     if(cached&&!disposed&&!fault&&!document.hidden&&!view.closest('[hidden]')&&
        view.queenPresentation?.parentElement===view.parentElement&&!cached.frontHair?.plate.texture.destroyed){
      cached.context.present(context,view,cached);
     }
    });
   }
   else configureCanvas(context,view);
   views.set(view,context);
   if(mobileOutput)view.capturePhotoPresentation=()=>{
    const cached=cachedPortraits.get(view);
    if(!cached||disposed||fault||cached.frontHair?.plate.texture.destroyed)return false;
    cached.context.present(context,view,cached,true);
    return true;
   };
   view.dataset.renderBackend='webgpu';
   return context;
  },
  detach(view){
   if(mobileOutput){
    cancelAnimationFrame(photoRequests.get(view)??0);
    photoRequests.delete(view);
    cachedPortraits.delete(view);
    mobileFrontHair?.detach(view);
    mobileOutput.detach(view);
   }else views.get(view)?.unconfigure();
   views.delete(view);
   pendingFrames-=inFlight.get(view)?.count??0;
   inFlight.delete(view);
   idleOverlap.delete(view);
   lightPoses.delete(view);
   painted.delete(view);
   delete view.dataset.renderBackend;
   if(mirror.source===view){mirror.source=null;mirror.pending=false;}
   if(!views.size){mirror.output?.unconfigure();mirror.output=null;}
  },
  setPreview(view,source,size){
   if(!mirrorPipeline||disposed)return;
   if(mirror.view===view&&mirror.source===source&&mirror.size===size)return;
   if(mirror.view!==view){mirror.output?.unconfigure();mirror.output=null;}
   Object.assign(mirror,{view,source,size,pending:!!source});
  },
  previewNeedsFrame:()=>mirror.pending,
  setLightingPose(view,yaw,pitch,roll){
   if(!lightBuffer||!views.has(view))return;
   let rotation=lightPoses.get(view);
   if(!rotation){rotation=new Float32Array(4);lightPoses.set(view,rotation);}
   const radians=degrees=>Math.max(-.20,Math.min(.20,degrees*Math.PI/180));
   rotation[0]=radians(pitch);rotation[1]=radians(-yaw);rotation[2]=radians(-roll);
  },
  setIdleFrameOverlap(view,enabled){
   if(enabled)idleOverlap.add(view);else idleOverlap.delete(view);
  },
  // Permit a second autonomous frame to overlap presentation. Once input or
  // speech takes over, wait for the pending frames before submitting again.
  canRender,
  canSubmitFrame:()=>!disposed&&!fault&&pendingFrames<4,
  whenPresented:view=>inFlight.get(view)?.presented,
  present:(context,view,output)=>context.present(output,view),
  prepareSpeech,
  prepareExpressions:()=>prepareSpeech(false),
  dispose,
 };
}

async function warmSceneInWorker(scene){
 let renderer;
 try{
  renderer=await createPortraitWebGpuRenderer(new AbortController().signal,{warmScene:scene});
  await renderer.prepareSpeech();
  return {};
 }catch(error){
  return {error:String(error)};
 }finally{
  renderer?.dispose();
 }
}

export function installPortraitWarmupWorker(){
 if(sharedWorkerScope){
  let warmup;
  self.onconnect=({ports:[port]})=>{
   port.onmessage=async ({data})=>{
    const job=warmup??=warmSceneInWorker(data);
    const result=await job;
    if(result.error&&warmup===job)warmup=undefined;
    port.postMessage(result);
    port.close();
   };
  };
 }else if(typeof DedicatedWorkerGlobalScope!=='undefined'&&globalThis instanceof DedicatedWorkerGlobalScope){
  self.addEventListener('message',async ({data})=>self.postMessage(await warmSceneInWorker(data)),{once:true});
 }
}
