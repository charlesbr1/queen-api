/** Owned surface buffers alternate between canonical mandible and display.
 * Cache only exact inputs and restore every output, including optical weights.
 * A failed update never publishes a cache entry. No controls are quantized. */
export function createSurfaceUpdater(surface){
 const buffers=[...new Set(['target','headTarget','rearTarget','dentalTarget','projectedDepth','observedHeadWeights'].map(k=>surface[k]).filter(v=>ArrayBuffer.isView(v)))],entries=[];
 return (yaw,pitch,roll=0,brow=0,articulation)=>{
  const key=[yaw,pitch,roll,brow,surface.depth?.gain,articulation===undefined];
  if(articulation)for(const [name,value]of Object.entries(articulation)){
   key.push(name);
   if(value&&typeof value==='object'){key.push('object',Object.keys(value).length);for(const [k,v]of Object.entries(value))key.push(k,v);}
   else key.push(value);
  }
  const index=entries.findIndex(e=>e.key.length===key.length&&key.every((v,i)=>Object.is(v,e.key[i])));
  if(index>=0){const [entry]=entries.splice(index,1);entries.unshift(entry);buffers.forEach((b,i)=>b.set(entry.values[i]));return surface.target;}
  const result=surface.update(yaw,pitch,roll,brow,articulation);
  const entry=entries.length===2?entries.pop():{values:buffers.map(b=>b.slice())};
  entry.key=key;buffers.forEach((b,i)=>entry.values[i].set(b));entries.unshift(entry);
  return result;
 };
}
