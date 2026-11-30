import {readEncodedImageDimensions} from './container-v2.mjs';import {requireThat} from './schema.mjs';
const tag=(b,i)=>String.fromCharCode(...b.subarray(i,i+4));
export function validateMediaEnvelope(bytes,size){const d=readEncodedImageDimensions(bytes,'image/webp');requireThat(d.width===size[0]&&d.height===size[1],'Media dimensions differ from manifest');const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);requireThat(tag(bytes,0)==='RIFF'&&tag(bytes,8)==='WEBP'&&v.getUint32(4,true)+8===bytes.length,'Truncated/extended WebP');let p=12,order=0;const expected=['VP8X','ALPH','VP8 '];while(p<bytes.length){requireThat(p+8<=bytes.length&&order<3,'Truncated/extra WebP chunk');const name=tag(bytes,p),len=v.getUint32(p+4,true);requireThat(name===expected[order]&&len>0&&p+8+len+(len&1)<=bytes.length,'Expected RGBA WebP VP8X/ALPH/VP8 sequence');if(order===0)requireThat(len===10&&bytes[p+8]===16&&bytes.subarray(p+9,p+12).every(x=>x===0),'Expected static WebP alpha flag only');if(order===1)requireThat((bytes[p+8]&192)===0,'Invalid lossless alpha header');if(order===2)requireThat(len>=10,'Truncated VP8 image');p+=8+len+(len&1);order++;}requireThat(order===3,'Missing RGBA WebP image chunks');return d;}
function abort(signal){if(signal?.aborted)throw signal.reason??new DOMException('Aborted','AbortError');}
/** Browser path: RGBA WebP -> ImageBitmap(premultiplyAlpha:none) -> Canvas2D.
 * getImageData returns straight RGBA, although canvas storage has premult rounding.
 * Explicitly premultiply ONCE into RGBA8; low-alpha straight RGB may roundtrip
 * differently. Compare premult bytes, never hidden/low-alpha straight RGB.
 * Upload these Uint8Array bytes with UNPACK_PREMULTIPLY_ALPHA_WEBGL=false.
 */
export async function decodeNodalMedia(decoded,{signal}={}){requireThat(typeof createImageBitmap==='function'&&typeof OffscreenCanvas==='function','Native browser image decoder required');const [w,h]=decoded.manifest.size,banks=[],cv=new OffscreenCanvas(w,h),ctx=cv.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});requireThat(ctx,'2D image decode unavailable');
 for(const media of decoded.media){abort(signal);let bitmap;try{bitmap=await createImageBitmap(new Blob([media.image],{type:'image/webp'}),{imageOrientation:'none',premultiplyAlpha:'none',colorSpaceConversion:'none'});abort(signal);requireThat(bitmap.width===w&&bitmap.height===h,'Decoded image dimensions mismatch');ctx.clearRect(0,0,w,h);ctx.drawImage(bitmap,0,0);const rgba=ctx.getImageData(0,0,w,h).data,out=new Uint8Array(w*h*4);for(let i=0;i<out.length;i+=4){const a=rgba[i+3];for(let k=0;k<3;k++)out[i+k]=Math.floor((rgba[i+k]*a+127)/255);out[i+3]=a;}banks.push(out);}finally{bitmap?.close();}abort(signal);}
 cv.width=cv.height=1;return banks;
}
