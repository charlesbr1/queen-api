import {readEncodedImageDimensions} from './container-v2.mjs';import {requireThat} from './schema.mjs';
import {validateMediaRegions} from './media-regions.mjs';
import {premultiplyRgba} from './premultiply-rgba.mjs';
const tag=(b,i)=>String.fromCharCode(...b.subarray(i,i+4));
export function validateMediaEnvelope(bytes,size){const d=readEncodedImageDimensions(bytes,'image/webp');requireThat(d.width===size[0]&&d.height===size[1],'Media dimensions differ from manifest');const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);requireThat(tag(bytes,0)==='RIFF'&&tag(bytes,8)==='WEBP'&&v.getUint32(4,true)+8===bytes.length,'Truncated/extended WebP');let p=12,order=0;const expected=['VP8X','ALPH','VP8 '];while(p<bytes.length){requireThat(p+8<=bytes.length&&order<3,'Truncated/extra WebP chunk');const name=tag(bytes,p),len=v.getUint32(p+4,true);requireThat(name===expected[order]&&len>0&&p+8+len+(len&1)<=bytes.length,'Expected RGBA WebP VP8X/ALPH/VP8 sequence');if(order===0)requireThat(len===10&&bytes[p+8]===16&&bytes.subarray(p+9,p+12).every(x=>x===0),'Expected static WebP alpha flag only');if(order===1)requireThat((bytes[p+8]&192)===0,'Invalid lossless alpha header');if(order===2)requireThat(len>=10,'Truncated VP8 image');p+=8+len+(len&1);order++;}requireThat(order===3,'Missing RGBA WebP image chunks');return d;}
function abort(signal){if(signal?.aborted)throw signal.reason??new DOMException('Aborted','AbortError');}
// Chromium advertises a frozen AppleWebKit/537.36 token, including in workers.
const webKitBitmapAlpha=/\bAppleWebKit\/(?!537\.36\b)\d/.test(globalThis.navigator?.userAgent??'');
async function decodeBitmap(media){
  return globalThis.createImageBitmap(new Blob([media.image],{type:'image/webp'}),{
    imageOrientation:'none',premultiplyAlpha:webKitBitmapAlpha?'premultiply':'none',colorSpaceConversion:'none',
  });
}
function drawBitmap(bitmap, ctx, [width,height], media) {
  const regional=media.regions?validateMediaRegions(media.size,media.regions,[width,height]):null;
  const [sourceWidth,sourceHeight]=regional?.size??[width,height];
  if (bitmap.width !== sourceWidth || bitmap.height !== sourceHeight) throw Error('Decoded image dimensions mismatch');
  if(!regional){
    ctx.clearRect(0,0,width,height);
    ctx.drawImage(bitmap,0,0);
    return [0,0,width,height];
  }
  let left=width,top=height,right=0,bottom=0;
  for(const {source:[,,w,h],destination:[x,y]} of regional.regions){
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+w);bottom=Math.max(bottom,y+h);
  }
  // Only this rectangle will be read back. Pixels elsewhere in the reused
  // canvas cannot affect the unscaled, non-overlapping draws.
  const cropWidth=right-left,cropHeight=bottom-top;
  ctx.clearRect(left,top,cropWidth,cropHeight);
  for(const {source:[x,y,w,h],destination:[dx,dy]} of regional.regions){
    ctx.drawImage(bitmap,x,y,w,h,dx,dy,w,h);
  }
  return [left,top,cropWidth,cropHeight];
}
function premultipliedPixels(ctx,width,height,rect,compact) {
  const [left,top,cropWidth,cropHeight]=rect;
  const rgba=ctx.getImageData(left,top,cropWidth,cropHeight).data;
  const crop = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  premultiplyRgba(crop);
  if(cropWidth===width&&cropHeight===height)return crop;
  if(compact)return {pixels:crop,rect};
  const out=new Uint8Array(width*height*4),stride=cropWidth*4;
  if(cropWidth===width)out.set(crop,top*stride);
  else for(let y=0;y<cropHeight;y++)out.set(crop.subarray(y*stride,(y+1)*stride),((top+y)*width+left)*4);
  return out;
}
/** Browser path: RGBA WebP -> ImageBitmap -> Canvas2D.
 * A straight-alpha bitmap can shift edge colors when drawn to Canvas2D in WebKit.
 * getImageData returns straight RGBA, although canvas storage has premult rounding.
 * Explicitly premultiply ONCE into RGBA8; low-alpha straight RGB may roundtrip
 * differently. Compare premult bytes, never hidden/low-alpha straight RGB.
 * Upload these Uint8Array bytes with UNPACK_PREMULTIPLY_ALPHA_WEBGL=false.
 */
export async function decodeNodalMedia(decoded, { signal, bitmapLimit = 4, transform, compactRegions = false } = {}) {
  requireThat(typeof globalThis.createImageBitmap === 'function' && typeof globalThis.OffscreenCanvas === 'function', 'Native browser image decoder required');
  requireThat(Number.isInteger(bitmapLimit) && bitmapLimit >= 1 && bitmapLimit <= 4, 'Image decode batch limit');
  const chart = decoded.manifest.size, banks = new Array(decoded.media.length);
  abort(signal);
  const [w, h] = chart ?? decoded.media.reduce(([w,h], media)=>{
    const [mw,mh]=media.chartSize??media.size;
    return [Math.max(w,mw),Math.max(h,mh)];
  },[1,1]);
  const cv = new globalThis.OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!ctx) throw Error('2D image decode unavailable');
  // Refill each slot as soon as its bitmap closes. A slower photograph can't
  // stall later decodes, and the next native decode overlaps CPU refinements.
  let next = 0, stopped = false;
  const enqueue = () => {
    if (stopped || signal?.aborted || next === banks.length) return null;
    const index = next++, media = decoded.media[index];
    return {index, media, outcome:decodeBitmap(media).then(bitmap => ({bitmap}), error => ({error}))};
  };
  async function consume(){
    let job = enqueue();
    try {
      while (job) {
        const {index, media, outcome} = job;
        const result = await outcome;
        job = null;
        if ('error' in result) throw result.error;
        const {bitmap} = result;
        const size = chart ?? media.chartSize ?? media.size;
        let rect;
        try {
          if (stopped) return;
          abort(signal);
          rect = drawBitmap(bitmap,ctx,size,media);
        } finally { bitmap.close(); }
        const compact=typeof compactRegions==='function'?compactRegions(index):compactRegions;
        const pixels=premultipliedPixels(ctx,...size,rect,compact);
        job = enqueue();
        banks[index] = transform ? transform(pixels,index) : pixels;
      }
      abort(signal);
    } catch (error) {
      stopped = true;
      throw error;
    } finally {
      // Native decodes can't be cancelled. Always close a bitmap whose slot
      // was refilled before the transform failed.
      if (job) (await job.outcome).bitmap?.close();
    }
  }
  try {
    const outcomes = await Promise.allSettled(Array.from({length:Math.min(bitmapLimit,banks.length)},consume));
    const failure = outcomes.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    abort(signal);
    return banks;
  } finally {
    cv.width = cv.height = 1;
  }
}
