import {createPortraitTarget} from './portrait-target.mjs';
import {portraitStage} from './portrait-stage.mjs';

const reusableBodyCompositions=new WeakSet();
const frameReaders=new WeakMap();

// A browser can cache accessor functions with the frame's object shape.
// Share the getters so that the cache cannot keep a specific portrait alive.
function framePose(){return frameReaders.get(this)?.pose?.();}
function frameFrontHair(){return frameReaders.get(this)?.frontHair?.();}

/** A body owns its materials and borrows the head texture on each draw. */
export function markReusableBodyComposition(composition){
 reusableBodyCompositions.add(composition);
 return composition;
}

/** Owns targets and composition lifetime; the portrait player owns the only RAF. */
export function createPortraitComposition(canvas,gl,features,setTarget,frontHair,alternatePhoto=false,neckSkinContact,readPose){
 const stage=portraitStage(canvas);
 let composition,target,headOverlay,directWidth=canvas.width,directHeight=canvas.height;
 let revision=0,requestedRevision=-1,decodedRevision=-1;
 const frame={texture:null,width:0,height:0,time:0,alternatePhoto,...(neckSkinContact?{neckSkinContact}:{})};
 if(readPose)Object.defineProperty(frame,'pose',{get:framePose});
 if(frontHair)Object.defineProperty(frame,'frontHair',{get:frameFrontHair});
 if(readPose||frontHair)frameReaders.set(frame,{pose:readPose,frontHair:frontHair&&readFrontHair});
 function readFrontHair(){
  if(!composition||composition.height<=composition.portraitSize)return undefined;
  return frontHair.ready;
 }
 function waitingForFrontHair(height,portraitSize){
  if(!frontHair||height<=portraitSize||frontHair.ready||decodedRevision===revision)return false;
  if(requestedRevision!==revision){
   const owner=revision;
   requestedRevision=owner;
   frontHair.load().then(async()=>{
    if(owner!==revision||gl.isContextLost())return;
    if(stage&&!stage.canRender(canvas))await stage.whenPresented(canvas);
    if(owner!==revision||gl.isContextLost())return;
    decodedRevision=owner;
    render();
   }).catch(error=>console.error('Unable to present the body after decoding shoulder hair',error));
  }
  return true;
 }
 function ownedTextureBytes(){
  const bytes=composition?.gpuTextureBytes??0;
  if(!Number.isSafeInteger(bytes)||bytes<0)throw new RangeError('Invalid composition texture accounting');
  return bytes;
 }
 function release(){
  revision++;
  const old=composition;composition=undefined;
  try{old?.dispose();}finally{if(!stage)target?.dispose();target=undefined;setTarget(undefined);}
 }
 // eslint-disable-next-line complexity -- Validate all dimensions before allocation and select the native or composed pass.
 function render(){
   if(stage&&!stage.canRender(canvas))return;
   // A detached composition may have left clipping or write masks behind.
   // Establish native state even when this frame has no compositor.
   gl.disable(gl.SCISSOR_TEST);gl.colorMask(true,true,true,true);gl.depthMask(true);
   if(!composition){stage?.begin(canvas);features.render();headOverlay?.(768);stage?.present(canvas);return;}
   const {width,height,portraitSize}=composition;
   if(![width,height].every(n=>Number.isInteger(n)&&n>=1&&n<=4096)||width*height>4_194_304||!Number.isInteger(portraitSize)||portraitSize<1||portraitSize>2048)throw new RangeError('Invalid composition dimensions');
   if(waitingForFrontHair(height,portraitSize))return;
   const resized=!target||target.width!==portraitSize;
   const next=stage?.target(portraitSize,portraitSize)??(resized?createPortraitTarget(gl,portraitSize,portraitSize):target);
   if(next!==target){if(!stage)target?.dispose();target=next;setTarget(target);}
   if(resized)features.resize(portraitSize,portraitSize);
   if(canvas.width!==width)canvas.width=width;
   if(canvas.height!==height)canvas.height=height;
   stage?.begin(canvas);
   features.render();
   target.resolve();
   gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,width,height);
   gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);gl.depthMask(false);
   frame.texture=target.texture;frame.width=portraitSize;frame.height=portraitSize;frame.time=performance.now();
   composition.draw(frame);
   headOverlay?.(height*768/width);
   stage?.present(canvas);
 }
 return {
  /** Move the body between head renderers on the same WebGL context. */
  transferTo(next){
   if(!composition||!reusableBodyCompositions.has(composition)||!next?.receiveBody(gl,composition))return false;
   composition=undefined;
   release();
   return true;
  },
  receiveBody(sourceGl,body){
   if(gl!==sourceGl||composition||target||gl.isContextLost())return false;
   composition=body;
   return true;
  },
  set(factory){
   if(factory!==undefined&&typeof factory!=='function')throw new TypeError('Invalid portrait composition');
   release();
   if(factory){try{composition=factory(gl);if(!composition||typeof composition.draw!=='function'||typeof composition.dispose!=='function')throw new TypeError('Invalid portrait composition');ownedTextureBytes();}catch(error){try{if(typeof composition?.dispose==='function')composition.dispose();}finally{composition=undefined;features.resize(directWidth,directHeight);}throw error;}}
   else features.resize(directWidth,directHeight);
  },
  resize(width,height){
   if(![width,height].every(n=>Number.isInteger(n)&&n>=1&&n<=2048))throw new RangeError('Invalid render size');
   directWidth=width;directHeight=height;
   if(!composition)features.resize(width,height);
  },
  render,
  setHeadOverlay(draw){headOverlay=draw;},
  dispose(){headOverlay=undefined;try{release();}finally{frameReaders.delete(frame);}},
  get bytes(){return (stage?0:target?.bytes??0)+ownedTextureBytes();},
  get textureBytes(){return (stage?0:target?.textureBytes??0)+ownedTextureBytes();},
 };
}
