import test from 'node:test';import assert from 'node:assert/strict';
import {drawOralCrossfade} from '../src/head/stable-appearance/oral-crossfade.mjs';
function context(){const gl={CONSTANT_ALPHA:1,ONE_MINUS_CONSTANT_ALPHA:2,ONE:3,ONE_MINUS_SRC_ALPHA:4,color:[.1,.2,.3,.4],factors:[3,4],getParameter(){assert.fail('A speech frame must not read GPU state');},blendColor(...c){this.color=c;},blendFunc(...f){this.factors=f;}};return gl;}
test('closing crossfade preserves constant-alpha source/destination weights and restores owned state',()=>{
 const gl=context(),initial=gl.color.slice();
 for(const gain of [0,.001,.1,.5,.999,1]){const result=drawOralCrossfade(gl,gain,initial,()=>{assert.deepEqual(gl.factors,gain<1?[1,2]:[3,4]);if(gain<1)assert.deepEqual(gl.color,[0,0,0,gain]);return 7;});assert.equal(result,7);assert.deepEqual(gl.color,initial);assert.deepEqual(gl.factors,[3,4]);}
});
test('a failed closing draw restores the same state before propagating the error',()=>{
 const gl=context(),initial=gl.color.slice(),error=Error('draw refused');assert.throws(()=>drawOralCrossfade(gl,.5,initial,()=>{throw error;}),e=>e===error);assert.deepEqual(gl.color,initial);assert.deepEqual(gl.factors,[3,4]);
});
