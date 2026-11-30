import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import {build} from 'esbuild';
const workspace=path.resolve(import.meta.dirname,'../../..');
const bundled=await build({entryPoints:[path.join(workspace,'packages/queen-client/src/head/stable-appearance/speech-controls.ts')],bundle:true,write:false,format:'esm',platform:'node',alias:{'@cercle/queen-commons/internal':path.join(workspace,'packages/queen-commons/src')}});
const {composeStablePortraitControls:compose}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
const pose={rest:false,source:'timeline',opening:.5,width:.2,closure:0,cornerY:0,stretchY:0};
test('The speech adapter preserves physical angles with independent yaw and pitch limits',()=>{
 const h=new Float32Array(19);h[3]=8;h[4]=4.5;const c=compose(h,pose,{yaw:16,pitch:9});assert.equal(c.yaw,-.5);assert.equal(c.pitch,.5);assert.equal(c.speechOpening,.5);assert.equal(c.speechWidth,.4);
 h[3]=32;h[4]=18;const bounded=compose(h,pose,{yaw:16,pitch:9});assert.equal(bounded.yaw,-.5);assert.equal(bounded.pitch,.5);
 h[3]=16;h[4]=0;assert.equal(compose(h,pose,{yaw:16,pitch:9}).yaw,-1);
});
test('Legacy callers retain the same nine-degree controls and invalid amplitudes fail early',()=>{
 const h=new Float32Array(19);for(const yaw of [-16,-9,0,4.5,16])for(const pitch of[-9,0,9]){h[3]=yaw;h[4]=pitch;assert.deepEqual(compose(h,pose),compose(h,pose,{yaw:9,pitch:9}));}
 for(const limits of [{yaw:0,pitch:9},{yaw:16,pitch:NaN},{yaw:Infinity,pitch:9}])assert.throws(()=>compose(h,pose,limits),/angular limits/);
});
