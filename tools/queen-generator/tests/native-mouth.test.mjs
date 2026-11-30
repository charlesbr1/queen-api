import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {validateManifest} from '../lib/stable-appearance/schema.mjs';
import {decodeStableAppearance} from '../lib/stable-appearance/codec.mjs';
import {encodeStableAppearance} from '../lib/stable-appearance/encoder.mjs';
import {createHash} from 'node:crypto';
import {encodeQueenExpressionTracks} from '../lib/nodal2d/expression-encoder.mjs';
import {proceduralQ14} from '../lib/nodal2d/schema.mjs';
import {RENDERING_V2,RENDERING_V4} from '../lib/stable-appearance/schema.mjs';
import {withMeasuredMotion} from '../lib/stable-appearance/measured-motion.mjs';
let fixture;
async function get(){
 if(!fixture){
  // Tiny format-only images and synthetic geometry: no local research archive
  // or FLUX model is needed to run these codec tests in a fresh checkout.
  const m=JSON.parse(await fs.readFile(new URL('./fixtures/expression-v3-manifest.json',import.meta.url))),rgba=new Uint8Array(await fs.readFile(new URL('./fixtures/format-rgba-768.webp',import.meta.url))),rgb=new Uint8Array(await fs.readFile(new URL('./fixtures/format-rgb-768.webp',import.meta.url)));
  const base=Float32Array.from(proceduralQ14(m.head.grid),v=>v/16384),nodeFields=new Float32Array(base.length*m.head.nodes.length);for(let i=0;i<m.head.nodes.length;i++)nodeFields.set(base,i*base.length);
  // Small deterministic Q14 interior perturbations avoid an unrealistic all-
  // zero residual payload exceeding the decoder's compression-ratio limit.
  let rng=0x12345678;for(let layer=1;layer<m.head.nodes.length;layer++)for(let y=1;y<79;y++)for(let x=1;x<79;x++)for(let axis=0;axis<2;axis++){rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;nodeFields[layer*base.length+(y*80+x)*2+axis]+=((rng>>>0)%17-8)/16384;}
  const sourceArchive=encodeQueenExpressionTracks({manifest:m,nodeFields,media:m.media.banks.map((_,textureId)=>({textureId,image:rgba})),meshes:[]}).bytes;
  const nodes=[[0,0],[-1,0],[0,-1],[1,0],[0,1]],triangles=[[0,1,2],[0,2,3],[0,3,4],[0,4,1]],hash=createHash('sha256').update(rgb).digest('hex');
  const manifest={schema:'queen.face.stable-appearance',version:3,diagnostic:true,productionAccepted:false,rendering:{...RENDERING_V2},size:[768,768],vertices:4,triangles:2,nodes,controlTriangles:triangles,calibration:{requestedDegreesPerUnit:{yaw:9,pitch:9},nativeRelativeYawPitch:nodes.map(p=>p.map(x=>x*12)),controlNodes:nodes,triangles},nativeIris:Array.from({length:5},()=>[[310,300],[440,300]]),nativeIrisRadii:Array.from({length:5},()=>[9,9]),nativeNose:Array.from({length:5},()=>[[370,350],[350,410],[400,410]]),sources:m.head.observations.map(s=>({kind:'native-photo',rgbSha256:s.sourceSha256,evidenceSha256:'b'.repeat(64)})),nativeMouth:{kind:'round-v1',frame:[380,550,100,0],points:[[-.5,0],[-.25,-.01],[0,-.025],[.25,-.01],[.5,0],[.25,.02],[0,.025],[-.25,.02]],imageSha256:hash,referenceRgbSha256:m.head.observations[0].sourceSha256,evidenceSha256:'a'.repeat(64)}};
  const reference=new Float32Array([0,0,1,0,1,1,0,1]),source=new Float32Array(40);for(let i=0;i<5;i++)source.set(reference,i*8);
  fixture={manifest,sourceArchive,geometry:{reference,source,target:source.slice(),indices:new Uint32Array([0,1,2,0,2,3])},masks:new Uint8Array(768*768*6),media:nodes.map((_,textureId)=>({textureId,image:textureId?rgb:rgba})),nativeMouth:{image:rgb}};
 }
 return structuredClone(fixture);
}
test('Native round observation round-trips without changing the reference geometry, rig or photographs',async()=>{
 const f=await get(),r=await encodeStableAppearance(f),d=await decodeStableAppearance(r.bytes);assert.equal(d.manifest.version,3);assert.deepEqual(d.nativeMouth.image,f.nativeMouth.image);assert.deepEqual(d.geometry,f.geometry);assert.deepEqual(d.media,f.media);assert.deepEqual(d.sourceArchive,f.sourceArchive);assert.deepEqual(d.masks,f.masks);assert.equal(d.productionAccepted,false);
});
test('Crossing, reversed and collapsed oral contours are rejected',async()=>{
 for(const change of [m=>m.points[2][1]=.3,m=>m.points[1][0]=.3,m=>{m.points[6][1]=m.points[2][1]}]){const f=await get();change(f.manifest.nativeMouth);assert.throws(()=>validateManifest(f.manifest),/Crossed|Unordered|aperture/);}
});
test('The observation cannot change the reference rendering mode or use another avatar lineage',async()=>{
 let f=await get();f.manifest.nativeMouth.referenceRgbSha256='f'.repeat(64);assert.throws(()=>validateManifest(f.manifest),/reference mismatch/);
 f=await get();f.manifest.rendering.appearance='native-whole-head';assert.throws(()=>validateManifest(f.manifest),/Unsupported reference/);
 f=await get();f.manifest.nativeMouth.url='https://example.invalid/texture';assert.throws(()=>validateManifest(f.manifest),/Unknown/);
});
test('Version, payload and declared image hash must agree',async()=>{
 let f=await get();delete f.nativeMouth;await assert.rejects(encodeStableAppearance(f),/media\/version/);
 f=await get();f.manifest.nativeMouth.imageSha256='f'.repeat(64);await assert.rejects(encodeStableAppearance(f),/image lineage/);
 f=await get();f.manifest.version=2;delete f.manifest.nativeMouth;await assert.rejects(encodeStableAppearance(f),/media\/version/);
 f=await get();f.manifest.version=3;delete f.manifest.nativeMouth;assert.throws(()=>validateManifest(f.manifest),/Unknown/);
});
async function motionFixture(withMouth=true){
 const f=await get();f.manifest.version=4;f.manifest.rendering={...RENDERING_V4};
 f.manifest.motionRig={kind:'measured-face-motion-v1',imageSha256:f.manifest.sources[0].rgbSha256,evidenceSha256:'e'.repeat(64),landmarks:Array.from({length:478},(_,i)=>[.2+(i%20)*.02,.2+Math.floor(i/20)*.02,-.01])};
 if(!withMouth){f.manifest.nativeMouth=null;delete f.nativeMouth;}return f;
}
test('Measured motion round-trips with or without the native round mouth, retaining every prior asset',async()=>{
 for(const mouth of [false,true]){const f=await motionFixture(mouth),encoded=await encodeStableAppearance(f),d=await decodeStableAppearance(encoded.bytes);assert.deepEqual(d.manifest,f.manifest);for(const key of ['geometry','sourceArchive','media','masks','nativeMouth'])assert.deepEqual(d[key],f[key]);assert.equal(d.productionAccepted,false);}
});
test('Motion landmarks must be finite, complete, bounded, and bound to the reference image',async()=>{
 for(const change of [m=>m.imageSha256='f'.repeat(64),m=>m.landmarks.pop(),m=>m.landmarks[1][2]=NaN,m=>m.landmarks[1][0]=1.1,m=>m.url='https://example.invalid/rig']){const f=await motionFixture();change(f.manifest.motionRig);assert.throws(()=>validateManifest(f.manifest));}
 const f=await motionFixture();delete f.manifest.motionRig;assert.throws(()=>validateManifest(f.manifest));
});
test('A v4 archive cannot hide an undeclared mouth observation or misstate its rendering model',async()=>{
 let f=await motionFixture();f.manifest.nativeMouth=null;await assert.rejects(encodeStableAppearance(f),/media\/version/);
 f=await motionFixture();f.manifest.rendering.geometry=RENDERING_V2.geometry;assert.throws(()=>validateManifest(f.manifest));
});
test('Generic enrichment validates the bound measurement and the continuous surface before packing',async()=>{
 const f=await get(),landmarks=Array.from({length:478},()=>[.5,.5,0]);landmarks[10]=[.5,.25,0];landmarks[152]=[.5,.75,0];landmarks[468]=[.4,.45,0];landmarks[473]=[.6,.45,0];
 for(const [side,ids] of [[0,[70,63,105,66,107]],[1,[336,296,334,293,300]]])ids.forEach((id,i)=>landmarks[id]=[.32+side*.25+i*.025,.39,0]);
 const row={imageSha256:f.manifest.sources[0].rgbSha256,landmarks},evidence={rows:[row]},result=withMeasuredMotion(f.manifest,f.geometry,evidence,'a'.repeat(64));assert.equal(result.manifest.version,4);assert.deepEqual(result.manifest.nativeMouth,f.manifest.nativeMouth);assert.equal(result.diagnostics.productionAccepted,false);
 assert.throws(()=>withMeasuredMotion(f.manifest,f.geometry,{rows:[row,row]},'a'.repeat(64)),/Exactly one/);
 assert.throws(()=>withMeasuredMotion(f.manifest,f.geometry,{rows:[{...row,imageSha256:'b'.repeat(64)}]},'a'.repeat(64)),/Exactly one/);
 f.geometry.target[8]+=.03;assert.throws(()=>withMeasuredMotion(f.manifest,f.geometry,evidence,'a'.repeat(64)),/consistent reference-depth/);
});
