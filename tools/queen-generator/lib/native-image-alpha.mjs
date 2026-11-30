import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const need=(v,m)=>{if(!v)throw new Error(m);},sha=b=>createHash('sha256').update(b).digest('hex');
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
export const isRgbaPng=b=>b.length>=33&&b.subarray(0,8).equals(signature)&&b.toString('ascii',12,16)==='IHDR'&&b[24]===8&&b[25]===6;
/** Bounded 8-bit straight RGBA PNG decoder, only for source-alpha verification.
 * Pixel resampling is replayed by the shared Python normalizer, not duplicated here. */
function decodeNativePng(bytes,channels){
 const colorType=channels===4?6:2;
 need(bytes.length>=33&&bytes.subarray(0,8).equals(signature)&&bytes.toString('ascii',12,16)==='IHDR'&&
  bytes[24]===8&&bytes[25]===colorType&&bytes[26]===0&&bytes[27]===0&&bytes[28]===0,'Native noninterlaced 8-bit PNG required');
 const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
 need(width>=1&&height>=1&&width<=8192&&height<=8192&&width*height<=16*1024*1024&&bytes.length<=64*1024*1024,'Native alpha PNG dimensions/resource limit');
 const parts=[];let end=false;
 for(let p=8;p+12<=bytes.length;){const n=bytes.readUInt32BE(p),type=bytes.toString('ascii',p+4,p+8);need(n<=bytes.length-p-12,'Truncated native PNG');if(type==='IDAT')parts.push(bytes.subarray(p+8,p+8+n));p+=n+12;if(type==='IEND'){end=true;break;}}
 need(end&&parts.length,'Incomplete native PNG');
 const stride=width*channels,raw=inflateSync(Buffer.concat(parts),{maxOutputLength:(stride+1)*height});
 need(raw.length===(stride+1)*height,'Native PNG scanline length differs');
 let previous=new Uint8Array(stride);const pixels=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++){
  const row=new Uint8Array(stride),start=y*(stride+1),filter=raw[start];need(filter<=4,'Invalid native PNG filter');
  for(let x=0;x<stride;x++){
   const a=x>=channels?row[x-channels]:0,b=previous[x],c=x>=channels?previous[x-channels]:0;let predictor=0;
   if(filter===1)predictor=a;else if(filter===2)predictor=b;else if(filter===3)predictor=Math.floor((a+b)/2);else if(filter===4){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);predictor=pa<=pb&&pa<=pc?a:pb<=pc?b:c;}
   row[x]=(raw[start+1+x]+predictor)&255;
  }
  pixels.set(row,y*stride);previous=row;
 }
 return {width,height,pixels};
}

export function nativePngAlpha(bytes){
 const {width,height,pixels}=decodeNativePng(bytes,4),alpha=Buffer.alloc(width*height);
 for(let i=0;i<alpha.length;i++)alpha[i]=pixels[i*4+3];
 let min=255,max=0;for(const a of alpha){min=Math.min(min,a);max=Math.max(max,a);}return {width,height,alpha,range:[min,max],sha256:sha(alpha)};
}

/** Verify both parts of an already normalized neutral RGBA guide. */
export function validateNeutralGuidePixels(guide,rgb,alpha){
 const g=decodeNativePng(guide,4),r=decodeNativePng(rgb,3),a=nativePngAlpha(alpha);
 need([g,r,a].every(image=>image.width===768&&image.height===768),'Native neutral guide must be 768 square');
 for(let i=0;i<a.alpha.length;i++){
  const offset=i*4,source=i*3;
  need(g.pixels[offset]===r.pixels[source]&&g.pixels[offset+1]===r.pixels[source+1]&&
   g.pixels[offset+2]===r.pixels[source+2]&&g.pixels[offset+3]===a.alpha[i],'Neutral guide differs from measured RGB or native alpha');
 }
}

/** The explicitly authorized opacity exception preserves the native color. */
export function validateInteriorOpacityCorrection(original,corrected,authorization){
 need(typeof authorization==='string'&&authorization.trim().length>0,'Explicit interior opacity authorization required');
 const a=decodeNativePng(original,4),b=decodeNativePng(corrected,4);
 need(a.width===b.width&&a.height===b.height,'Interior opacity correction changed native framing');
 for(let i=0;i<a.pixels.length;i+=4){
  need(a.pixels[i]===b.pixels[i]&&a.pixels[i+1]===b.pixels[i+1]&&a.pixels[i+2]===b.pixels[i+2],
   'Interior opacity correction changed native RGB');
  const before=a.pixels[i+3],after=b.pixels[i+3];
  need(before===after||(before>=250&&after>before),'Interior opacity correction changed soft coverage');
 }
}
export async function validateNativeImageAlpha(normalization,request,output,checked){
 const tool=output?.toolRequest?JSON.parse(await checked(output.toolRequest)):{};
 const flags=[request,tool].filter(v=>Object.hasOwn(v??{},'transparent_background')).map(v=>v.transparent_background);
 need(flags.every(v=>typeof v==='boolean')&&flags.every(v=>v===flags[0]),'Consistent transparent_background request required');
 const required=flags[0]===true;
 need(output?.transparentBackgroundRequested===undefined||output.transparentBackgroundRequested===required,'Recorded transparency request differs');
 if(normalization.sourcePreparation){
  const p=JSON.parse(await checked(normalization.sourcePreparation));
  need(p.sourceAlphaKind==='native-png-straight'&&p.sourceAlphaUnchanged===true&&p.sourceRgbUnchanged===true&&['path','sha256','bytes'].every(k=>p.outputs?.sourceCropRGBA?.[k]===normalization.source[k]),'Principal alpha framing provenance differs');
  const original=nativePngAlpha(await checked(p.inputs.input));need(original.range[0]<255&&original.range[1]>0,'Principal did not supply native transparency');
 }
 const bytes=await checked(normalization.source),hasAlpha=isRgbaPng(bytes),e=normalization.nativeAlpha;
 need(!required||hasAlpha,'transparent_background=true requires native PNG alpha');
 if(!hasAlpha){need(e===undefined,'Native alpha claimed for RGB source');return;}
 need(e?.description?.kind==='queen.native-image-alpha.v1'&&e.description.sourceMode==='RGBA'&&e.description.rgbRepresentation==='straight'&&e.description.operation==='independent-straight-rgb-and-alpha-lanczos-to-768-v1'&&e.description.alphaEstimated===false&&e.description.foregroundRecovered===false&&e.description.interiorOpacityGuaranteed===false,'Explicit native alpha provenance required');
 const native=nativePngAlpha(bytes),normalized=nativePngAlpha(await checked(e.output)),d=e.description;
 need(!required||(native.range[0]<255&&native.range[1]>0),'Requested PNG has no actual transparency/subject');
 need(native.width===native.height&&native.width>=768&&normalized.width===768&&normalized.height===768&&native.sha256===d.nativeAlphaSha256&&normalized.sha256===d.decodedAlphaSha256&&JSON.stringify(native.range)===JSON.stringify(d.nativeRange)&&JSON.stringify(normalized.range)===JSON.stringify(d.normalizedRange),'Native alpha pixels/provenance differ');
 if(normalization.alphaHelper)await checked(normalization.alphaHelper);
}

/** An appearance master may be acquired after the geometric head/mouth
 * observations. Keep their immutable acquisition root, and bind the new
 * principal's RGB AND alpha together; this is never an alpha-only override. */
export async function validateNativePrincipalAppearance(value,expected,checked){
 const same=(a,b)=>Boolean(a&&b)&&['path','sha256','bytes'].every(k=>a[k]===b[k]);
 const json=async r=>JSON.parse(await checked(r));
 need(value?.kind==='queen.native-principal-appearance.v1'&&value.geometryReferenceRgbSha256===expected.geometryReferenceRgbSha256&&same(value.frontalCrop,expected.frontalCrop),'Principal appearance geometry/crop reference differs');
 await checked(value.frontalCrop);
 const normal=await json(value.normalization),generation=await json(value.generation),review=await json(value.review);
 need(normal.schema==='queen.assisted-photo-normalization.v1'&&normal.operation==='square-lanczos-to-768-v1'&&normal.creativeRetouch===false&&normal.originalPreserved===true&&same(normal.source,value.native),'Principal normalization differs from acquired RGB/alpha');
 need(generation.transparent_background===true&&same(generation.source,value.frontalCrop)&&same(generation.native,value.native)&&typeof generation.prompt==='string'&&generation.prompt.length>0&&typeof generation.toolOutput==='string'&&generation.toolOutput.length>0,'Principal ImageGen request/output association differs');
 need(review.kind==='queen.native-principal-source-review.v1'&&same(review.native,value.native)&&same(review.nativeRgbViewed,value.native)&&same(review.referenceCrop,value.frontalCrop)&&review.testRenderingAuthorized===true&&review.sourceOnly===true&&review.productionAccepted===false&&typeof review.assessor==='string'&&review.assessor.trim().length>0&&typeof review.conclusion==='string'&&review.conclusion.trim().length>0&&Number.isFinite(Date.parse(review.reviewedAt)),'Principal needs an explicit native RGB test review');
 await checked(normal.output);
 await validateNativeImageAlpha(normal,{transparent_background:true},{transparentBackgroundRequested:true},checked);
 return {observation:{rgb:normal.output,alpha:normal.nativeAlpha.output,nativeAlphaEvidence:value.normalization},evidence:{kind:value.kind,native:value.native,normalization:value.normalization,generation:value.generation,review:value.review,frontalCrop:value.frontalCrop,geometryReferenceRgbSha256:value.geometryReferenceRgbSha256,appearanceRole:'principal-source0-rgb-and-native-alpha',geometryAcquisitionRootRetained:true,sourceChannelsReplacedTogether:true,sourceOnly:true,productionAccepted:false}};
}
