/** Separate the photographed outer wisps from the dense rear hair. No new
 * strand is drawn: premultiplied colour and coverage come from the same pixel.
 * At coincident depth, over-compositing the layers restores the source. */
export function splitHairStrands(pixels,rim,width=768,height=768,rows,originalAlpha){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||pixels.length!==width*height*4||rim.length!==width*height)throw new RangeError('Hair strand image dimensions');
 const body=originalAlpha?pixels:pixels.slice(),strands=new Uint8Array(pixels.length);
 if(originalAlpha)for(let i=0;i<originalAlpha.length;i++)originalAlpha[i]=pixels[i*4+3];
 const readAlpha=originalAlpha?i=>originalAlpha[i]:i=>pixels[i*4+3];
 let changedPixels=0,maximumRemovedAlpha=0;
 for(let y=0;y<height;y++)for(let x=rows?.[y*2]??0,end=rows?.[y*2+1]??width;x<end;x++){
  const row=y*width,i=row+x,j=i*4,alpha=pixels[j+3];if(!alpha||!rim[i])continue;
  const a=alpha/255,support=rim[i]/255;
  // A compact cross erodes only the silhouette, never synthesizes texture or
  // extends the alpha outside the photographed hairs.
  const minimum=Math.min(alpha,
   readAlpha(row+Math.max(0,x-2)),readAlpha(row+Math.max(0,x-1)),
   readAlpha(row+Math.min(width-1,x+1)),readAlpha(row+Math.min(width-1,x+2)),
   readAlpha(Math.max(0,y-2)*width+x),readAlpha(Math.max(0,y-1)*width+x),
   readAlpha(Math.min(height-1,y+1)*width+x),readAlpha(Math.min(height-1,y+2)*width+x))/255;
  const b=Math.round((a-.70*support*(a-minimum))*255)/255;if(b>=a)continue;
  const s=(a-b)/(1-b);body[j+3]=Math.round(b*255);strands[j+3]=Math.round(s*255);
  for(let c=0;c<3;c++){const rgb=pixels[j+c]/a;body[j+c]=Math.min(body[j+3],Math.round(rgb*b));strands[j+c]=Math.min(strands[j+3],Math.round(rgb*s));}
  changedPixels++;maximumRemovedAlpha=Math.max(maximumRemovedAlpha,a-b);
 }
 return {body,strands,diagnostics:{kind:'photographed-peripheral-strands-v1',changedPixels,maximumRemovedAlpha,depthFraction:.92,erosionRadiusPx:2}};
}
