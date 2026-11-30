import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {parseArgs} from 'node:util';
import {createRequire} from 'node:module';
import {EAR_PATCH_SIZE} from '../../../../packages/queen-client/src/appearance/jewel-layer.mjs';
import {NECK_TURN_GLSL} from '../../../../packages/queen-client/src/body/neck-turn.mjs';
const {values:v}=parseArgs({options:Object.fromEntries(['base','garment','out'].map(k=>[k,{type:'string'}]))});
for(const k of['base','out'])if(!v[k])throw Error('Missing --'+k);
const require=createRequire(import.meta.url),{build}=require('esbuild');
let browserRequire=require;if(process.env.QUEEN_PLAYWRIGHT_ENTRY)browserRequire=createRequire(process.env.QUEEN_PLAYWRIGHT_ENTRY);
const {chromium}=browserRequire('playwright');
const bundled=await build({stdin:{contents:"export {QueensNeckBody,QueensBodyFoundation} from './packages/queen-client/src/body/neck-body.ts';export {createNeckBodyComposition} from './packages/queen-client/src/body/body-compositor.mjs';",resolveDir:new URL('../../../../',import.meta.url).pathname},bundle:true,format:'esm',platform:'browser',write:false});
const queen=await fs.readFile(v.base),garment=v.garment?await fs.readFile(v.garment):null;
const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');if(req.url==='/module.js'){res.setHeader('Content-Type','text/javascript');res.end(bundled.outputFiles[0].contents);}else if(req.url==='/queen')res.end(queen);else if(req.url==='/garment'&&garment)res.end(garment);else res.end('<!doctype html><meta charset="utf-8">');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const source=await fs.readFile(new URL('../../../../packages/queen-client/src/body/body-compositor.mjs',import.meta.url),'utf8');
const vs=source.match(/const VS=`([\s\S]*?)`;/)[1].replaceAll('${NECK_TURN_GLSL}',NECK_TURN_GLSL);
const frag=source.match(/const FS=`([\s\S]*?)`;/)[1]
 .replaceAll('${NECK_TURN_GLSL}',NECK_TURN_GLSL)
 .replaceAll('${frontLocksTop}',source.match(/const frontLocksTop=(\d+);/)[1])
 .replaceAll('${EAR_PATCH_SIZE}',String(EAR_PATCH_SIZE));
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader']});
try {
 const page=await browser.newPage();await page.goto(origin);
 const report=await page.evaluate(async ({vs,frag,hasGarment})=>{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
  const gl=canvas.getContext('webgl2',{premultipliedAlpha:true,preserveDrawingBuffer:true,antialias:false});if(!gl)throw Error('WebGL2 unavailable');
  const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
  const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,vs));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,frag));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
  for(const[loc,values]of[[0,[0,0,768,0,0,768,768,0,768,768,0,768]],[1,[0,0,1,0,0,1,1,0,1,1,0,1]]]){const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,Float32Array.from(values),gl.STATIC_DRAW);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);}gl.vertexAttrib1f(2,1);
  const textures=[];for(const [unit,name]of['image','neckCut','garment','skinGuide'].entries()){gl.activeTexture(gl.TEXTURE0+unit);const t=gl.createTexture();textures.push(t);gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.uniform1i(gl.getUniformLocation(program,name),unit);}
  const upload=(unit,rgba)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,textures[unit]);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,Uint8Array.from(rgba));};
  const set=n=>gl.getUniformLocation(program,n),skin=[160,96,64],hair=[20,18,16],fabric=[204,204,204];
  gl.uniform2f(set('viewport'),768,768);for(const n of['hasSkinGuide','semantic','hasGarment'])gl.uniform1i(set(n),1);gl.viewport(0,0,1,1);gl.disable(gl.DITHER);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const read=()=>{const p=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return Array.from(p);};const cases=[];
  for(const version of[2,3])for(const headAlpha of[.4,1])for(const fraction of(version===3?[0,.25,.5,1]:[1]))for(const alphaByte of[0,64,128,192,255]){
   const a=alphaByte/255,h= Math.round(headAlpha*255)/255,s=version===3?Math.round(fraction*255)/255:1;
   const C=skin.map((x,i)=>Math.round(h*(s*x+(1-s)*hair[i]))),G=fabric.map(x=>Math.round(x*a)),guide=skin.map(x=>Math.round(x*s));
   upload(0,[...C,Math.round(h*255)]);upload(1,[0,255,255,255]);upload(2,[...G,alphaByte]);upload(3,[...guide,Math.round(s*255)]);
   gl.uniform2f(set('bodySize'),768,768);gl.uniform1i(set('advanced'),version===3?1:0);gl.uniform1i(set('skinUnmix'),version===3?1:0);gl.uniform1i(set('mode'),2);
   gl.clearColor(...skin.map(x=>x/255),1);gl.clear(gl.COLOR_BUFFER_BIT);gl.enable(gl.BLEND);gl.drawArrays(gl.TRIANGLES,0,6);
   const actual=read(),visible=1-h+h*s,expected=skin.map((x,i)=>Math.round(h*(1-s)*hair[i]+(1-a)*(h*s+1-h)*x+visible*G[i]));
   const error=Math.max(...expected.map((x,i)=>Math.abs(x-actual[i])),Math.abs(actual[3]-255));
   gl.disable(gl.BLEND);gl.uniform1i(set('mode'),6);gl.drawArrays(gl.TRIANGLES,0,6);const mask=read(),maskError=Math.abs(mask[0]-Math.round(alphaByte*visible));
   cases.push({version,headAlpha:h,skinFraction:s,garmentAlpha:a,actual,expected,error,maskError});
  }
  // Below the native head square the garment still covers the whole torso.
  upload(2,[102,102,102,128]);gl.uniform2f(set('bodySize'),768,1536);gl.uniform1i(set('mode'),2);gl.disable(gl.BLEND);gl.drawArrays(gl.TRIANGLES,0,6);const torso=read();
  const {QueensNeckBody,QueensBodyFoundation,createNeckBodyComposition}=await import('/module.js');const foundation=await QueensBodyFoundation.load('/queen');const body=await QueensNeckBody.fromFoundation(foundation,hasGarment?'/garment':null);
  const allocations=[],create=gl.createTexture.bind(gl),texImage=gl.texImage2D.bind(gl);let observedBytes=0;
  gl.createTexture=()=>{const t=create();allocations.push(t);return t;};gl.texImage2D=(...args)=>{observedBytes+=args[3]*args[4]*4;return texImage(...args);};
  // The generic checker also accepts historical foundations with hair.
  const composition=body.createComposition({projectSurfacePoint:p=>p,projectHairPoint:p=>p})(gl),counted=composition.gpuTextureBytes;
  composition.dispose();composition.dispose();const afterDispose=composition.gpuTextureBytes,liveTextures=allocations.filter(t=>gl.isTexture(t)).length;
  gl.createTexture=create;gl.texImage2D=texImage;
  // A cropped colour guide must keep its own authored position, independently
  // of the larger numerical cut chart, including after head projection.
  canvas.width=768;canvas.height=1024;
  const material=(rect,colour)=>{const pixels=new Uint8Array(rect[2]*rect[3]*4);for(let k=0;k<pixels.length;k+=4)pixels.set(colour,k);return{rect,pixels};};
  const materials={base:material([0,640,1,1],[0,0,0,0]),neck:material([0,640,768,384],[0,0,0,0]),front:material([0,640,768,384],[96,96,96,255]),cut:material([0,640,768,128],[0,255,255,255]),skinGuide:material([280,660,160,80],[160,96,64,255])};
  const fixture={bytes:0,materials,manifest:{version:3,size:[768,1024],rig:{kind:'anchored-neck-shoulders-v2',columns:3,rows:3,profile:[[650,0,768,1],[1024,0,768,0]],relief:0},anatomy:{kind:'cervical-volume-v1',pivot:[384,810],profile:[[650,0,768,0],[800,0,768,0],[1024,0,768,0]],twistGain:0,pitchGain:0,rollGain:0},hair:[],garment:null,guideModel:'skin-unmix-v1',skinKey:{kind:'skin-chroma-v1',mean:[.5,.3],precision:[1,0,1],distance:[4,12],luminance:[0,.1]},lighting:{kind:'relative-photo-v1',direction:[0,0,1],ambient:1,diffuse:0,strength:0,range:[1,1],chin:{point:[384,625],offset:[0,0],radius:[24,4],opacity:0,softness:1},contact:{radius:0,opacity:0}}}};
  const native=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,native);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,768,768,0,gl.RGBA,gl.UNSIGNED_BYTE,material([0,0,768,768],[160,96,64,255]).pixels);
  const croppedGuides=[];
  for(const[dx,dy]of[[0,0],[12,6]]){
   const c=createNeckBodyComposition(fixture,{projectSurfacePoint:p=>[p[0]+dx/768,p[1]+dy/768],readLightingEnabled:()=>false})(gl);c.draw({texture:native,width:768,height:768,time:0});
   for(const[x,y,expected]of[[300+dx,700+dy,[96,96,96,255]],[500,700,[160,96,64,255]],[274+dx,700+dy,[160,96,64,255]],[384,400,[160,96,64,255]]]){const pixel=new Uint8Array(4);gl.readPixels(x,1023-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);croppedGuides.push({projection:[dx,dy],point:[x,y],actual:Array.from(pixel),expected});}
   c.dispose();
  }
  // Both collar pieces overlap the same skin. Only the front piece covers it.
  const neck=material([0,640,768,384],[0,0,0,0]);
  for(let y=650;y<800;y++)for(let x=300;x<500;x++)neck.pixels.set([160,96,64,255],((y-640)*768+x)*4);
  const collarFixture={...fixture,materials:{...materials,neck,
   rear:material([250,670,200,80],[220,220,220,255]),front:material([400,700,200,60],[90,90,90,255])},
   manifest:{...fixture.manifest,garment:{kind:'elastic-collar-v1',columns:9,rows:9,rim:[[250,660],[384,690],[520,660]],depth:140,follow:.2,lateralFeather:48,maxMotion:16}}};
  gl.bindTexture(gl.TEXTURE_2D,native);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,768,768,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  const collarLayers=[];
  for(const [dx,dy] of [[0,0],[12,6],[-12,-6]]){
   const c=createNeckBodyComposition(collarFixture,{projectSurfacePoint:p=>[p[0]+dx/768,p[1]+dy/768],readLightingEnabled:()=>false})(gl);
   c.draw({texture:native,width:768,height:768,time:0});
   for(const [x,y,expected] of [[270,690,[220,220,220,255]],[370,690,[160,96,64,255]],[435,730,[90,90,90,255]],[220,690,[0,0,0,0]]]){
    const pixel=new Uint8Array(4);gl.readPixels(x,1023-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    collarLayers.push({projection:[dx,dy],point:[x,y],actual:Array.from(pixel),expected});
   }
   c.dispose();
  }
  gl.bindTexture(gl.TEXTURE_2D,native);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,768,768,0,gl.RGBA,gl.UNSIGNED_BYTE,material([0,0,768,768],[20,18,16,255]).pixels);
  const shoulder=material([0,640,768,384],[0,0,0,0]);
  for(let y=690;y<780;y++)for(let x=160;x<650;x++)shoulder.pixels.set([96,58,38,153],((y-640)*768+x)*4);
  const shoulderFixture={...fixture,materials:{...materials,neck:shoulder,
   front:material([0,725,768,100],[90,90,90,255])}};
  const shoulders=[];
  for(const rearShoulders of [[],['right']]){
   const c=createNeckBodyComposition(shoulderFixture,{projectSurfacePoint:p=>p,rearShoulders,readLightingEnabled:()=>false})(gl);
   c.draw({texture:native,width:768,height:768,time:0});
   for(const [x,y,expected] of [[180,708,[20,18,16,255]],[550,708,rearShoulders.length?[104,65,44,255]:[20,18,16,255]],
    [550,736,rearShoulders.length?[90,90,90,255]:[20,18,16,255]],[700,708,[20,18,16,255]]]){
    const pixel=new Uint8Array(4);gl.readPixels(x,1023-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    shoulders.push({rearShoulders,point:[x,y],actual:Array.from(pixel),expected});
   }
   c.dispose();
  }
  gl.deleteTexture(native);
  return {cases,maximumPixelError:Math.max(...cases.map(c=>c.error)),maximumVisibilityError:Math.max(...cases.map(c=>c.maskError)),torso,croppedGuides,collarLayers,shoulders,memory:{counted,observedBytes,afterDispose,liveTextures,textureCount:allocations.length},glError:gl.getError()};
 },{vs,frag,hasGarment:!!garment});
 assert.ok(report.maximumPixelError<=2,JSON.stringify(report.cases.filter(c=>c.error>2)));assert.ok(report.maximumVisibilityError<=1);
 assert.deepEqual(report.torso,[102,102,102,128]);assert.equal(report.glError,0);
 for(const probe of [...report.croppedGuides,...report.collarLayers,...report.shoulders])assert.deepEqual(probe.actual,probe.expected,JSON.stringify(probe));
 assert.ok(report.memory.counted>0);assert.equal(report.memory.counted,report.memory.observedBytes);assert.equal(report.memory.afterDispose,0);assert.equal(report.memory.liveTextures,0);
 await fs.writeFile(v.out,JSON.stringify({passed:true,queenSha256:createHash('sha256').update(queen).digest('hex'),garmentSha256:garment?createHash('sha256').update(garment).digest('hex'):null,compositorSha256:createHash('sha256').update(source).digest('hex'),...report},null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({passed:true,cases:report.cases.length,croppedGuideProbes:report.croppedGuides.length,collarLayerProbes:report.collarLayers.length,maximumPixelError:report.maximumPixelError,maximumVisibilityError:report.maximumVisibilityError,memory:report.memory}));
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
