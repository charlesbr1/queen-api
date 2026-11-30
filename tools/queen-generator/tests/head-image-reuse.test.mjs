import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import{fileURLToPath}from'node:url';
import{execFile}from'node:child_process';import{promisify}from'node:util';import{createHash}from'node:crypto';
import {completeRawHeadInput,requireNativeHeadImageReuse} from '../lib/portrait-review/head-image-reuse.mjs';
const input=()=>({api:['setControls'],controls:{yaw:-1,pitch:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0}});
const fixture=()=>({expectedInput:input(),actualInput:{api:['setControls'],controls:{...input().controls,roll:0,speechTongueTip:0,speechContact:0,speechLabiodental:0}},expectedPair:{archiveSha256:'a'.repeat(64),clientSha256:'b'.repeat(64)},actualPair:{archiveSha256:'a'.repeat(64),clientSha256:'b'.repeat(64)},resolvedState:{schema:'queen.resolved-static-head.v1',available:true,state:'ready',motionControls:{yaw:-1,pitch:0,roll:0,brow:0,speechOpening:-.16,speechWidth:0,speechProtrusion:0},mouthFrame:[350,530,100,0],observedHeadWeights:[0,1,0],semanticArticulation:null},imageProof:{width:768,height:768,pngSha256:'c'.repeat(64),rgbaSha256:'d'.repeat(64),file:'/native/final.png'}});
test('same complete raw call with explicit default channels can reuse a final full PNG only as a mapping',()=>{
 const r=requireNativeHeadImageReuse(fixture());assert.equal(r.visualAccepted,false);assert.equal(r.PNGBytesAndRGBADecodingRequired,true);
});
test('an old pair, semantic replacement, cached/missing state, crop or changed channel cannot qualify head reuse',()=>{
 for(const change of[f=>f.actualPair.archiveSha256='e'.repeat(64),f=>f.actualPair.clientSha256='e'.repeat(64),f=>f.actualInput.api=['setHeadMotionState','setSpeechPose'],f=>f.actualInput.controls.blink=.01,f=>f.actualInput.controls.eyeHorizontal=.1,f=>f.actualInput.controls.speechTongueTip=.1,f=>f.resolvedState={schema:'queen.resolved-static-head.v1',available:false,reason:'Old diagnostics'},f=>f.resolvedState.semanticArticulation={},f=>f.imageProof.width=205]){const f=fixture();change(f);assert.throws(()=>requireNativeHeadImageReuse(f));}
});
test('explicit jaw and unknown controls are not silently grouped with default coupling',()=>{
 const f=fixture();f.actualInput.controls.speechJaw=0;assert.throws(()=>requireNativeHeadImageReuse(f),/arguments/);
 assert.throws(()=>completeRawHeadInput({api:['setControls'],controls:{...input().controls,invented:0}}),/Unknown/);
 assert.throws(()=>completeRawHeadInput({api:['setControls'],controls:{...input().controls,yaw:NaN}}),/nonfinite/);
 const c={...input().controls,jawOpen:.5};delete c.speechOpening;
 assert.equal(completeRawHeadInput({api:['setControls'],controls:c}).controls.speechOpening,.5);
});
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),python=path.join(root,'.cache/queen-generator/toolchain/python/scientific/bin/python'),helper=path.join(root,'tools/queen-generator/lib/portrait-review/python/reconstruct_native_head_review.py'),run=promisify(execFile),hash=b=>createHash('sha256').update(b).digest('hex');
async function pixels(t,bad){
 try{await fs.access(python);}catch{t.skip('Pinned scientific Python is not installed');return;}
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'queen-head-reuse-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const image=path.join(dir,'native.png'),out=path.join(dir,'out');await fs.mkdir(out);
 await run(python,['-c',"from PIL import Image;import sys;Image.new('RGBA',(768,768),(10,20,30,127)).save(sys.argv[1])",image]);
 const bytes=await fs.readFile(image),rgba=Buffer.alloc(768*768*4);for(let i=0;i<rgba.length;i+=4){rgba[i]=10;rgba[i+1]=20;rgba[i+2]=30;rgba[i+3]=127;}
 const manifest=path.join(dir,'manifest.json');await fs.writeFile(manifest,JSON.stringify({schema:'queen.logical-native-head-image-mapping.v1',rows:[{logicalHeadJob:'head-test',image:{path:image,sha256:hash(bytes),bytes:bytes.length},rgbaSha256:bad?'f'.repeat(64):hash(rgba),reused:true,source:{kind:'reused-final-static-full-PNG'}}]}));
 if(bad){await assert.rejects(run(python,[helper,'--manifest',manifest,'--output-dir',out]),/Decoded full native RGBA differs/);assert.deepEqual(await fs.readdir(out),[]);return;}
 await run(python,[helper,'--manifest',manifest,'--output-dir',out]);const result=JSON.parse(await fs.readFile(path.join(out,'decoded-images-and-boards.json')));
 assert.equal(result.decodedRGBAVerified,true);assert.equal(result.sourcePNGsCopied,false);assert.equal(result.newCaptureClaimed,false);assert.deepEqual(result.boards[0].panels[0].rect,[0,0,768,768]);
 await run(python,['-c',"from PIL import Image;import sys;im=Image.open(sys.argv[1]);assert im.getpixel((400,500))==(10,20,30,127)",result.boards[0].image.path]);
 assert.equal(hash(await fs.readFile(image)),hash(bytes));
}
test('native board composition preserves semitransparent straight RGBA without copying source PNGs',t=>pixels(t,false));
test('a claimed PNG RGBA digest cannot be accepted from file hashes alone',t=>pixels(t,true));
