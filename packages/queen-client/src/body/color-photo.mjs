/** Extend only the uploaded color plate. The geometry keeps its original rect. */
export function alignColorPhoto(gl, {rect:[,,width,height],pixels}){
 const block=gl.colorBlockSize??1;
 if(block===1||width*height<=4)return {width,height,pixels};
 const w=Math.ceil(width/block)*block,h=Math.ceil(height/block)*block;
 if(w===width&&h===height||Math.max(w,h)>gl.getParameter(gl.MAX_TEXTURE_SIZE))return {width,height,pixels};
 const rgba=new Uint8Array(w*h*4),stride=w*4,rowBytes=width*4;
 for(let y=0;y<height;y++){
  const from=y*rowBytes,to=y*stride,edge=to+rowBytes;
  rgba.set(pixels.subarray(from,from+rowBytes),to);
  for(let x=edge;x<to+stride;x+=4)rgba.copyWithin(x,edge-4,edge);
 }
 for(let y=height;y<h;y++)rgba.copyWithin(y*stride,(height-1)*stride,height*stride);
 return {width:w,height:h,pixels:rgba};
}

export function alignedPhotoUV(uv,[,,width,height],w,h){
 if(w===width&&h===height)return uv;
 const x=width/w,y=height/h;
 return Float32Array.from(uv,(v,i)=>v*(i%2?y:x));
}
