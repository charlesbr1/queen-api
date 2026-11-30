import test from 'node:test';
import assert from 'node:assert/strict';
import {createRearSnapshot} from '../../../packages/queen-client/src/head/stable-appearance/rear-snapshot.mjs';

function fakeGl() {
  const gl = Object.fromEntries(['TEXTURE3','ACTIVE_TEXTURE','TEXTURE_BINDING_2D','TEXTURE_2D','RGBA8','RGBA','UNSIGNED_BYTE','TEXTURE_MIN_FILTER','TEXTURE_MAG_FILTER','NEAREST','TEXTURE_WRAP_S','TEXTURE_WRAP_T','CLAMP_TO_EDGE','READ_FRAMEBUFFER_BINDING','READ_FRAMEBUFFER','READ_BUFFER','BACK'].map(k => [k, k]));
  const initialTexture = {name:'external texture'}, initialFramebuffer = {name:'external read framebuffer'};
  const state = {active:'external unit', bindings:new Map([['TEXTURE3', initialTexture]]), read:initialFramebuffer, readBuffers:new Map([[null,'NONE'],[initialFramebuffer,'COLOR_ATTACHMENT2']]), allocations:[], copies:[], deleted:[], fail:null};
  gl.createTexture=()=>({name:'snapshot'});
  gl.activeTexture=x=>{state.active=x;};
  gl.bindTexture=(target,texture)=>{assert.equal(target,gl.TEXTURE_2D);state.bindings.set(state.active,texture);};
  gl.getParameter=p=>({ACTIVE_TEXTURE:state.active,TEXTURE_BINDING_2D:state.bindings.get(state.active)??null,READ_FRAMEBUFFER_BINDING:state.read,READ_BUFFER:state.readBuffers.get(state.read)})[p];
  gl.texParameteri=()=>{};
  gl.texImage2D=(...a)=>{if(state.fail==='allocate')throw Error('allocation fixture');state.allocations.push(a.slice(3,5));};
  gl.bindFramebuffer=(target,value)=>{assert.equal(target,gl.READ_FRAMEBUFFER);state.read=value;};
  gl.readBuffer=value=>state.readBuffers.set(state.read,value);
  gl.copyTexSubImage2D=(...args)=>{assert.equal(state.read,null);assert.equal(state.readBuffers.get(null),gl.BACK);if(state.fail==='copy')throw Error('copy fixture');state.copies.push(args.slice(-2));};
  gl.deleteTexture=t=>state.deleted.push(t);
  const restored=()=>{assert.equal(state.active,'external unit');assert.equal(state.bindings.get('TEXTURE3'),initialTexture);assert.equal(state.read,initialFramebuffer);assert.equal(state.readBuffers.get(null),'NONE');assert.equal(state.readBuffers.get(initialFramebuffer),'COLOR_ATTACHMENT2');};
  return {gl,state,restored};
}

test('snapshot restores independent bindings; sizes allocate once and are accounted',()=>{
  const {gl,state,restored}=fakeGl(),counts=[];
  const s=createRearSnapshot(gl,(_,bytes)=>counts.push(bytes));restored();
  assert.equal(s.bytes,4);
  s.capture(768,768);restored();s.capture(768,768);restored();
  s.capture(1024,512);restored();
  assert.deepEqual(state.allocations,[[1,1],[768,768],[1024,512]]);
  assert.deepEqual(state.copies,[[768,768],[768,768],[1024,512]]);
  assert.deepEqual(counts,[4,768*768*4,1024*512*4]);
  s.dispose();s.dispose();assert.equal(state.deleted.length,1);assert.equal(s.bytes,0);restored();
  assert.throws(()=>s.capture(1,1),/disposed/);
});

test('copy and drawing failures restore texture and framebuffer state',()=>{
  const {gl,state,restored}=fakeGl(),s=createRearSnapshot(gl);
  state.fail='copy';assert.throws(()=>s.capture(768,768),/copy fixture/);restored();
  state.fail=null;s.capture(768,768);restored();
  assert.throws(()=>s.withBound(()=>{gl.activeTexture('another unit');throw Error('draw fixture');}),/draw fixture/);restored();
  s.dispose();
});

test('invalid sizes do not copy; allocation failures restore bindings and clean init',()=>{
  const a=fakeGl(),s=createRearSnapshot(a.gl);
  for(const [w,h]of[[0,768],[1,0],[2049,1],[1.5,2],[NaN,1]])assert.throws(()=>s.capture(w,h),/Invalid/);
  assert.equal(a.state.copies.length,0);a.restored();
  a.state.fail='allocate';assert.throws(()=>s.capture(768,768),/allocation fixture/);a.restored();s.dispose();
  const b=fakeGl();b.state.fail='allocate';assert.throws(()=>createRearSnapshot(b.gl),/allocation fixture/);b.restored();assert.equal(b.state.deleted.length,1);
});
