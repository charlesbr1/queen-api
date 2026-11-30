/** Pack independent native photographs without resizing or changing any pixel.
 * Each sampling rectangle clamps to its own texel centres, reproducing the
 * CLAMP_TO_EDGE boundary of a separate texture without sampling a neighbour.
 * The archive keeps its compact per-observation images; this is GPU delivery.
 */
export function packPhotographicOralAtlas(observations,pixels,maxSize,maxBytes,block=1){
 if(!Array.isArray(observations)||!observations.length||observations.length>64||!Number.isSafeInteger(maxSize)||maxSize<2||maxSize>32768||!Number.isSafeInteger(maxBytes)||maxBytes<4)throw new RangeError('Invalid oral atlas limits');
 const ids=new Set();
 const items=observations.map(o=>{if(typeof o.id!=='string'||ids.has(o.id))throw new RangeError('Unique oral atlas observations required');ids.add(o.id);const t=o.texture,p=pixels instanceof Map?pixels.get(t.imageRef):pixels[t.imageRef];
  if(!Number.isSafeInteger(t.width)||!Number.isSafeInteger(t.height)||t.width<2||t.height<2||t.width>maxSize||t.height>maxSize||!(p instanceof Uint8Array)||p.length!==t.width*t.height*4)throw new RangeError('Decoded oral image dimensions differ');
  for(let i=0;i<p.length;i+=4)if(Math.max(p[i],p[i+1],p[i+2])>p[i+3])throw new RangeError('Oral pixels must be premultiplied');
  return {id:o.id,width:t.width,height:t.height,pixels:p};
 }).sort((a,b)=>b.height-a.height||b.width-a.width||a.id.localeCompare(b.id));
 const minWidth=Math.max(...items.map(t=>t.width)),totalWidth=items.reduce((s,t)=>s+t.width,0),widths=new Set([minWidth,Math.min(maxSize,totalWidth)]);
 for(let w=Math.ceil(minWidth/64)*64;w<=Math.min(maxSize,totalWidth);w+=64)widths.add(w);
 let best=null;
 for(const width of widths){let x=0,y=0,rowHeight=0,usedWidth=0;const slots=new Map();
  for(const item of items){if(x+item.width>width){y+=rowHeight;x=0;rowHeight=0;}slots.set(item.id,{x,y,width:item.width,height:item.height});x+=item.width;usedWidth=Math.max(usedWidth,x);rowHeight=Math.max(rowHeight,item.height);}
  const height=y+rowHeight,area=usedWidth*height;
  if(height<=maxSize&&area*4<=maxBytes&&(!best||area<best.width*best.height))best={width:usedWidth,height,slots};
 }
 if(!best)throw new RangeError('Observed oral GPU atlas resource limit');
 const sourceWidth=best.width,sourceHeight=best.height;
 const alignedWidth=Math.ceil(sourceWidth/block)*block,alignedHeight=Math.ceil(sourceHeight/block)*block;
 if(alignedWidth<=maxSize&&alignedHeight<=maxSize&&alignedWidth*alignedHeight*4<=maxBytes){
  best.width=alignedWidth;best.height=alignedHeight;
 }
 const data=new Uint8Array(best.width*best.height*4);
 for(const item of items){const s=best.slots.get(item.id);for(let y=0;y<s.height;y++)data.set(item.pixels.subarray(y*s.width*4,(y+1)*s.width*4),((s.y+y)*best.width+s.x)*4);}
 if(best.width!==sourceWidth){
  for(let y=0;y<sourceHeight;y++){
   const edge=(y*best.width+sourceWidth-1)*4;
   for(let x=sourceWidth;x<best.width;x++)data.copyWithin((y*best.width+x)*4,edge,edge+4);
  }
 }
 for(let y=sourceHeight;y<best.height;y++)data.copyWithin(y*best.width*4,(sourceHeight-1)*best.width*4,sourceHeight*best.width*4);
 return {...best,pixels:data};
}
