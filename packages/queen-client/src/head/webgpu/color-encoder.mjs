import {bc7Shader} from './bc7-shader.mjs';
import {astcShader,astcTables} from './astc-shader.mjs';
import {etc2Shader} from './etc2-shader.mjs';

const codecs={
 bc7:{feature:'texture-compression-bc',format:'bc7-rgba-unorm',shader:bc7Shader},
 astc:{feature:'texture-compression-astc',format:'astc-4x4-unorm',shader:astcShader,tables:astcTables},
 etc2:{feature:'texture-compression-etc2',format:'etc2-rgba8unorm',shader:etc2Shader},
};

export function supportedColorCodecs(features,preference) {
 if(!preference)return [];
 // The portrait tests favor BC7 for quality and latency at the same block size.
 const order=preference===true||preference==='auto'?Object.keys(codecs):[].concat(preference);
 const candidates=order.map(name=>codecs[name]);
 return candidates.filter(codec=>codec&&features.has(codec.feature));
}
const align = (size, multiple) => Math.ceil(size / multiple) * multiple;
const uploadBlockBytes = 2 * 1024 * 1024;

/** Compile the first supported encoder that the device accepts. */
export async function selectColorEncoder(device,candidates,signal) {
 for(const codec of candidates){
  if(signal.aborted)return;
  const encoder=await createColorEncoder(device,codec).catch(()=>undefined);
  if(encoder)return encoder;
 }
}

/** Encode premultiplied RGBA into native, filterable 4×4 GPU color blocks. */
async function createColorEncoder(device, codec) {
 if(!device.features.has(codec.feature))return;
 const unaligned = device.features.has('texture-compression-unaligned');
 const limit = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize);
 device.pushErrorScope('validation');
 const shader = device.createShaderModule({label:'Queen color encoder '+codec.format,code:codec.shader});
 const pipelineRequest = device.createComputePipelineAsync({layout:'auto',compute:{module:shader,entryPoint:'main'}});
 const validation = device.popErrorScope();
 const [pipeline, error] = await Promise.all([pipelineRequest.catch(() => undefined), validation]);
 if (!pipeline || error) return;
 const layout = pipeline.getBindGroupLayout(0), queue = device.queue;
 const parameters = new Uint32Array(4);
 const tableData=codec.tables?.();
 const tables=tableData&&device.createBuffer({label:'Queen ASTC lookup tables',size:tableData.byteLength,
  usage:GPUBufferUsage.STORAGE,mappedAtCreation:true});
 if(tables){
  new Uint32Array(tables.getMappedRange()).set(tableData);
  tables.unmap();
 }
 let scratch;

 function acquire(inputSize,outputSize) {
  if(scratch && scratch.input.size>=inputSize && scratch.blocks.size>=outputSize) return scratch;
  const input=device.createBuffer({label:'Queen color source',size:inputSize,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const blocks=device.createBuffer({label:'Queen color blocks',size:outputSize,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const params=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const entries=[
   {binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:blocks}},{binding:2,resource:{buffer:params}},
  ];
  if(tables)entries.push({binding:3,resource:{buffer:tables}});
  const group=device.createBindGroup({layout,entries});
  return scratch={input,blocks,params,group,done:undefined};
 }

 return {
  format:codec.format,
  supports(width,height,layers) {
   return width*height*4*layers<=limit && align(Math.ceil(width/4)*16,256)*Math.ceil(height/4)*layers<=limit
    && (unaligned || (width%4===0 && height%4===0)) && width*height>4;
  },
  encode(texture, origin, width,height,layers,pixels) {
   const blocksWide=Math.ceil(width/4),blocksHigh=Math.ceil(height/4);
   const rowBytes=align(blocksWide*16,256);
   const inputBytes=width*height*4*layers;
   const slot=acquire(inputBytes,rowBytes*blocksHigh*layers);
   parameters.set([width,height,layers,rowBytes/16]);
   // Bound each transfer through the browser's WebGPU staging pool.
   for(let offset=0;offset<inputBytes;offset+=uploadBlockBytes)
    queue.writeBuffer(slot.input,offset,pixels.buffer,pixels.byteOffset+offset,Math.min(uploadBlockBytes,inputBytes-offset));
   queue.writeBuffer(slot.params,0,parameters);
   const commands=device.createCommandEncoder({label:'Queen compressed texture upload'});
   const pass=commands.beginComputePass();
   pass.setPipeline(pipeline);
   pass.setBindGroup(0,slot.group);
   pass.dispatchWorkgroups(Math.ceil(blocksWide/8),Math.ceil(blocksHigh/4),layers);
   pass.end();
   commands.copyBufferToTexture({buffer:slot.blocks,bytesPerRow:rowBytes,rowsPerImage:blocksHigh},
    {texture,origin},{width:blocksWide*4,height:blocksHigh*4,depthOrArrayLayers:layers});
   queue.submit([commands.finish()]);
   const done=slot.done=queue.onSubmittedWorkDone();
   const release=()=>{
    if(slot.done!==done)return;
    if(scratch===slot)scratch=undefined;
    slot.input.destroy();slot.blocks.destroy();slot.params.destroy();
   };
   void done.then(release,release);
  },
 };
}
