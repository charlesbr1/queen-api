import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createQueenHeadServer,loadCore,readTokenFile} from '../index.mjs';
import {parseArgs} from '../cli.mjs';
import {encodeQueenNodal2D} from '../../nodal2d/encoder.mjs';
import {proceduralQ14} from '../../nodal2d/schema.mjs';
import {sha} from '../lib/files.mjs';
import {png} from '../../photo-pipeline/test/fixture-stage.mjs';
const token='test-private-bearer-'.repeat(3), origin='http://localhost:3000';
const fixture=JSON.parse(await fs.readFile(new URL('../../../tests/fixtures/expression-v3-manifest.json',import.meta.url),'utf8')).head;
const fields=new Float32Array(fixture.nodes.length*80*80*2),neutral=proceduralQ14(fixture.grid);
for(let n=0;n<fixture.nodes.length;n++)for(let i=0;i<neutral.length;i++)fields[n*neutral.length+i]=neutral[i]/16384;
// Tiny deterministic interior displacements keep the fixture realistic enough
// to exercise the container's decompression-ratio guard (all-zero deltas don't).
let seed=86;
for(let n=1;n<fixture.nodes.length;n++)for(let y=1;y<79;y++)for(let x=1;x<79;x++)for(let axis=0;axis<2;axis++){
 seed=(Math.imul(seed,1664525)+1013904223)>>>0;
 const i=(y*80+x)*2+axis;fields[n*neutral.length+i]=(neutral[i]+(seed%7)-3)/16384;
}
const image=new Uint8Array(await fs.readFile(new URL('./fixture-rgba768.webp',import.meta.url)));
const manifest=structuredClone(fixture);
const validArchive=encodeQueenNodal2D({manifest,nodeFields:fields,media:fixture.nodes.map((_,textureId)=>({textureId,image}))}).bytes;
const common={schema:'queen.head.result.v1',diagnostic:true,headOnly:true,productionAccepted:false,visualAccepted:false,fullExpressionsValidated:false,publicIntegration:false};
const staged=()=>({...common,status:'staged',nextStage:'neutralPose',output:null,outputSha256:null});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function compile(options,bytes=validArchive){
 const dir=path.join(options.outputDir,'compile');await fs.mkdir(dir,{recursive:true,mode:0o700});
 const output=path.join(dir,'head.queen');await fs.writeFile(output,bytes);
 const outputSha256=sha(bytes);await fs.writeFile(output+'.receipt.json',JSON.stringify({...common,output:{file:output,sha256:outputSha256,bytes:bytes.length}}));
 return {...common,status:'diagnostic',completedStages:['compile'],nextStage:null,output,outputSha256};
}
async function setup(t,generate=async()=>staged(),extra={}){
 const folder=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-http-test-')));
 const {runtimeRecipe,...serverExtra}=extra;
 const api=await createQueenHeadServer({runtime:{writeRoot:folder,...(runtimeRecipe?{recipe:runtimeRecipe}:{})},template:{},token,generate,...serverExtra});
 t.after(async()=>{await api.stop();await fs.rm(folder,{recursive:true,force:true});});
 const {port}=await api.listen(0);
 const request=async(route,{method='GET',body,headers={}}={})=>{
  if(Object.hasOwn(headers,'host'))return new Promise((resolve,reject)=>{
   const req=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{authorization:'Bearer '+token,...headers}},res=>{
    const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:new Headers(res.headers),bytes:new Uint8Array(Buffer.concat(chunks))}));
   });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('Request timeout')));req.end();
  });
  const response=await fetch(`http://127.0.0.1:${port}${route}`,{method,headers:{authorization:'Bearer '+token,...(body!==undefined?{'content-type':'application/json'}:{}),...headers},...(body!==undefined?{body:typeof body==='string'?body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(5000)});
  return {status:response.status,headers:response.headers,bytes:new Uint8Array(await response.arrayBuffer())};
 };
 const json=async(route,opts)=>{const r=await request(route,opts);return {...r,value:JSON.parse(new TextDecoder().decode(r.bytes))};};
 const submit=()=>json('/jobs',{method:'POST',body:{photo:path.join(folder,'source.png')}});
 const wait=async(id,status,{finished=false}={})=>{for(let i=0;i<200;i++){const r=await json('/jobs/'+id);if(r.value.status===status&&(!finished||r.value.finishedAt))return r.value;await sleep(10);}throw Error('Timed out waiting for '+status);};
 return {folder,api,request,json,submit,wait};
}
test('imports the live core without native inference and validates launcher/token file',async t=>{
 const core=await loadCore();assert.equal(typeof core.generateQueenHead,'function');assert.equal(core.STAGES.length,15);
 for(const args of [[],['--manifest'],['--manifest','a','--token-file','b','--port','65536'],['--help','--help']])assert.throws(()=>parseArgs(args));
 const f=await setup(t),file=path.join(f.folder,'token');await fs.writeFile(file,token,{mode:0o600});assert.equal(await readTokenFile(file),token);
 await fs.chmod(file,0o644);await assert.rejects(readTokenFile(file),e=>e.code==='TOKEN_FILE');
 await fs.chmod(file,0o600);const alias=path.join(f.folder,'alias');await fs.symlink(file,alias);await assert.rejects(readTokenFile(alias),e=>e.code==='SYMLINK');
 assert.throws(()=>f.api.server.listen(0,'0.0.0.0'),e=>e.code==='LOCAL_ONLY');
});
test('Bearer, Host and explicit Origin checks precede job admission',async t=>{
 const f=await setup(t,undefined,{allowedOrigin:origin});
 assert.equal((await f.json('/jobs',{headers:{authorization:''}})).status,401);
 assert.equal((await f.json('/jobs',{headers:{host:'evil.test'}})).status,403);
 assert.equal((await f.json('/jobs',{headers:{origin:'https://evil.test'}})).status,403);
 const ok=await f.json('/jobs',{headers:{origin}});assert.equal(ok.status,200);assert.equal(ok.headers.get('access-control-allow-origin'),origin);
 const pre=await f.request('/jobs',{method:'OPTIONS',headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'authorization,content-type'}});assert.equal(pre.status,204);
 assert.equal((await f.json('/jobs',{method:'OPTIONS',headers:{origin,'access-control-request-method':'PATCH','access-control-request-headers':'authorization'}})).status,403);
 assert.equal((await f.json('/jobs')).value.jobs.length,0);
});
test('raw observations serve only verified job-owned PNGs, with requested poses labelled and bytes rechecked',async t=>{
 let file;
 const bytes=png(768,100);
 const f=await setup(t,async options=>{
  await fs.mkdir(options.outputDir);file=path.join(options.outputDir,'node10.png');await fs.writeFile(file,bytes);
  return {...common,status:'raw',nextStage:null,output:null,outputSha256:null,completedStages:['preparePhoto','rawManifest','fluxRaw','visionRaw'],rawSourceSha256:'a'.repeat(64),rawViews:[{pointId:10,yaw:0,pitch:-20,rgb:file,sha256:sha(bytes)}]};
 });
 const job=(await f.submit()).value,result=await f.wait(job.id,'raw');
 assert.equal(result.rawViews[0].requestedPoseIsMeasured,false);assert.ok(!JSON.stringify(result).includes(f.folder));
 const route=result.rawViews[0].url,download=await f.request(route);assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'image/png');assert.equal(sha(download.bytes),sha(bytes));
 assert.equal((await f.request(route,{headers:{authorization:''}})).status,401);
 assert.equal((await f.request('/jobs/'+job.id+'/views/9')).status,404);assert.equal((await f.request('/jobs/'+job.id+'/queen')).status,409);
 assert.equal((await f.request(route,{headers:{range:'bytes=0-5'}})).status,416);
 await fs.appendFile(file,'mutation');assert.notEqual((await f.request(route)).status,200);
});
test('raw result aliases, external paths and invalid image dimensions cannot enter the API',async t=>{
 for(const kind of ['outside','alias','dimensions']) {
  const f=await setup(t,async options=>{
   await fs.mkdir(options.outputDir);let rgb=path.join(options.outputDir,'raw.png');const bytes=png(kind==='dimensions'?1024:768,100);
   if(kind==='outside')rgb=path.join(path.dirname(options.outputDir),'outside.png');
   if(kind==='alias'){const target=path.join(options.outputDir,'target.png');await fs.writeFile(target,bytes);await fs.symlink(target,rgb);}else await fs.writeFile(rgb,bytes);
   return {...common,status:'raw',nextStage:null,output:null,outputSha256:null,completedStages:['visionRaw'],rawSourceSha256:'a'.repeat(64),rawViews:[{pointId:10,yaw:0,pitch:-20,rgb,sha256:sha(bytes)}]};
  });
  const job=(await f.submit()).value,result=await f.wait(job.id,'failed');assert.equal(result.rawViews,undefined);assert.equal((await f.request('/jobs/'+job.id+'/views/10')).status,409);
 }
});
test('JSON, body bounds, query parameters and input shape are rejected',async t=>{
 const f=await setup(t,undefined,{limits:{maxBodyBytes:256}});
 assert.equal((await f.json('/jobs',{method:'POST',body:'{bad'})).status,400);
 assert.equal((await f.json('/jobs',{method:'POST',body:{photo:'relative.png'}})).status,400);
 assert.equal((await f.json('/jobs',{method:'POST',body:{photo:'/x',template:'/target.p'}})).status,400);
 assert.equal((await f.json('/jobs',{method:'POST',body:' '.repeat(257)})).status,413);
 assert.equal((await f.json('/jobs',{method:'POST',body:{photo:'/x'},headers:{'content-type':'text/plain'}})).status,415);
 assert.equal((await f.json('/jobs?x=1',{method:'POST',body:{photo:'/x'}})).status,400);
 assert.equal((await f.json('/jobs?limit=1&limit=1')).status,400);
});
test('serial queue, queued/running cancellation and shutdown settle without a second generation',async t=>{
 let active=0,maxActive=0,calls=0;
 const f=await setup(t,async({signal})=>{calls++;maxActive=Math.max(maxActive,++active);await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));active--;return staged();});
 const a=(await f.submit()).value,b=(await f.submit()).value;await f.wait(a.id,'running');
 assert.equal((await f.json('/jobs/'+b.id,{method:'DELETE'})).value.status,'cancelled');
 assert.equal((await f.json('/jobs/'+a.id,{method:'DELETE'})).status,202);await f.wait(a.id,'cancelled');
 const c=(await f.submit()).value;await f.wait(c.id,'running');const d=(await f.submit()).value;
 await Promise.all([f.api.stop(),f.api.stop()]);assert.equal(active,0);assert.equal(maxActive,1);assert.equal(calls,2);
 assert.equal((await fs.readdir(path.join(f.folder,'.queen-head-http'))).length,4);assert.ok(d.id);
});
test('real nodal contract archive is verified, downloaded and rechecked for corruption',async t=>{
 let output;
 const f=await setup(t,async options=>{const r=await compile(options);output=r.output;return r;});
 const job=(await f.submit()).value;const ready=await f.wait(job.id,'diagnostic');assert.equal(ready.output.bytes,validArchive.length);
 const download=await f.request('/jobs/'+job.id+'/queen');assert.equal(download.status,200);assert.deepEqual(download.bytes,validArchive);assert.equal(download.headers.get('x-queen-head-only'),'true');
 assert.equal((await f.json('/jobs/'+job.id+'/queen',{headers:{range:'bytes=0-100'}})).status,416);
 const changed=new Uint8Array(validArchive);changed[changed.length-1]^=1;await fs.writeFile(output,changed);
 assert.equal((await f.json('/jobs/'+job.id+'/queen')).status,409);
});
test('a matching hash and receipt cannot bless a structurally corrupt archive',async t=>{
 const f=await setup(t,options=>compile(options,Buffer.from('NOT A QUEEN ARCHIVE')));
 const job=(await f.submit()).value,failed=await f.wait(job.id,'failed');assert.equal(failed.error.code,'RESULT_INVALID');
 assert.equal((await f.json('/jobs/'+job.id+'/queen')).status,409);
});
test('archive aliases and out-of-job paths are rejected',async t=>{
 for(const type of ['symlink','outside']){
  const f=await setup(t,async options=>{
   const r=await compile(options);
   if(type==='symlink'){await fs.rename(r.output,r.output+'.original');await fs.symlink(r.output+'.original',r.output);}
   else r.output=path.join(options.runtime.writeRoot,'outside.queen');
   return r;
  });
  const job=(await f.submit()).value,failed=await f.wait(job.id,'failed');assert.ok(['SYMLINK','OUTPUT_PATH','GENERATION_FAILED'].includes(failed.error.code));
 }
});
test('raw exception text, token, paths and progress extras never enter HTTP responses',async t=>{
 const f=await setup(t,async({onProgress})=>{onProgress({stage:'preparePhoto',status:'running',path:'/private/secret',token});throw Error('private-secret /private/secret '+token);});
 const job=(await f.submit()).value;await f.wait(job.id,'failed');const result=await f.json('/jobs/'+job.id);
 const publicText=new TextDecoder().decode(result.bytes);for(const secret of [token,'private-secret','/private/secret'])assert.ok(!publicText.includes(secret));
 // The public failure status precedes the awaited private journal write.
 // finishedAt is published after that write; do not race it under GPU/IO load.
 await f.wait(job.id,'failed',{finished:true});
 const logs=await fs.readdir(path.join(f.folder,'.queen-head-http'));const log=await fs.readFile(path.join(f.folder,'.queen-head-http',logs[0]),'utf8');assert.ok(log.includes('private-secret'));assert.ok(!log.includes(token));
});
test('queue bounds and history pagination remain consistent',async t=>{
 const f=await setup(t,async({signal})=>{await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));return staged();},{limits:{maxQueued:1,maxList:1}});
 const a=(await f.submit()).value;await f.wait(a.id,'running');const b=(await f.submit()).value;assert.equal((await f.submit()).status,429);
 const page=(await f.json('/jobs')).value;assert.equal(page.jobs.length,1);assert.equal(page.jobs[0].id,b.id);assert.ok(page.next);
 assert.equal((await f.json('/jobs?before='+page.next)).value.jobs[0].id,a.id);
});
test('shutdown drains an admission still writing its log without starting generation',async t=>{
 let calls=0,release,entered;
 const enteredPromise=new Promise(resolve=>entered=resolve),barrier=new Promise(resolve=>release=resolve);
 const f=await setup(t,async()=>{calls++;return staged();}),original=fs.writeFile;
 t.mock.method(fs,'writeFile',async(...args)=>{
  if(String(args[0]).includes(path.sep+'.queen-head-http'+path.sep)){entered();await barrier;}
  return original(...args);
 });
 const submission=f.submit().catch(()=>null);await enteredPromise;
 let stopped=false;const stopping=f.api.stop().then(()=>stopped=true);
 await sleep(10);assert.equal(stopped,false);
 release();await stopping;await submission;assert.equal(calls,0);
});

test('Stable API serves its verified portable contract and refuses an incomplete final stage',async t=>{
 const {encodeQueenExpressionTracks}=await import('../../nodal2d/expression-encoder.mjs'),{encodeStableAppearance}=await import('../../stable-appearance/encoder.mjs');
 const native=JSON.parse(await fs.readFile(new URL('../../../tests/fixtures/expression-v3-manifest.json',import.meta.url),'utf8'));
 const archive=encodeQueenExpressionTracks({manifest:native,nodeFields:fields.slice(0,5*80*80*2),media:Array.from({length:15},(_,textureId)=>({textureId,image})),meshes:[]}).bytes;
 const nodes=[[0,0],[-1,0],[0,-1],[1,0],[0,1]],controlTriangles=[[0,1,2],[0,2,3],[0,3,4],[0,4,1]],reference=new Float32Array([0,0,1,0,1,1,0,1,.5,.5]),source=new Float32Array(50);
 for(let i=0;i<5;i++)source.set(reference,i*10);
 const manifest={schema:'queen.face.stable-appearance',version:1,diagnostic:true,productionAccepted:false,size:[768,768],vertices:5,triangles:4,nodes,controlTriangles,calibration:{requestedDegreesPerUnit:{yaw:9,pitch:9},nativeRelativeYawPitch:nodes.map(p=>p.map(x=>x*12)),controlNodes:nodes,triangles:controlTriangles},nativeIris:Array.from({length:5},()=>[[310,300],[440,300]]),nativeIrisRadii:Array.from({length:5},()=>[9,9]),nativeNose:Array.from({length:5},()=>[[370,350],[350,410],[400,410]]),sources:native.head.observations.map(o=>({kind:'native-photo',rgbSha256:o.sourceSha256,evidenceSha256:'a'.repeat(64)}))};
 const {RENDERING_V4}=await import('../../stable-appearance/schema.mjs');
 for(const version of [1,4]){if(version===4)Object.assign(manifest,{version:4,rendering:RENDERING_V4,nativeMouth:null,motionRig:{kind:'measured-face-motion-v1',imageSha256:manifest.sources[0].rgbSha256,evidenceSha256:'a'.repeat(64),landmarks:Array.from({length:478},()=>[.5,.5,0])}});
 const face=new Uint8Array(await fs.readFile(new URL('./fixture-face768.webp',import.meta.url))),encoded=await encodeStableAppearance({manifest,sourceArchive:archive,geometry:{reference,source,target:source.slice(),indices:new Uint32Array([0,1,4,1,2,4,2,3,4,3,0,4])},masks:new Uint8Array(768*768*6),media:Array.from({length:5},(_,textureId)=>({textureId,image:textureId?face:image}))});
 for(const complete of [true,false]){
  const f=await setup(t,async options=>{
   const r=await compile(options,encoded.bytes);r.headOnly=false;r.completedStages=['compileObserved','compileExpressions',...(complete?['compileStable']:[])];await fs.writeFile(r.output+'.receipt.json',JSON.stringify({...common,headOnly:false,output:{file:r.output,sha256:r.outputSha256,bytes:encoded.bytes.length}}));return r;
  },{runtimeRecipe:{expressionTracks:[],stableAppearance:{}}});
  const job=(await f.submit()).value,state=await f.wait(job.id,complete?'diagnostic':'failed');assert.equal(state.productionAccepted,false);
  const download=await f.request('/jobs/'+job.id+'/queen');assert.equal(download.status,complete?200:409);if(complete)assert.deepEqual(download.bytes,encoded.bytes);
 }
 }
});

test('portrait API reports qualification and bounded quality failure without leaking private evidence',async t=>{
 for(const [stage,code]of [['qualifyOral','OBSERVATION_QUALITY'],['acquireOralMaterials','ORAL_MATERIAL_QUALITY'],['acquireOralMaterials','ORAL_MATERIAL_CACHE_MISS'],['acquireOralMaterials','ORAL_MATERIAL_EXECUTION']]){
 const f=await setup(t,async({onProgress})=>{
  onProgress({stage,status:'running',report:'/private/observation-report.json'});
  throw Object.assign(new Error('/private/observation-report.json'),{code});
 },{portraitMode:true});
 const job=(await f.submit()).value;
 const result=await f.wait(job.id,'failed');
 assert.deepEqual(result.progress,{stage,status:'running'});
 assert.equal(result.error.code,code);
 assert.match(result.error.message,/no portrait was published/);
 assert.equal(result.output,undefined);
 assert.ok(!JSON.stringify(result).includes('/private/'));
 }
});
