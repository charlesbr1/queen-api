/** CPU charts can omit the transparent area around a registered rectangle. */
export function rgbaChart(material,width,height){
 if(material instanceof Uint8Array)return material.length===width*height*4?{pixels:material,rect:[0,0,width,height]}:null;
 if(!Array.isArray(material?.rect)||material.rect.length!==4||!material.rect.every(Number.isSafeInteger))return null;
 const [x,y,w,h]=material.rect;
 return x>=0&&y>=0&&w>0&&h>0&&x+w<=width&&y+h<=height&&
  material.pixels instanceof Uint8Array&&material.pixels.length===w*h*4?material:null;
}

/** Keep a transparent texel around the useful region for linear filtering. */
export function paddedChartRegion([x,y,w,h],width,height){
 const left=Math.max(0,x-1),top=Math.max(0,y-1);
 return [left,top,Math.min(width,x+w+1)-left,Math.min(height,y+h+1)-top];
}

/** Preserve chart coordinates while extending a cropped color image to GPU blocks. */
export function alignColorChart(gl,region,width,height){
 const block=gl.colorBlockSize??1;
 if(block===1)return region;
 const [left,top,w,h]=region;
 if(w*h<=4)return region;
 const alignedWidth=Math.ceil(w/block)*block,alignedHeight=Math.ceil(h/block)*block;
 if(alignedWidth>width||alignedHeight>height)return region;
 return [Math.min(left,width-alignedWidth),Math.min(top,height-alignedHeight),alignedWidth,alignedHeight];
}

/** Alpha is immutable across makeup variants, so this layout can be reused. */
export function alphaChartRegion(materials,width,height){
 let left=width,top=height,right=0,bottom=0;
 for(const material of materials){
  const {pixels,rect:[x,y,w,h]}=rgbaChart(material,width,height);
  for(let row=0;row<h;row++){
   const offset=row*w*4+3;
   let start=0,end=w-1;
   while(start<w&&!pixels[offset+start*4])start++;
   if(start===w)continue;
   while(end>start&&!pixels[offset+end*4])end--;
   left=Math.min(left,x+start);top=Math.min(top,y+row);
   right=Math.max(right,x+end+1);bottom=Math.max(bottom,y+row+1);
  }
 }
 return right>left?paddedChartRegion([left,top,right-left,bottom-top],width,height):[0,0,1,1];
}

/** Opt a sampled color texture into native compression when the backend can encode it. */
export function uploadPortraitColor(gl,texture,write,bytes){
 if(gl.uploadColorTexture)return gl.uploadColorTexture(texture,write)??bytes;
 write();
 return bytes;
}

// Rebuild complete blocks from the current material. Never use colors decoded
// from an earlier compressed block as input to a makeup update.
function uploadColorPatch(gl,texture,layer,material,source,dirty,destination,outputY){
 const [left,top,stride,height]=source,[x,y,w,h]=dirty,[dx,dy,dw,dh]=destination;
 const x0=Math.floor((x-dx)/4)*4,y0=Math.floor((y-dy+outputY)/4)*4;
 const x1=Math.min(texture.width,Math.ceil((x-dx+w)/4)*4);
 const y1=Math.min(texture.height,Math.ceil((y-dy+outputY+h)/4)*4);
 const width=x1-x0,rows=y1-y0;
 const pixels=new Uint8Array(width*rows*4);
 const startX=Math.max(dx+x0,left,dx),endX=Math.min(dx+x1,left+stride,dx+dw);
 const startY=Math.max(dy+y0-outputY,top,dy),endY=Math.min(dy+y1-outputY,top+height,dy+dh);
 for(let row=startY;row<endY;row++){
  const from=((row-top)*stride+startX-left)*4;
  const to=((row-dy+outputY-y0)*width+startX-dx-x0)*4;
  pixels.set(material.subarray(from,from+(endX-startX)*4),to);
 }
 gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,x0,y0,layer,width,rows,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
}

/** Update native top-down RGBA charts without uploading the rest of each layer. */
export function uploadMakeupLayers(gl,unit,texture,sourceWidth,materials,regions,firstLayer=0,destination,outputY=0){
 gl.activeTexture(gl.TEXTURE0+unit);
 gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
 const compressed=gl.isCompressedColor?.(texture);
 let rowLength;
 try{
  for(const [index,rect] of regions){
   let [x,y,w,h]=rect,material=materials[index],left=0,top=0,stride=sourceWidth;
   if(!(material instanceof Uint8Array)){
    const [chartX,chartY,chartWidth,chartHeight]=material.rect;
    const right=Math.min(x+w,chartX+chartWidth),bottom=Math.min(y+h,chartY+chartHeight);
    left=chartX;top=chartY;stride=chartWidth;
    x=Math.max(x,left);y=Math.max(y,top);w=right-x;h=bottom-y;
    if(w<=0||h<=0)continue;
    material=material.pixels;
   }
   const [dx,dy,dw,dh]=destination??[0,0,sourceWidth,Infinity];
   const right=Math.min(x+w,dx+dw),bottom=Math.min(y+h,dy+dh);
   x=Math.max(x,dx);y=Math.max(y,dy);w=right-x;h=bottom-y;
   if(w<=0||h<=0)continue;
   if(compressed){
    uploadColorPatch(gl,texture,firstLayer+index,material,[left,top,stride,material.length/(stride*4)],
     [x,y,w,h],[dx,dy,dw,dh],outputY);
    continue;
   }
   const nextRowLength=w===stride?0:stride;
   if(rowLength!==nextRowLength){gl.pixelStorei(gl.UNPACK_ROW_LENGTH,nextRowLength);rowLength=nextRowLength;}
   gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,x-dx,y-dy+outputY,firstLayer+index,w,h,1,gl.RGBA,gl.UNSIGNED_BYTE,
    material,((y-top)*stride+x-left)*4);
  }
 }finally{if(rowLength)gl.pixelStorei(gl.UNPACK_ROW_LENGTH,0);}
}
