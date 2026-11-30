import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePhotographicOralScene,photographicOralSceneFrame,photographicOralSceneForMouthBank,photographicOralSceneSamples,oralSceneSupportSourcePoint,compositeOralSceneSupport} from '../src/head/stable-appearance/photographic-oral-scene.mjs';
import {PhotographicOralSceneMaterial,photographicOralSceneDiagnostics} from '../src/head/stable-appearance/PhotographicOralSceneMaterial.mjs';
const hash='a'.repeat(64),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9);
function scene(){
 const common=(id,i)=>({id,sourceRgbSha256:hash,generationSha256:hash,evidenceSha256:hash,texture:{imageRef:i,width:8,height:8,bounds:[-.5,-.2,.5,.6],coordinateConvention:'outer-texel-edges',premultiplied:true}});
 const observations=[0,1].map(i=>({...common('photo-'+i,i),role:'articulated',registration:{upper:[0,.05],lower:[0,.3]},upperEdgePoints:[-.2,-.1,0,.1,.2].map(x=>[x,.05]),partition:{upper:[[-.5,.06],[0,.06],[.5,.06]],lower:[[-.5,.2],[0,.2],[.5,.2]],evidenceSha256:hash}}));
 observations.push({...common('observed-support',2),role:'support',plate:'lower',viewPose:[0,0],registration:[.02,.32],admissibleRegionEvidenceSha256:hash});
 return{kind:'photographic-oral-scene-v2',baseRgbSha256:hash,coordinateFrame:{kind:'canthi-registered-mouth-chart-v1',evidenceSha256:hash},observations,views:[{pose:[0,0],canonicalObservation:'photo-0',upperAttachment:[0,.05],lowerAttachmentSamples:[{opening:.5,point:[0,.2],evidenceSha256:hash},{opening:1,point:[0,.35],evidenceSha256:hash}],tissueTrack:{control:'tongueTip',samples:[{command:0,observation:'photo-0'},{command:.65,observation:'photo-1'}]},support:{upper:null,lower:'observed-support'}}]};
}
const frame=s=>photographicOralSceneFrame(s,0,[{opening:1,weight:1}],.3);
test('support is a separate measured role without invented curves or crown partitions',()=>{
 const s=scene();assert.equal(validatePhotographicOralScene(s),s);assert.equal(s.observations[2].partition,undefined);
 for(const change of[s=>s.observations[2].upperEdgePoints=[[0,0]],s=>s.observations[2].registration={lower:[0,.3]},s=>s.observations[2].registration[0]=Infinity,s=>s.observations[2].viewPose=[-1,0],s=>s.observations[2].plate='upper',s=>s.observations[2].admissibleRegionEvidenceSha256='bad',s=>s.observations[2].texture.imageRef=3,s=>s.views[0].support.lower=null,s=>s.views[0].support.upper='photo-0',s=>s.views[0].canonicalObservation='observed-support',s=>s.views[0].tissueTrack.samples[1].observation='observed-support',s=>delete s.observations[0].role,s=>delete s.views[0].support]){const bad=scene();change(bad);assert.throws(()=>validatePhotographicOralScene(bad),RangeError);}
});
test('support is rigid, bounded, and does not alter canonical or tissue sampling',()=>{
 const s=scene(),f=frame(s),without=structuredClone(s);without.views[0].support.lower=null;without.observations.pop();const g=frame(without);
 assert.deepEqual(f.canonical,g.canonical);assert.deepEqual(f.tissues,g.tissues);assert.deepEqual(photographicOralSceneSamples([0,.4],f),photographicOralSceneSamples([0,.4],g));
 const p=[0,.4],q=oralSceneSupportSourcePoint(p,f.support.lower),eps=1e-6;near(q[0],.02);near(q[1],.37);
 for(let axis=0;axis<2;axis++){const x=p.slice();x[axis]+=eps;const y=oralSceneSupportSourcePoint(x,f.support.lower);for(let i=0;i<2;i++)near((y[i]-q[i])/eps,axis===i?1:0);}
 assert.equal(oralSceneSupportSourcePoint([1,.4],f.support.lower),null);assert.equal(oralSceneSupportSourcePoint(p,null),null);
});
test('support follows the shared interpolated attachment but never borrows another view',()=>{
 const s=scene(),v=structuredClone(s.views[0]);v.pose=[-1,0];v.upperAttachment=[.1,.08];v.lowerAttachmentSamples[1].point=[.2,.4];v.support.lower=null;s.views.push(v);
 const bank={anchors:Array.from({length:5},(_,index)=>({index,nodes:Array.from({length:9},(_,i)=>({opening:[0,.5,1][i%3]}))}))};
 for(const w of[0,.499999,.5,.500001,1]){const f=photographicOralSceneForMouthBank(s,bank,[{layer:5,weight:1-w},{layer:14,weight:w}],0);for(const c of f.contributions){const p=c.frame.support.lower;if(c.frame.viewIndex===1)assert.equal(p,null);else{near(p.observation.registration[0]+p.shift[0],f.lowerAttachment[0]);near(p.observation.registration[1]+p.shift[1],f.lowerAttachment[1]);}}}
 s.views[1].support.lower='observed-support';assert.throws(()=>validatePhotographicOralScene(s),/acquired view/);
});
test('support composition preserves opaque canonical samples and never fabricates missing pixels',()=>{
 for(const c of[[.1,.2,.3,1],[0,0,0,1],[1,1,1,1]])for(const s of[[0,0,0,0],[.3,.2,.1,.5],[1,1,1,1]])assert.deepEqual(compositeOralSceneSupport(c,s),c);
 assert.deepEqual(compositeOralSceneSupport([0,0,0,0],[.1,.2,.3,.5]),[.1,.2,.3,.5]);
 assert.deepEqual(compositeOralSceneSupport([.1,.2,.3,.5],[0,0,0,0]),[.1,.2,.3,.5]);
 assert.deepEqual(compositeOralSceneSupport([.1,.2,.3,.5],[.2,.1,.1,.5]),[.2,.25,.35,.75]);
 assert.throws(()=>compositeOralSceneSupport([.5,0,0,.1],[0,0,0,0]),/premultiplied/);
});
test('a canonical partition domain cannot suppress an independently acquired plate',()=>{
 const s=scene();for(const o of s.observations.slice(0,2))for(const curve of Object.values(o.partition).filter(Array.isArray)){curve[0][0]=-.3;curve[2][0]=.3;}
 const f=frame(s),point=[.4,.4],sample=photographicOralSceneSamples(point,f);
 assert.equal(sample.outsidePartitionDomain,true);assert.equal(sample.upperWeight,0);assert.equal(sample.lowerWeight,0);assert.deepEqual(sample.tissues,[]);
 assert.deepEqual(sample.independentSupports,[{plate:'lower',observation:'observed-support',point:oralSceneSupportSourcePoint(point,f.support.lower)}]);
 assert.deepEqual(photographicOralSceneSamples([.8,.4],f).independentSupports,[]);
 const absent={...f,support:{upper:null,lower:null}};assert.deepEqual(photographicOralSceneSamples(point,absent).independentSupports,[]);
 // No domain extrapolation, guessed partition, extra attachment or alpha floor.
 assert.deepEqual(photographicOralSceneSamples([0,.4],f),photographicOralSceneSamples([0,.4],absent));
 assert.deepEqual(f.support.lower.shift,[-.02,.35-.32]);
});
test('GPU support rows need no partition or additional sampler and leave first-rest disabled',()=>{
 const s=scene(),calls=new Map(),uploads=[],gl={MAX_TEXTURE_IMAGE_UNITS:1,MAX_TEXTURE_SIZE:2,TEXTURE10:10,NO_ERROR:0,getParameter:k=>k===2?4096:16,createTexture:()=>({}),getError:()=>0,texSubImage2D:(...v)=>uploads.push(v),deleteTexture(){}};
 for(const key of['activeTexture','bindTexture','texParameteri','texStorage2D'])gl[key]=()=>{};
 for(const key of['uniform1i','uniform1iv','uniform2f','uniform2fv','uniform3fv','uniform4fv'])gl[key]=(name,...v)=>calls.set(name,v.map(x=>Array.isArray(x)||ArrayBuffer.isView(x)?Array.from(x):x));
 const pixels=s.observations.map(()=>new Uint8Array(8*8*4)),m=new PhotographicOralSceneMaterial(gl,s,pixels),uniforms=new Proxy({},{get:(_,key)=>key});m.apply(uniforms,null);assert.deepEqual(calls.get('oralSceneEnabled'),[0]);m.apply(uniforms,frame(s));assert.equal(uploads.length,2);assert.deepEqual(calls.get('oralSceneSupports[0]'),[[0,1,0,0,0,0]]);assert.equal(calls.get('oralSceneCurveRows[0]')[0].length,18);assert.deepEqual(calls.get('oralSceneCurveRows[0]')[0].slice(5),Array(13).fill(0));assert.equal(calls.get('oralSceneCurveRows[0]')[0][4],2);assert.deepEqual(calls.get('oralSceneDomains[0]')[0].slice(12,15),[0,0,0]);assert.deepEqual(calls.get('oralSceneAtlas'),[10]);assert.deepEqual(calls.get('oralSceneCurves'),[11]);assert.equal(photographicOralSceneDiagnostics(frame(s)).support.lower.observation,'observed-support');m.dispose();
});
