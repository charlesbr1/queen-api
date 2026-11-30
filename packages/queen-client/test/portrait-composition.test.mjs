import assert from 'node:assert/strict';
import test from 'node:test';
import {createPortraitComposition,markReusableBodyComposition} from '../src/head/stable-appearance/portrait-composition.mjs';
import {createPortraitTarget} from '../src/head/stable-appearance/portrait-target.mjs';

function fixture(samples = [2], frontHair) {
 const objects = new Set(), calls = [], constants = new Map();
 const gl = new Proxy({
  getInternalformatParameter: () => samples,
  checkFramebufferStatus: () => gl.FRAMEBUFFER_COMPLETE,
 }, {get(target, key) {
  if (key in target) return target[key];
  if (/^[A-Z0-9_]+$/.test(key)) { if (!constants.has(key)) constants.set(key, constants.size + 1); return constants.get(key); }
  if (String(key).startsWith('create')) return () => { const o = {kind:key}; objects.add(o); return o; };
  if (String(key).startsWith('delete')) return o => { objects.delete(o); };
  return (...args) => { calls.push([key,...args]); };
 }});
 const canvas = {width:768,height:768}; let target;
 const sizes = [], features = {resize(w,h) { sizes.push([w,h]); if (!target) {canvas.width=w;canvas.height=h;} },render(){ target?.bindDraw(); }};
 const manager = createPortraitComposition(canvas,gl,features,value=>{target=value;},frontHair);
 return {gl,objects,calls,canvas,sizes,features,manager};
}
test('the first body frame waits for its shoulder locks', async () => {
 let start=0,ready;
 const work=Promise.withResolvers();
 const f=fixture([2],{get ready(){return ready;},load(){start++;return work.promise;}});
 const layers=[{id:'test-lock'}],frames=[];
 const body=height=>({width:768,height,portraitSize:768,
  draw(frame){frames.push(frame.frontHair);},dispose(){}});
 f.manager.render();
 f.manager.set(()=>body(768));
 f.manager.render();
 assert.equal(start,0);
 f.manager.set(()=>body(1024));
 f.manager.render();
 f.manager.render();
 assert.equal(start,1);
 assert.deepEqual(frames,[undefined]);
 assert.equal(f.canvas.height,768);
 ready=layers;work.resolve(layers);
 await work.promise;
 assert.deepEqual(frames,[undefined,layers]);
 f.manager.set(()=>body(1024));
 f.manager.render();
 assert.equal(frames.at(-1),layers);
 assert.equal(start,1);
 f.manager.dispose();
});
test('a late hair decode cannot repaint a detached body', async () => {
 const work=Promise.withResolvers(), f=fixture([2],{load:()=>work.promise});
 let draws=0;
 f.manager.set(()=>({width:768,height:1024,portraitSize:768,
  draw(frame){draws++;assert.equal(frame.frontHair,undefined);},dispose(){}}));
 f.manager.render();
 f.manager.set(undefined);
 work.resolve([{id:'late-lock'}]);
 await work.promise;
 assert.equal(draws,0);
 assert.deepEqual([f.canvas.width,f.canvas.height],[768,768]);
 assert.equal(f.manager.textureBytes,0);
});
test('the body still renders if optional shoulder hair could not be decoded', async () => {
 const work=Promise.withResolvers(), f=fixture([2],{load:()=>work.promise});
 let draws=0;
 f.manager.set(()=>({width:768,height:1024,portraitSize:768,
  draw(frame){draws++;assert.equal(frame.frontHair,undefined);},dispose(){}}));
 f.manager.render();
 assert.equal(draws,0);
 work.resolve(undefined);
 await work.promise;
 assert.equal(draws,1);
 f.manager.render();
 assert.equal(draws,2);
 f.manager.dispose();
});
test('a same-context head replacement retains the body cache and can transfer it back', () => {
 const f=fixture(), next=createPortraitComposition(f.canvas,f.gl,{resize(){},render(){}},()=>{});
 let draws=0,disposals=0;
 const body=markReusableBodyComposition({width:768,height:1024,portraitSize:768,gpuTextureBytes:2048,
  draw(){draws++;},dispose(){disposals++;}});
 f.manager.set(()=>body);
 f.manager.render();
 assert.equal(f.manager.transferTo(fixture().manager),false);
 assert.equal(f.manager.transferTo(next),true);
 assert.equal(disposals,0);
 assert.equal(f.manager.textureBytes,0);
 assert.equal(next.textureBytes,2048);
 next.render();
 assert.equal(draws,2);
 assert.equal(next.transferTo(f.manager),true);
 next.dispose();
 assert.equal(disposals,0);
 f.manager.render();
 assert.equal(draws,3);
 f.manager.dispose();
 assert.equal(disposals,1);
 assert.equal(f.objects.size,0);
});
test('native rendering restores clipping and write masks after detaching a composition', () => {
 const f=fixture(), state={clipped:false,color:[true,true,true,true],depth:true}, frames=[];
 f.gl.enable=key=>{if(key===f.gl.SCISSOR_TEST)state.clipped=true;};
 f.gl.disable=key=>{if(key===f.gl.SCISSOR_TEST)state.clipped=false;};
 f.gl.colorMask=(...channels)=>{state.color=channels;};f.gl.depthMask=value=>{state.depth=value;};
 const render=f.features.render;
 f.features.render=()=>{frames.push(structuredClone(state));render();};
 f.manager.set(()=>({width:800,height:400,portraitSize:512,draw(){
  f.gl.enable(f.gl.SCISSOR_TEST);f.gl.colorMask(false,true,false,false);f.gl.depthMask(false);
 },dispose(){ /* Only the manager owns resources in this fixture. */ }}));
 f.manager.render();f.manager.set(undefined);f.manager.render();
 assert.deepEqual(frames,[{clipped:false,color:[true,true,true,true],depth:true},{clipped:false,color:[true,true,true,true],depth:true}]);
 f.manager.dispose();assert.equal(f.objects.size,0);
});
test('bounded same-context composition reuses targets and releases replaced sizes and factories', () => {
 const f=fixture(); let disposed=0,frame,draws=0;
 const composition={width:900,height:470,portraitSize:512,draw(value){frame=value;draws++;},dispose(){disposed++;}};
 f.manager.set(gl=>{assert.equal(gl,f.gl);return composition;});f.manager.render();
 const texture=frame.texture, resources=f.objects.size;
 f.manager.render();assert.equal(frame.texture,texture);assert.equal(f.objects.size,resources);assert.equal(draws,2);
 assert.equal(f.calls.filter(([name])=>name==='blitFramebuffer').length,2);
 assert.deepEqual([f.canvas.width,f.canvas.height],[900,470]);
 composition.portraitSize=640;f.manager.render();assert.notEqual(frame.texture,texture);assert.equal(f.objects.has(texture),false);assert.equal(f.objects.size,resources);
 f.manager.resize(301,509);assert.deepEqual([f.canvas.width,f.canvas.height],[900,470]);
 f.manager.set(undefined);assert.equal(disposed,1);assert.equal(f.objects.size,0);assert.deepEqual([f.canvas.width,f.canvas.height],[301,509]);
 f.manager.dispose();assert.equal(disposed,1);
});
test('unsupported MSAA falls back to a resolved texture without copies', () => {
 const f=fixture([4]);const target=createPortraitTarget(f.gl,64,64);assert.equal(target.samples,1);
 target.bindDraw();target.read();assert.equal(f.calls.some(([name])=>name==='blitFramebuffer'),false);
 target.dispose();assert.equal(f.objects.size,0);
});
test('the feature pass borrows a resolved multisample texture and owns one scratch texture on single-sample targets', () => {
 for(const [samples,multisample] of [[[2],true],[[4],false]]){
  const f=fixture(samples),target=createPortraitTarget(f.gl,64,64);
  const originalBytes=target.textureBytes;
  const snapshot=target.snapshotForFeatures();
  assert.equal(snapshot===target.texture,multisample);
  assert.equal(target.snapshotForFeatures(),snapshot);
  assert.equal(target.textureBytes,originalBytes*(multisample?1:2));
  assert.equal(f.calls.filter(([name])=>name==='copyTexSubImage2D').length,multisample?0:2);
  assert.equal(f.calls.filter(([name])=>name==='blitFramebuffer').length,multisample?2:0);
  target.dispose();
  assert.equal(f.objects.size,0);
 }
});
test('invalid factories, dimensions and incomplete targets fail without leaking owned GPU resources', () => {
 const f=fixture();let disposed=0;
 assert.throws(()=>f.manager.set(()=>({dispose(){disposed++;}})),/Invalid portrait composition/);assert.equal(disposed,1);
 f.manager.set(()=>({width:4096,height:4096,portraitSize:512,draw(){ /* Invalid dimensions prevent drawing. */ },dispose(){disposed++;}}));
 assert.throws(()=>f.manager.render(),/Invalid composition dimensions/);assert.equal(f.objects.size,0);f.manager.dispose();assert.equal(disposed,2);
 f.gl.checkFramebufferStatus=()=>-1;
 assert.throws(()=>createPortraitTarget(f.gl,512,512),/Incomplete portrait target/);assert.equal(f.objects.size,0);
 assert.throws(()=>createPortraitTarget(f.gl,4096,512),/Invalid portrait target size/);
});
test('target cleanup still happens if the view destructor throws', () => {
 const f=fixture();f.manager.set(()=>({width:800,height:400,portraitSize:512,draw(){ /* Lifetime test only. */ },dispose(){throw Error('view destructor');}}));f.manager.render();
 assert.ok(f.objects.size>0);assert.throws(()=>f.manager.dispose(),/view destructor/);assert.equal(f.objects.size,0);f.manager.dispose();
});
test('texture accounting includes live composition textures once and releases replaced owners', () => {
 const f=fixture(),bodyBytes=11_010_052;let live=bodyBytes,disposed=0;
 const body={width:768,height:1024,portraitSize:768,get gpuTextureBytes(){return live;},draw(){},dispose(){disposed++;live=0;}};
 f.manager.set(()=>body);assert.equal(f.manager.textureBytes,bodyBytes);assert.equal(f.manager.bytes,bodyBytes);
 f.manager.render();assert.equal(f.manager.textureBytes,bodyBytes+768*768*4);assert.equal(f.manager.bytes,bodyBytes+768*768*20);
 live+=4096;assert.equal(f.manager.textureBytes,bodyBytes+4096+768*768*4);
 f.manager.set(()=>({width:768,height:1024,portraitSize:768,gpuTextureBytes:512,draw(){},dispose(){}}));
 assert.equal(disposed,1);assert.equal(live,0);assert.equal(f.manager.textureBytes,512);f.manager.render();assert.equal(f.manager.textureBytes,512+768*768*4);
 f.manager.set(undefined);assert.equal(f.manager.textureBytes,0);assert.equal(f.manager.bytes,0);assert.equal(f.objects.size,0);
});
test('invalid composition texture accounting is rejected with owner cleanup', () => {
 for(const gpuTextureBytes of[-1,NaN,Infinity,.5]){const f=fixture();let disposed=false;
  assert.throws(()=>f.manager.set(()=>({width:768,height:1024,portraitSize:768,gpuTextureBytes,draw(){},dispose(){disposed=true;}})),/texture accounting/);
  assert.equal(disposed,true);assert.equal(f.manager.textureBytes,0);assert.equal(f.objects.size,0);
 }
});
