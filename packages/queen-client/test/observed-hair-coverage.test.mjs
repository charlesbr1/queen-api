import test from 'node:test';
import assert from 'node:assert/strict';
import {compileObservedHairCoverage,compileObservedHairCoveragePartition,activeObservedHairCoverage} from '../src/head/stable-appearance/observed-hair-coverage.mjs';
import {createObservedHairCoverageRenderer} from '../src/head/stable-appearance/ObservedHairCoverageRenderer.mjs';
const hash='a'.repeat(64),options={sourceSha256:hash,chartSize:[8,8]};
function fixture(){const pixels=new Uint8Array(64),confidence=new Uint8Array(16);pixels.set([40,20,10,255],20);confidence[5]=200;confidence[6]=255;return{kind:'native-observed-hair-coverage-v1',sourceSha256:hash,matteSha256:'b'.repeat(64),reviewSha256:'c'.repeat(64),crop:[1,1,4,4],pixels,confidence};}
test('coverage keeps measured background confidence independent of zero output alpha and detaches buffers',()=>{const source=fixture(),c=compileObservedHairCoverage(source,options);assert.equal(c.pixels[27],0);assert.equal(c.confidence[6],255);source.confidence[6]=0;assert.equal(c.confidence[6],255);});
test('coverage refuses foreign source, non-premultiplied pixels, edge confidence and missing observed exterior',()=>{for(const mutate of[v=>v.sourceSha256='d'.repeat(64),v=>v.pixels[24]=1,v=>v.confidence[0]=1,v=>v.confidence[6]=0]){const v=fixture();mutate(v);assert.throws(()=>compileObservedHairCoverage(v,options));}});
test('legacy absent contract allocates nothing, and opposite zero weights skip coverage',()=>{const gl=new Proxy({},{get(){assert.fail('Legacy route accessed GPU');}});assert.equal(createObservedHairCoverageRenderer(gl,{patches:[{}]},new Uint32Array()),null);assert.equal(activeObservedHairCoverage([{nativeHairCoverage:fixture()}],Float32Array.of(0)),false);assert.equal(activeObservedHairCoverage([{nativeHairCoverage:fixture()}],Float32Array.of(.1)),true);});
test('active coverage copies once entirely on GPU; zero weights perform no GL calls',()=>{
  const calls=[],constants=new Map();let next=100;
  const gl=new Proxy({}, {get(_target,key){
    if(/^[A-Z_0-9]+$/.test(key)){if(!constants.has(key))constants.set(key,next++);return constants.get(key);}
    return (...args)=>{calls.push([key,...args]);
      if(key==='getParameter'){if(args[0]===gl.MAX_TEXTURE_SIZE)return 8192;if(args[0]===gl.ACTIVE_TEXTURE)return gl.TEXTURE0;if(args[0]===gl.UNPACK_ALIGNMENT)return 4;return null;}
      if(key==='getProgramParameter')return true;
      if(key.startsWith('create')||key==='getUniformLocation')return{};
      if(key==='readPixels')assert.fail('CPU readback is forbidden in render');
    };
  }});
  const photographs={patches:[{nativeHairCoverage:fixture()}],chartSize:[8,8],weights:Float32Array.of(0)};
  const renderer=createObservedHairCoverageRenderer(gl,photographs,Uint32Array.of(0,1,2));calls.length=0;
  const state={width:8,height:8,target:null,referenceTexture:{},targetTexture:{}};
  renderer.render(state);assert.deepEqual(calls,[]);
  photographs.weights[0]=1;renderer.render(state);
  assert.equal(calls.filter(c=>c[0]==='copyTexSubImage2D').length,1);
  assert.equal(calls.filter(c=>c[0]==='drawElements').length,1);
  renderer.dispose();
});

function partitionFixture(){
 const supports=[{kind:'quadrant-c1-saturated-product-v1',yawSign:1,pitchSign:1,yawFull:.97,pitchFull:.6},{kind:'quadrant-c1-saturated-product-v1',yawSign:1,pitchSign:-1,yawFull:.65,pitchFull:.7},{kind:'yaw-axis-c1-bridge-v1',yawSign:1,yawFull:1,pitchNegativeFull:.7,pitchPositiveFull:.6}];
 const site={...supports[2],kind:'yaw-residual-c1-site-v1',pitchCenter:-.25};
 const patches=supports.map((s,nodeIndex)=>({nodeIndex,...(nodeIndex===2?{support:site}:{}),nativeHairCoverage:{...fixture(),kind:'native-observed-hair-coverage-partition-v2',support:nodeIndex===2?{...site,kind:'yaw-bridge-c1-site-v1'}:{...s}}}));
 return {supports,patches};
}
test('measured coverage partition removes the old silhouette at full yaw without normalizing near neutral',()=>{
 const {supports,patches}=partitionFixture(),p=compileObservedHairCoveragePartition(patches,supports);
 for(let y=-100;y<=100;y++)for(let t=-100;t<=100;t++){
  const w=[...p.evaluate(y/100,t/100)],sum=w.reduce((a,b)=>a+b,0);
  assert.ok(w.every(v=>v>=0&&v<=1)&&sum<=1+1e-14);
  if(y<=0)assert.deepEqual(w,[0,0,0]);
  if(y===100)assert.ok(Math.abs(sum-1)<1e-14);
 }
 assert.deepEqual([...p.evaluate(.97,.6)],[1,0,0]);
 assert.deepEqual([...p.evaluate(.65,-.7)],[0,1,0]);
 assert.deepEqual([...p.evaluate(1,-.25)],[0,0,1]);
 const atZero=[...p.evaluate(1,0)];assert.ok(atZero[0]>0&&atZero[2]>0);assert.equal(atZero.reduce((a,b)=>a+b,0),1);
 const tiny=[...p.evaluate(1e-7,0)].reduce((a,b)=>a+b,0);assert.ok(tiny<1e-12);
});
test('coverage partition keeps C1 site joins and refuses unacquired or incomplete sites',()=>{
 const {supports,patches}=partitionFixture(),p=compileObservedHairCoveragePartition(patches,supports),h=1e-6;
 for(const t of[-.7,-.25,.6]){const a=[...p.evaluate(1,t-h)],b=[...p.evaluate(1,t+h)];for(let i=0;i<a.length;i++)assert.ok(Math.abs((b[i]-a[i])/(2*h))<1e-5);}
 const wrong=structuredClone(patches);wrong[2].nativeHairCoverage.support.pitchCenter=-.1;assert.throws(()=>compileObservedHairCoveragePartition(wrong,supports),/differs/);
 assert.throws(()=>compileObservedHairCoveragePartition(patches.slice(0,2),supports),/Incomplete/);
 const mixed=structuredClone(patches);mixed[0].nativeHairCoverage=fixture();assert.throws(()=>compileObservedHairCoveragePartition(mixed,supports),/Mixed/);
});

test('partition metadata rejects accessors before invoking them',()=>{
 const c={...fixture(),kind:'native-observed-hair-coverage-partition-v2',support:{get kind(){assert.fail('Support getter executed');}}};assert.throws(()=>compileObservedHairCoverage(c,options),/Non-data/);
 const v=fixture();Object.defineProperty(v,'kind',{get(){assert.fail('Kind getter executed');}});assert.throws(()=>compileObservedHairCoverage(v,options));
});
