import test from 'node:test';import assert from 'node:assert/strict';
import {validateStyleManifest,decodePortraitStyle,readPortraitStyle,assertStyleBaseSupport,makeupPixelAllowed,replaceStyleRgb,prepareStyledMaterials} from '../src/appearance/portrait-style.mjs';
import {encodeContainer} from '../../../tools/queen-generator/lib/nodal2d/container-writer.mjs';
const photo=Buffer.from('UklGRh4AAABXRUJQVlA4TBIAAAAvAQAAEA8wDKM1I/Mf8MiI/gc=','base64');
const digest='a'.repeat(64),manifest=()=>({schema:'queen.appearance.makeup',version:1,id:'test-mouth',name:'Test',category:'mouth',reviewState:'approved',baseSha256:digest,operation:'replace-rgb-preserve-alpha-v1',provenance:{recipeSha256:digest,referenceSha256:digest,reviewSha256:digest},patches:[{group:'mouth',index:0,destination:[32,10],size:[2,1],chunk:1,baseImageSha256:digest}]});
const encoded=d=>encodeContainer([{kind:0,codec:1,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(d))},{kind:7,codec:0,alignment:16,logicalBytes:photo}]);
test('style container verifies digests and only carries a bounded local patch',async()=>{
 const s=await decodePortraitStyle(encoded(manifest()));assert.equal(s.patches.length,1);assert.deepEqual(s.patches[0].size,[2,1]);assert.deepEqual(s.patches[0].image,new Uint8Array(photo));
 const corrupt=encoded(manifest());corrupt[corrupt.length-1]^=1;await assert.rejects(decodePortraitStyle(corrupt));
});
test('makeup reader rejects the retired wire format even when given bytes directly',async()=>{
 const old={...manifest(),schema:'queen.appearance.style'};
 await assert.rejects(readPortraitStyle(encoded(old)),/unsupported format/);
});
test('reject mouth interior, wrong slot, duplicate textures and unknown fields',()=>{
 let d=manifest();d.patches[0].destination[1]=128;assert.throws(()=>validateStyleManifest(d),/oral interior/);
 d=manifest();d.category='eyes';assert.throws(()=>validateStyleManifest(d),/eye makeup/);
 d=manifest();d.patches.push({...d.patches[0],chunk:2});assert.throws(()=>validateStyleManifest(d),/duplicate/);
 d=manifest();d.patches[0].remoteUrl='https://example.invalid';assert.throws(()=>validateStyleManifest(d),/unknown/);
 d=manifest();d.patches[0].size=[769,1];assert.throws(()=>validateStyleManifest(d),/dimensions/);
});
test('RGB copy preserves source alpha, surrounding skin and source arrays',()=>{
 const base=new Uint8Array([190,150,120,255,80,40,30,128,150,125,110,255]);
 const copy=base.slice(),patch=new Uint8Array([90,12,35,255,250,200,180,0]);
 const out=replaceStyleRgb(base,patch,[3,1],[1,0],[2,1]);
 assert.deepEqual(base,copy);assert.deepEqual(out,new Uint8Array([190,150,120,255,45,6,18,128,150,125,110,255]));
});
test('reject soft support masks, painting outside authorized pixels and transparent persons',()=>{
 const base=new Uint8Array([100,90,80,255]);
 assert.throws(()=>replaceStyleRgb(base,new Uint8Array([90,10,30,128]),[1,1],[0,0],[1,1]),/binary/);
 assert.throws(()=>replaceStyleRgb(base,new Uint8Array([90,10,30,255]),[1,1],[0,0],[1,1],()=>false),/region/);
 assert.throws(()=>replaceStyleRgb(new Uint8Array(4),new Uint8Array([90,10,30,255]),[1,1],[0,0],[1,1]),/transparent/);
});
test('makeup on a packed mouth chart preserves its offset and transparent surroundings',()=>{
 const pixels=new Uint8Array([80,40,30,128,150,125,110,255]),base={pixels,rect:[1,1,2,1]};
 const patch=new Uint8Array([90,12,35,255,90,12,35,255]);
 assert.throws(()=>replaceStyleRgb(base,patch,[4,3],[0,1],[2,1]),/transparent/);
 const painted=replaceStyleRgb(base,patch,[4,3],[0,1],[2,1],(x,y)=>x<2&&y===1,true);
 assert.deepEqual(painted.rect,[1,1,2,1]);
 assert.deepEqual([...painted.pixels],[45,6,18,128,150,125,110,255]);
 assert.deepEqual([...pixels],[80,40,30,128,150,125,110,255]);
});
test('a style for another queen is rejected before decoding any image',async()=>{
 const style={manifest:{baseSha256:'b'.repeat(64)},patches:[]};
 await assert.rejects(prepareStyledMaterials({}, {},digest,[style]),/another .queen/);
});
test('an empty appearance returns an immutable base without cumulative edits',async()=>{
 const pixels=new Uint8Array([1,2,3,255]),base={photo:[pixels]};const out=await prepareStyledMaterials({},base,digest,[]);
 assert.notEqual(out,base);assert.equal(out.photo,base.photo);assert.deepEqual(pixels,new Uint8Array([1,2,3,255]));
});

// One bundle can carry several independent looks without duplicating identical images.
const {bundlePortraitStyles}=await import('../../../tools/queen-generator/lib/appearance-style/bundle.mjs');
test('bundle selects a named variant, preserves draft status and deduplicates patch payloads',async()=>{
 const a=manifest(),b=manifest();b.id='test-medium';b.reviewState='draft';
 const pack=await bundlePortraitStyles([encoded(a),encoded(b)],{defaultVariant:b.id});
 assert.equal(pack.report.imageChunks,1);assert.equal(pack.manifest.version,2);
 const selected=await readPortraitStyle({source:pack.bytes,variant:a.id});
 assert.equal(selected.manifest.id,a.id);assert.equal(selected.manifest.reviewState,'approved');
 assert.equal(selected.variants.length,2);assert.deepEqual(selected.patches[0].image,new Uint8Array(photo));
 const fallback=await decodePortraitStyle(pack.bytes);assert.equal(fallback.manifest.id,b.id);assert.equal(fallback.manifest.reviewState,'draft');
 await assert.rejects(readPortraitStyle({source:pack.bytes,variant:'absent'}),/unknown variant/);
 await assert.rejects(readPortraitStyle({source:pack.bytes,variant:b.id,extra:true}),/unknown manifest fields/);
});
test('bundle rejects duplicate ids, wrong base, malformed inactive variants and hidden chunks',async()=>{
 await assert.rejects(bundlePortraitStyles([encoded(manifest()),encoded(manifest())]),/Duplicate variant/);
 const b=manifest();b.id='other';b.baseSha256='b'.repeat(64);
 await assert.rejects(bundlePortraitStyles([encoded(manifest()),encoded(b)]),/different .queen/);
 const {manifest:pack}=await bundlePortraitStyles([encoded(manifest())]);
 const bad=structuredClone(pack);bad.variants.push({...bad.variants[0],id:'bad',patches:[{...bad.variants[0].patches[0],destination:[32,129]}]});
 assert.throws(()=>validateStyleManifest(bad),/oral interior/);
 const inactive=structuredClone(pack);inactive.variants.push({...inactive.variants[0],id:'inactive',patches:[{...inactive.variants[0].patches[0],size:[1,1]}]});
 await assert.rejects(decodePortraitStyle(encoded(inactive)),/dimension|size/);
 await assert.rejects(decodePortraitStyle(encoded({...manifest(),patches:[{...manifest().patches[0],chunk:2}]})),/invalid patch chunk/);
});

test('decoded styles own their input bytes after verification',async()=>{
 const bytes=encoded(manifest()),decoded=await decodePortraitStyle(bytes);bytes.fill(0);
 assert.deepEqual(decoded.patches[0].image,new Uint8Array(photo));
});

test('a failed HTTP style download cancels its response body before rejecting',async t=>{
 let cancelled=0;
 t.mock.method(globalThis,'fetch',async()=>({ok:false,status:404,
  body:new ReadableStream({cancel(){cancelled++;}}),headers:new Headers()}));
 await assert.rejects(readPortraitStyle('https://example.invalid/missing.makeup'),/download failed: HTTP 404/);
 assert.equal(cancelled,1);
});

test('unsupported corrective lip copies fail explicitly; a jewelry attachment cannot be tinted',()=>{
 assert.throws(()=>assertStyleBaseSupport({manifest:{mouthBank:{commissuralTissue:{}}}},['mouth']),/commissural/);
 assert.throws(()=>assertStyleBaseSupport({manifest:{mouthBank:{preparedMaterials:{anatomicalOwnership:{mobileLabial:[{}]}}}}},['mouth']),/mobile-labial/);
 const decoded={manifest:{mouthBank:{anchors:Array(5)}}};assert.equal(makeupPixelAllowed(decoded,'mouth','mouth',10,10,44),true);assert.equal(makeupPixelAllowed(decoded,'mouth','mouth',10,10,45),false);
});

test('observed geometry without photographs accepts makeup; corrective photographs stay blocked',()=>{
 assert.doesNotThrow(()=>assertStyleBaseSupport({observedHead:{photographs:{kind:'observed-head-no-photographs-v1',patches:[]}}},['eyes']));
 for(const photographs of [{kind:'observed-head-photographs-v2',patches:[{}]},{kind:'observed-head-no-photographs-v1',patches:[{}]},{}])assert.throws(()=>assertStyleBaseSupport({observedHead:{photographs}},['eyes']),/correction photographs/);
});

test('corrective chart domains exclude oral contents, other observations and unused commissural corners',()=>{
 const bank={preparedMaterials:{observations:[{id:'lip',texture:{bounds:[0,0,1,1],width:10,height:10}},{id:'teeth',texture:{bounds:[0,0,1,1],width:10,height:10}}],anatomicalOwnership:{mobileLabial:[{observation:'lip',regions:[[[.1,.1],[.4,.1],[.4,.4],[.1,.4]]]}]}},commissuralTissue:{textures:[{}],bounds:[-.1,-.18,.1,.08],blend:{centres:[[.025,-.055],[-.025,-.055]],radii:[.075,.115]}}};
 const d={manifest:{mouthBank:bank}};
 assert.equal(makeupPixelAllowed(d,'mouth','oral',2,2,0),true);
 for(const [category,index,x,y]of [['eyes',0,2,2],['mouth',1,2,2],['mouth',0,8,8]])assert.equal(makeupPixelAllowed(d,category,'oral',x,y,index),false);
 assert.equal(makeupPixelAllowed(d,'mouth','commissural',79,61,0),true);
 assert.equal(makeupPixelAllowed(d,'mouth','commissural',0,0,0),false);
 assert.equal(makeupPixelAllowed(d,'eyes','commissural',79,61,0),false);
 for(const group of ['commissural','oral']){const m=manifest();m.patches[0].group=group;assert.doesNotThrow(()=>validateStyleManifest(m));m.category='eyes';assert.throws(()=>validateStyleManifest(m),/eye makeup/);}
});

test('oral patches copy the native Map privately, preserve alpha and leave other observations untouched',async t=>{
 const image=new Uint8Array(photo),{styleSha256}=await import('../src/appearance/portrait-style.mjs');
 const pixels=new Uint8Array([100,90,80,128]),untouched=new Uint8Array([1,2,3,255]),base={oralPixels:new Map([[0,pixels],[1,untouched]])};
 const decoded={manifest:{mouthBank:{preparedMaterials:{observations:[{id:'lip',texture:{bounds:[0,0,1,1],width:1,height:1}}],anatomicalOwnership:{mobileLabial:[{observation:'lip',regions:[[[0,0],[1,0],[1,1],[0,1]]]}]}}}},mouthBank:{oralMedia:[{image,size:[1,1]}]}};
 const old=Object.fromEntries(['createImageBitmap','OffscreenCanvas'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));t.after(()=>{for(const[k,d]of Object.entries(old)){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}});
 globalThis.createImageBitmap=async()=>({close(){}});
 globalThis.OffscreenCanvas=class{getContext(){return{drawImage(){},getImageData(){return{data:new Uint8Array([120,20,50,255])};}}}};
 const style={manifest:{category:'mouth',baseSha256:digest},patches:[{group:'oral',index:0,size:[1,1],destination:[0,0],baseImageSha256:await styleSha256(image),image}]};
 const out=await prepareStyledMaterials(decoded,base,digest,[style]);
 assert.notEqual(out.oralPixels,base.oralPixels);assert.equal(out.oralPixels.get(1),untouched);assert.deepEqual(out.oralPixels.get(0),new Uint8Array([60,10,25,128]));assert.deepEqual(pixels,new Uint8Array([100,90,80,128]));
});

test('embedded eye makeup blends its edge when a haircut changes the photograph', async t => {
 const {styleSha256} = await import('../src/appearance/portrait-style.mjs');
 const original = new Uint8Array([1]), replacement = new Uint8Array([2]);
 const originalSha = await styleSha256(original), replacementSha = await styleSha256(replacement);
 const size = [24, 24], pixels = new Uint8Array(24 * 24 * 4), patch = new Uint8Array(24 * 24 * 4);
 for (let i = 0; i < pixels.length; i += 4) {
  pixels.set([50, 40, 30, 255], i);
  patch.set([150, 140, 130, 255], i);
 }
 patch[3] = 0;
 const descriptors = ['createImageBitmap', 'OffscreenCanvas'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
 t.after(() => {
  for (const [key, descriptor] of descriptors) {
   if (descriptor) Object.defineProperty(globalThis, key, descriptor);
   else delete globalThis[key];
  }
 });
 globalThis.createImageBitmap = async () => ({close() {}});
 globalThis.OffscreenCanvas = class {
  getContext() { return {drawImage() {}, getImageData() { return {data: patch}; }}; }
 };
 const decoded = {
  manifest: {size},
  rig: {plan: {routes: new Map([['0:blink', {features: [{frames: [[12, 12, 32, 0]]}]}]])}},
 };
 const entry = {group: 'portrait', index: 0, size, destination: [0, 0], image: original, baseImageSha256: originalSha};
 const manifest = {category: 'eyes', baseSha256: digest, patches: [entry]};
 const base = {photo: [pixels]};
 const baseStyle = {manifest, patches: [entry], haircutDigests: new Map([['portrait:0', originalSha]])};
 const native = await prepareStyledMaterials({...decoded, media: [{image: original}]}, base, digest, [baseStyle]);
 assert.equal(native.photo[0][4], 150);
 const reboundStyle = {...baseStyle, patches: [{...entry, baseImageSha256: replacementSha}],
  haircutDigests: new Map([['portrait:0', replacementSha]])};
 const cut = await prepareStyledMaterials({...decoded, media: [{image: replacement}]}, base, digest, [reboundStyle]);
 assert.deepEqual(cut.photo[0].slice(0, 8), new Uint8Array([50, 40, 30, 255, 53, 43, 33, 255]));
 assert.deepEqual(cut.photo[0].slice(1200, 1204), new Uint8Array([150, 140, 130, 255]));
 assert.equal(pixels[4], 50);
});

test('rebundling a multi-variant file snapshots caller-owned bytes and the input list before awaiting',async()=>{
 const a=manifest(),b=manifest();b.id='second';
 const original=await bundlePortraitStyles([encoded(a),encoded(b)]);
 const c=manifest();c.id='third';
 const inputs=[original.bytes,encoded(c)],pending=bundlePortraitStyles(inputs);
 original.bytes.fill(0);inputs[1].fill(0);inputs.length=0;
 const bundled=await pending;
 assert.deepEqual(bundled.manifest.variants.map(v=>v.id),[a.id,b.id,c.id]);
 assert.equal((await decodePortraitStyle(bundled.bytes,{variant:b.id})).manifest.id,b.id);
});
