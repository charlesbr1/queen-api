import test from 'node:test';
import assert from 'node:assert/strict';
import {validateManifest,validateGeometry,certifyFields,RENDERING_V2} from '../lib/stable-appearance/schema.mjs';
import {decodeStableAppearance,validateFacePhoto} from '../lib/stable-appearance/codec.mjs';
import {observedControlForAngles} from '../lib/stable-appearance/angular-controls.mjs';
import {encodeContainer} from '../lib/nodal2d/container-writer.mjs';

function manifest(){const nodes=[[0,0],[-1,0],[0,-1],[1,0],[0,1]],triangles=[[0,1,2],[0,2,3],[0,3,4],[0,4,1]];return {schema:'queen.face.stable-appearance',version:1,diagnostic:true,productionAccepted:false,size:[768,768],vertices:5,triangles:4,nodes,controlTriangles:triangles,calibration:{requestedDegreesPerUnit:{yaw:9,pitch:9},nativeRelativeYawPitch:nodes.map(p=>p.map(x=>x*12)),controlNodes:nodes,triangles},nativeIris:Array.from({length:5},()=>[[310,300],[440,300]]),nativeIrisRadii:Array.from({length:5},()=>[9,9]),nativeNose:Array.from({length:5},()=>[[370,350],[350,410],[400,410]]),sources:Array.from({length:5},()=>({kind:'native-photo',rgbSha256:'a'.repeat(64),evidenceSha256:'b'.repeat(64)}))};}
function geometry(){const reference=new Float32Array([0,0,1,0,1,1,0,1,.5,.5]),indices=new Uint32Array([0,1,4,1,2,4,2,3,4,3,0,4]),source=new Float32Array(50);for(let i=0;i<5;i++){source.set(reference,i*10);if(i)source[i*10+8+(i%2)]+=(i<3?1:-1)*.15;}return {reference,source,target:source.slice(),indices};}

test('Reference depth archives declare their rendering contract and keep v1 compatibility',()=>{
 const m=manifest();validateManifest(m);m.version=2;m.rendering={...RENDERING_V2};validateManifest(m);
 delete m.rendering;assert.throws(()=>validateManifest(m),/Unknown or missing/);
 m.rendering={...RENDERING_V2,appearance:'unregistered-photos'};assert.throws(()=>validateManifest(m),/Unsupported reference/);
 m.rendering={...RENDERING_V2};m.version=1;assert.throws(()=>validateManifest(m),/Unknown or missing/);
});

test('Stable portrait geometry covers the canvas continuously, including simultaneous controls',()=>{
 const m=manifest(),g=geometry();assert.equal(validateManifest(m).chunkCount,12);const c=validateGeometry(m,g);assert.equal(c.target.flips,0);assert.ok(c.target.minimumArea>10000);
 for(let y=-10;y<=10;y++)for(let p=-10;p<=10;p++)if(Math.abs(y)+Math.abs(p)<=10){const c=observedControlForAngles({yaw:y/10,pitch:p/10,jawOpen:.4,blink:.6},m.calibration);assert.ok(Math.abs(c.yaw-y*.075)<1e-10);assert.ok(Math.abs(c.pitch-p*.075)<1e-10);assert.equal(c.blink,.6);}
});
test('An interior fold is rejected even when all three native triangles are positive',()=>{
 const f=[];for(const t of [0,2*Math.PI/3,4*Math.PI/3])for(const a of [0,2*Math.PI/3,4*Math.PI/3])f.push(.5+.3*Math.cos(a+t),.5+.3*Math.sin(a+t));
 assert.throws(()=>certifyFields(new Float32Array(f),new Uint32Array([0,1,2]),3,[[0,1,2]]),/folds or degenerates/);
});
test('A broken reference, a moving canvas edge and a missing face triangle fail closed',()=>{
 const m=manifest();let g=geometry();g.target[8]+=.01;assert.throws(()=>validateGeometry(m,g),/Neutral/);
 g=geometry();g.target[10]=.01;assert.throws(()=>validateGeometry(m,g),/Moving canvas/);
 g=geometry();g.indices.set([0,1,4],3);assert.throws(()=>validateGeometry(m,g),/Duplicate/);
 g=geometry();g.source[18]=NaN;assert.throws(()=>validateGeometry(m,g),/Nonfinite/);
});
test('Control holes, duplicate observations and unsupported metadata are rejected',()=>{
 let m=manifest();m.controlTriangles.pop();assert.throws(()=>validateManifest(m),/Hole|cover|boundary/);
 m=manifest();m.nodes.push([0,0]);assert.throws(()=>validateManifest(m),/Canonical/);
 m=manifest();m.remoteTextureUrl='https://example.invalid/a.png';assert.throws(()=>validateManifest(m),/Unknown/);
 m=manifest();m.productionAccepted=true;assert.throws(()=>validateManifest(m),/Unsupported/);
});
test('Angular calibration cannot manufacture rotation beyond measured photographs',()=>{
 let m=manifest();m.calibration.requestedDegreesPerUnit.pitch=20;assert.throws(()=>validateManifest(m),/outside the measured/);
 m=manifest();m.calibration.nativeRelativeYawPitch[2]=[0,12];assert.throws(()=>validateManifest(m),/Folded angular/);
 assert.throws(()=>observedControlForAngles({yaw:.8,pitch:.8},manifest().calibration),/Invalid calibrated/);
});
test('Feature measurements and photograph provenance remain bounded and explicit',()=>{
 let m=manifest();m.nativeIrisRadii[0][0]=Infinity;assert.throws(()=>validateManifest(m),/radius/);
 m=manifest();m.nativeNose[2][0][0]=-1;assert.throws(()=>validateManifest(m),/outside/);
 m=manifest();m.sources[0].kind='derived-flux-face-repair';assert.throws(()=>validateManifest(m),/Native reference/);
});
function webp(w=768,h=768){const b=new Uint8Array(26),v=new DataView(b.buffer),str=(s,i)=>b.set(new TextEncoder().encode(s),i);str('RIFF',0);v.setUint32(4,18,true);str('WEBPVP8L',8);v.setUint32(16,5,true);b[20]=0x2f;v.setUint32(21,(w-1)|((h-1)<<14),true);return b;}
test('Lossless facial media cannot alter canvas size or append a hidden extra image',()=>{
 assert.equal(validateFacePhoto(webp(),[768,768]).width,768);
 assert.throws(()=>validateFacePhoto(webp(1024,768),[768,768]),/dimensions/);
 const b=new Uint8Array(28);b.set(webp());assert.throws(()=>validateFacePhoto(b,[768,768]),/envelope/);
 const v=webp();v[12]=65;assert.throws(()=>validateFacePhoto(v,[768,768]),/static lossless/);
});
test('Archive directory integrity is verified before decoding any image or geometry',async()=>{
 const chunks=Array.from({length:12},(_,i)=>({kind:i===0?0:5,codec:0,alignment:16,logicalBytes:new Uint8Array([1,2,3])}));
 const b=encodeContainer(chunks);b[64]^=1;await assert.rejects(decodeStableAppearance(b),/hash|SHA|digest/i);
 await assert.rejects(decodeStableAppearance(new Uint8Array(4)),/header/i);
});
