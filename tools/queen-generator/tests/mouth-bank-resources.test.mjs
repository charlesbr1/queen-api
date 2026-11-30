import test from 'node:test';
import assert from 'node:assert/strict';
import {MouthBankRenderer} from '../../../packages/queen-client/src/head/stable-appearance/MouthBankRenderer.mjs';

// A deterministic WebGL boundary double: this tests failure ownership, not pixels.
function gpu({fail,compile=true,link=true,uploadError=0}={}){
 const made=[],deleted=[],calls=[],counts=new Map();let error=0;
 const create=kind=>()=>{const n=(counts.get(kind)??0)+1;counts.set(kind,n);if(fail===kind||fail===kind+':'+n)return null;const object={kind,n};made.push(object);return object;};
 const remove=object=>{if(object)deleted.push(object);};
 const gl={BLEND_COLOR:32773,MAX_ARRAY_TEXTURE_LAYERS:1,VERTEX_SHADER:2,FRAGMENT_SHADER:3,COMPILE_STATUS:4,LINK_STATUS:5,NO_ERROR:0,OUT_OF_MEMORY:1285,CONTEXT_LOST_WEBGL:37442,
  getParameter:key=>key===32773?new Float32Array(4):256,createProgram:create('program'),createShader:create('shader'),createVertexArray:create('vao'),createBuffer:create('buffer'),createTexture:create('texture'),
  deleteProgram:remove,deleteShader:remove,deleteVertexArray:remove,deleteBuffer:remove,deleteTexture:remove,
  // A failed shader cannot link; the owner uses the single link-status barrier.
  getShaderParameter:()=>compile,getProgramParameter:()=>link&&compile,getShaderInfoLog:()=> 'injected compile failure',getProgramInfoLog:()=> 'injected link failure',
  getUniformLocation:(_program,key)=>key==='restContour[0]'?null:{key},
  texStorage3D(){error=uploadError;calls.push('storage');},texSubImage3D(){calls.push('upload');},getError(){const result=error;error=0;return result;}};
 for(const key of ['useProgram','uniform1i','uniform1f','uniform3fv','uniform4fv','shaderSource','compileShader','attachShader','linkProgram','bindVertexArray','bindBuffer','bufferData','enableVertexAttribArray','vertexAttribPointer','activeTexture','bindTexture','texParameteri'])gl[key]=()=>{};
 return{gl,made,deleted,calls,assertReleased(){assert.equal(deleted.length,made.length);for(const object of made)assert.equal(deleted.filter(p=>p===object).length,1,object.kind+' released once');}};
}
const bank={kind:'native-mouth-bank-v2',version:2,upperLipLift:{kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:[-1,0,1],valuesIOD:[[0,0,0],[0,0,0],[0,0,0]]},preparedMaterials:{kind:'prepared-oral-material-v1',tongueTone:[120,65,60]},anchors:[{index:0,reference:{outer20:Array.from({length:20},()=>[0,0])},nodes:Array.from({length:9},()=>({}))}]};
const pixels=Array.from({length:9},()=>new Uint8Array(256*256*4));

test('A complete bank owns its resources until disposal, including optimized-out uniforms',()=>{
 const g=gpu(),renderer=new MouthBankRenderer(g.gl,bank,pixels,{});
 assert.equal(g.calls.filter(c=>c==='storage').length,1);assert.equal(g.calls.filter(c=>c==='upload').length,9);
 assert.deepEqual(g.deleted.map(p=>p.kind),['shader','shader']);renderer.dispose();g.assertReleased();
});
test('Each failed object allocation releases all objects created before it',()=>{
 for(const fail of ['program','shader:1','shader:2','vao','buffer','texture']){
  const g=gpu({fail});assert.throws(()=>new MouthBankRenderer(g.gl,bank,pixels,{}),/Mouth bank .* allocation failed/);g.assertReleased();
 }
});
test('Failed shader compilation and program linking release shaders and the program',()=>{
 for(const options of [{compile:false},{link:false}]){const g=gpu(options);assert.throws(()=>new MouthBankRenderer(g.gl,bank,pixels,{}),/injected/);g.assertReleased();}
});
test('Texture storage OOM and context loss fail inside construction and release the complete bank',()=>{
 for(const uploadError of [1285,37442]){const g=gpu({uploadError});assert.throws(()=>new MouthBankRenderer(g.gl,bank,pixels,{}),/Mouth bank WebGL2 allocation error/);g.assertReleased();}
});
test('Invalid pixel coverage and insufficient layers never allocate GPU objects',()=>{
 let g=gpu();assert.throws(()=>new MouthBankRenderer(g.gl,bank,pixels.slice(1),{}),/pixels/);g.assertReleased();
 const invalid=pixels.map(p=>p.slice());invalid[0][0]=1;g=gpu();assert.throws(()=>new MouthBankRenderer(g.gl,bank,invalid,{}),/premultiplied/);g.assertReleased();
 g=gpu();g.gl.getParameter=()=>8;assert.throws(()=>new MouthBankRenderer(g.gl,bank,pixels,{}),/Insufficient/);g.assertReleased();
 const unprepared={...bank};delete unprepared.preparedMaterials;
 g=gpu();assert.throws(()=>new MouthBankRenderer(g.gl,unprepared,pixels,{}),/Compiled oral materials required/);g.assertReleased();
});
