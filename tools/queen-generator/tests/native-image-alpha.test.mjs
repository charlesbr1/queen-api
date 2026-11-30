import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync,crc32} from 'node:zlib';
import {createHash} from 'node:crypto';
import {nativePngAlpha,validateInteriorOpacityCorrection,validateNativeImageAlpha,validateNativePrincipalAppearance,validateNeutralGuidePixels} from '../lib/native-image-alpha.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
function png({opaque=false,rgb=false,filter=0}={}){
 const size=768,channels=rgb?3:4,stride=size*channels,raw=Buffer.alloc((stride+1)*size),alpha=Buffer.alloc(size*size);let previous=Buffer.alloc(stride);
 for(let y=0;y<size;y++){
  const row=Buffer.alloc(stride);for(let x=0;x<size;x++){row[x*channels]=123;row[x*channels+1]=47;row[x*channels+2]=19;if(!rgb)row[x*channels+3]=opaque?255:(x>200&&x<550&&y>200&&y<550?253:0);alpha[y*size+x]=row[x*channels+3]??255;}
  raw[y*(stride+1)]=filter;
  for(let x=0;x<stride;x++){const a=x>=channels?row[x-channels]:0,b=previous[x],c=x>=channels?previous[x-channels]:0,p=a+b-c;const pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c),predictor=filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):filter===4?(pa<=pb&&pa<=pc?a:pb<=pc?b:c):0;raw[y*(stride+1)+1+x]=(row[x]-predictor)&255;}previous=row;
 }
 const chunk=(type,data)=>{const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4);data.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);return b;};
 const head=Buffer.alloc(13);head.writeUInt32BE(size);head.writeUInt32BE(size,4);head[8]=8;head[9]=rgb?2:6;
 return {bytes:Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]),alpha};
}
function fixture(options){const p=png(options),files=new Map(),add=(id,b)=>{const r={path:'/fixture/'+id,bytes:b.length,sha256:sha(b)};files.set(r.path,b);return r;};const source=add('source.png',p.bytes),mask=add('alpha.png',p.bytes),a=nativePngAlpha(p.bytes);const normalization={source,nativeAlpha:{output:mask,description:{kind:'queen.native-image-alpha.v1',sourceMode:'RGBA',rgbRepresentation:'straight',operation:'independent-straight-rgb-and-alpha-lanczos-to-768-v1',nativeAlphaSha256:a.sha256,decodedAlphaSha256:a.sha256,nativeRange:a.range,normalizedRange:a.range,alphaEstimated:false,foregroundRecovered:false,interiorOpacityGuaranteed:false}}};return {normalization,add,checked:async r=>{const b=files.get(r.path);assert.equal(sha(b),r.sha256);return b;}};}
test('actual PNG alpha decodes all five filters without promoting 253 to opaque',()=>{for(let filter=0;filter<=4;filter++){const p=png({filter}),a=nativePngAlpha(p.bytes);assert.deepEqual(a.alpha,p.alpha);assert.deepEqual(a.range,[0,253]);}});
test('a native neutral must carry the exact measured RGB and native alpha',()=>{
 const guide=png().bytes,rgb=png({rgb:true,filter:4}).bytes,opaque=png({opaque:true}).bytes;
 validateNeutralGuidePixels(guide,rgb,guide);
 assert.throws(()=>validateNeutralGuidePixels(guide,rgb,opaque),/differs from measured RGB or native alpha/);
 assert.throws(()=>validateInteriorOpacityCorrection(guide,opaque,'approved interior opacity'),/changed soft coverage/);
 assert.throws(()=>validateInteriorOpacityCorrection(guide,guide,''),/authorization required/);
});
test('explicit transparent request requires genuine source transparency and bound alpha',async()=>{
 const f=fixture();await validateNativeImageAlpha(f.normalization,{transparent_background:true},{transparentBackgroundRequested:true},f.checked);
 const opaque=fixture({opaque:true});await assert.rejects(validateNativeImageAlpha(opaque.normalization,{transparent_background:true},{},opaque.checked),/actual transparency/);
 const p=png({rgb:true});await assert.rejects(validateNativeImageAlpha({source:{}},{transparent_background:true},{},async()=>p.bytes),/requires native PNG alpha/);
 const bad=structuredClone(f.normalization);bad.nativeAlpha.description.decodedAlphaSha256='0'.repeat(64);await assert.rejects(validateNativeImageAlpha(bad,{},null,f.checked),/pixels\/provenance differ/);
 const dropped={source:f.normalization.source};await assert.rejects(validateNativeImageAlpha(dropped,{},null,f.checked),/provenance required/);
});

test('a later native principal binds RGB and alpha together without rerooting acquired geometry',async()=>{
 const f=fixture(),put=(id,v)=>f.add(id,Buffer.from(JSON.stringify(v))),crop=f.add('approved-crop.png',png({rgb:true}).bytes),native=f.normalization.source;
 const normalization={...f.normalization,schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',originalPreserved:true,creativeRetouch:false,output:f.add('normalized-rgb.png',png({rgb:true}).bytes)};
 const generation={source:crop,native,transparent_background:true,prompt:'Preserve the approved square portrait foreground.',toolOutput:'/native-tool-output.png'};
 const review={kind:'queen.native-principal-source-review.v1',native,nativeRgbViewed:native,referenceCrop:crop,testRenderingAuthorized:true,sourceOnly:true,productionAccepted:false,assessor:'Independent native review',reviewedAt:'2026-11-05T00:00:00Z',conclusion:'Native source is authorized for a real rendering test, not final admission.'};
 const value={kind:'queen.native-principal-appearance.v1',geometryReferenceRgbSha256:'1'.repeat(64),frontalCrop:crop,native,normalization:put('normal.json',normalization),generation:put('generation.json',generation),review:put('review.json',review)},expected={geometryReferenceRgbSha256:'1'.repeat(64),frontalCrop:crop};
 const result=await validateNativePrincipalAppearance(value,expected,f.checked);
 assert.deepEqual(result.observation.rgb,normalization.output);assert.deepEqual(result.observation.alpha,normalization.nativeAlpha.output);assert.equal(result.evidence.geometryAcquisitionRootRetained,true);assert.equal(result.evidence.productionAccepted,false);
 await assert.rejects(validateNativePrincipalAppearance({...value,geometryReferenceRgbSha256:'2'.repeat(64)},expected,f.checked),/geometry\/crop/);
 await assert.rejects(validateNativePrincipalAppearance({...value,native:crop},expected,f.checked),/normalization/);
 await assert.rejects(validateNativePrincipalAppearance({...value,generation:put('false-generation.json',{...generation,transparent_background:false})},expected,f.checked),/ImageGen/);
 await assert.rejects(validateNativePrincipalAppearance({...value,review:put('unreviewed.json',{...review,testRenderingAuthorized:false})},expected,f.checked),/native RGB test review/);
 await assert.rejects(validateNativePrincipalAppearance({...value,review:put('wrong-rgb-review.json',{...review,nativeRgbViewed:crop})},expected,f.checked),/native RGB test review/);
});
