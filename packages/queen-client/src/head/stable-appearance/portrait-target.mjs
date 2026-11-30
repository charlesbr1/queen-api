/** A bounded, reusable portrait target. Native subpasses explicitly resolve it
 * when they need to read the current surface; the final composition samples the
 * same texture. No canvas upload or JavaScript pixel readback is involved. */
export function createPortraitTarget(gl, width, height) {
 if (![width,height].every(n=>Number.isInteger(n)&&n>=1&&n<=2048)) throw new RangeError('Invalid portrait target size');
 const textures=[],buffers=[],frames=[];
 const dispose=()=>{for(const t of textures)gl.deleteTexture(t);for(const b of buffers)gl.deleteRenderbuffer(b);for(const f of frames)gl.deleteFramebuffer(f);};
 const required=value=>{if(!value)throw Error('Portrait target allocation failed');return value;};
 const framebuffer=()=>{const f=required(gl.createFramebuffer());frames.push(f);return f;};
 const renderbuffer=(format,samples)=>{const b=required(gl.createRenderbuffer());buffers.push(b);gl.bindRenderbuffer(gl.RENDERBUFFER,b);if(samples>1)gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,format,width,height);else gl.renderbufferStorage(gl.RENDERBUFFER,format,width,height);return b;};
 const complete=()=>{if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete portrait target');};
 try {
  const counts=gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA8,gl.SAMPLES);
  const depthCounts=gl.getInternalformatParameter(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,gl.SAMPLES);
  const samples=counts.includes(2)&&depthCounts.includes(2)?2:1;
  const texture=required(gl.createTexture());textures.push(texture);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,width,height);
  for(const [p,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,p,v);
  const resolved=framebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,resolved);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
  complete();
  const draw=samples>1?framebuffer():resolved;
  gl.bindFramebuffer(gl.FRAMEBUFFER,draw);
  if(samples>1)gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,renderbuffer(gl.RGBA8,samples));
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,renderbuffer(gl.DEPTH_COMPONENT24,samples));
  complete();gl.bindRenderbuffer(gl.RENDERBUFFER,null);gl.bindTexture(gl.TEXTURE_2D,null);
  let featureTexture;
  const rgbaBytes=width*height*4;
  const resolve=()=>{
   if(samples===1)return;
   gl.bindFramebuffer(gl.READ_FRAMEBUFFER,draw);
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,resolved);
   gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.NEAREST);
   gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);
  };
  const read=()=>{
   resolve();
   gl.bindFramebuffer(gl.READ_FRAMEBUFFER,resolved);
   gl.readBuffer(gl.COLOR_ATTACHMENT0);
  };
  return {texture,width,height,samples,
   get textureBytes(){return rgbaBytes*(featureTexture?2:1);},
   get bytes(){return this.textureBytes+width*height*4*(samples+(samples>1?samples:0));},
   bindDraw(){gl.bindFramebuffer(gl.FRAMEBUFFER,draw);gl.viewport(0,0,width,height);},
   read,resolve,
   snapshotForFeatures(){
    gl.activeTexture(gl.TEXTURE7);
    if(samples>1){
     // The features draw into the multisample buffer. Sampling its resolved
     // color avoids a second copy and cannot form a framebuffer feedback loop.
     resolve();
     gl.bindTexture(gl.TEXTURE_2D,texture);
     return texture;
    }
    read();
    if(!featureTexture){
     featureTexture=required(gl.createTexture());
     textures.push(featureTexture);
     gl.bindTexture(gl.TEXTURE_2D,featureTexture);
     gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,width,height);
     for(const [p,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,p,v);
    }else gl.bindTexture(gl.TEXTURE_2D,featureTexture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,width,height);
    return featureTexture;
   },
   dispose,
  };
 }catch(error){dispose();throw error;}
 finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindRenderbuffer(gl.RENDERBUFFER,null);}
}
