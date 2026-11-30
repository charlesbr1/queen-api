import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url';import {build} from 'esbuild';
const root=path.resolve(import.meta.dirname,'..'),dir=await mkdtemp(path.join(tmpdir(),'queen-player-tests-'));
await build({stdin:{contents:`export {QueensPortraitPlayer} from './src/portrait-player.ts';export {QueensStablePortrait} from './src/head/queens-stable-portrait.ts';export {DirectSpeechPresentation} from './src/speech/direct-speech-presentation.ts';export {QueensLipPresentation} from './src/buddy/speech/queens-lip-presentation.ts';`,resolveDir:root},outfile:path.join(dir,'tested.mjs'),bundle:true,platform:'node',format:'esm',external:['@cercle/queen-commons','@cercle/queen-commons/*'],logLevel:'silent'});
// Resolve the package's exact shared dependency from an isolated temporary bundle.
const {symlink}=await import('node:fs/promises');let shared=path.dirname(fileURLToPath(import.meta.resolve('@cercle/queen-commons')));while(path.basename(shared)!=='queen-commons')shared=path.dirname(shared);await (await import('node:fs/promises')).mkdir(path.join(dir,'node_modules/@cercle'),{recursive:true});await symlink(shared,path.join(dir,'node_modules/@cercle/queen-commons'),'dir');
const {QueensPortraitPlayer,QueensStablePortrait,DirectSpeechPresentation,QueensLipPresentation}=await import(pathToFileURL(path.join(dir,'tested.mjs')));test.after(()=>rm(dir,{recursive:true,force:true}));
const defer=()=>{let resolve;return{promise:new Promise(r=>resolve=r),resolve:()=>resolve()};};
function setup(){
 const frameCallbacks=new Map(),listeners=new Map(),ended=defer(),head=new Float64Array(19);let id=0,now=performance.timeOrigin+performance.now();
 const stats={rendered:0,visible:false,resizes:[],disposed:0,audioStopped:0,audioDisposed:0,audioClosed:0,started:0,poses:[],audioPans:[],compositions:[]};
 const portrait={setComposition(factory){stats.compositions.push(factory);},setHeadMotionState(v){head.set(v);},projectHeadPoint(p){return[p[0]+head[0],p[1]+head[1]];},setSpeechPose(p){stats.poses.push({...p});},render(){stats.rendered++;stats.visible=true;},resize(w,h){stats.resizes.push([w,h]);stats.visible=false;},dispose(){stats.disposed++;},get diagnostics(){return{state:stats.disposed?'disposed':'ready'};}};
 const pcm=Float32Array.from({length:16000},(_,i)=>i<12000?.2*Math.sin(i*.14):0),audio={length:pcm.length,sampleRate:16000,numberOfChannels:1,duration:1,getChannelData:()=>pcm};
 const environment={requestFrame(cb){frameCallbacks.set(++id,cb);return id;},cancelFrame(n){frameCallbacks.delete(n);},mediaTimeMilliseconds:()=>now,audio:{setAudioPan:pan=>stats.audioPans.push(pan),isAudioBuffer:x=>x===audio,snapshotDecodedAudio:()=>audio,conditionForLipSync:async()=>pcm,close:async()=>{stats.audioClosed++;},armPlayback:async()=>({captureStream:null,ended:ended.promise,currentContextTimeSeconds:()=>0,planStart:()=>({contextTimeSeconds:1,mediaTimeSeconds:now/1000+1}),startAt(){stats.started++;},stop(){stats.audioStopped++;ended.resolve();},dispose(){stats.audioDisposed++;}})}};
 const canvas={width:768,height:768,addEventListener(n,f){listeners.set(n,f);},removeEventListener(n,f){if(listeners.get(n)===f)listeners.delete(n);}};
 const faults=[];const player=new QueensPortraitPlayer(portrait,canvas,{onFault:e=>faults.push(e)},environment);
 player.setRenderingActive(true);
 return{player,canvas,stats,audio,head,faults,frameCallbacks,listeners,ended,tick(ms){now+=ms;const callbacks=[...frameCallbacks.values()];frameCallbacks.clear();for(const cb of callbacks)cb(now);}};
}
test('cadence is owned once, can suspend, and double dispose releases all owners',async()=>{
 const s=setup();assert.equal(s.frameCallbacks.size,1);s.tick(20);s.tick(10);assert.equal(s.stats.rendered,1);s.tick(24);assert.equal(s.stats.rendered,2);
 s.player.setRenderingActive(false);assert.equal(s.frameCallbacks.size,0);s.player.setRenderingActive(true);assert.equal(s.frameCallbacks.size,1);
 const a=s.player.dispose(),b=s.player.dispose();assert.equal(a,b);await a;assert.equal(s.stats.disposed,1);assert.equal(s.stats.audioClosed,1);assert.equal(s.frameCallbacks.size,0);assert.equal(s.listeners.size,0);assert.throws(()=>s.player.resize(768,768),{name:'AbortError'});
});
test('real speech preparation reaches direct presentation, preserves authored head and stops on disposal',async()=>{
 const s=setup(),head=new Float64Array(19);head[6]=.4;head[8]=.2;s.player.setHeadMotionState(head);
 const prepared=await s.player.prepareSpeech(s.audio,{transcript:'Bonjour madame'});const play=await s.player.playSpeech(prepared);assert.equal(s.stats.started,1);
 s.tick(1050);assert.ok(s.stats.poses.some(p=>p.source==='timeline'&&!p.rest));assert.deepEqual(s.head,head);
 await s.player.dispose();await play.finished;assert.equal(s.stats.audioStopped,1);assert.equal(s.stats.audioDisposed,1);assert.equal(s.stats.audioClosed,1);
 await assert.rejects(s.player.prepareSpeech(s.audio,{transcript:'Bonjour'}),{name:'AbortError'});
});
test('resizing restores the current portrait before returning, even with rendering suspended',async()=>{
 const s=setup(),pose=new Float64Array(19);pose[0]=.3;s.player.setHeadMotionState(pose);
 try {
  s.player.resize(256,256);assert.equal(s.stats.visible,true);assert.deepEqual(s.head,pose);
  assert.equal(s.frameCallbacks.size,1,'resize does not create a second rendering loop');
  s.player.setRenderingActive(false);s.player.resize(192,192);
  assert.equal(s.stats.visible,true,'no blank canvas awaits a suspended RAF');
  assert.deepEqual(s.stats.resizes,[[256,256],[192,192]]);assert.equal(s.stats.rendered,2);
  assert.equal(s.frameCallbacks.size,0);assert.equal(s.player.playerState,'suspended');
 } finally {await s.player.dispose();}
});
test('resuming restores a frame immediately, without duplicate draws or animation loops',async()=>{
 const s=setup();
 try{
  s.tick(40);s.player.setRenderingActive(false);
  s.stats.visible=false;const rendered=s.stats.rendered;
  s.player.setRenderingActive(true);
  assert.equal(s.stats.visible,true,'a resumed view has pixels before any RAF is delivered');
  assert.equal(s.stats.rendered,rendered+1);assert.equal(s.frameCallbacks.size,1);
  s.player.setRenderingActive(true);
  assert.equal(s.stats.rendered,rendered+1,'already active views do not force another draw');
  assert.equal(s.frameCallbacks.size,1);assert.equal(s.stats.audioStopped,0);
 }finally{await s.player.dispose();}
});
test('context loss stops scheduled frames and active audio once; a callback does not restart it',async()=>{
 const s=setup();const prepared=await s.player.prepareSpeech(s.audio,{transcript:'Bonjour madame'});const play=await s.player.playSpeech(prepared);
 s.listeners.get('webglcontextlost')();s.listeners.get('webglcontextlost')();assert.equal(s.frameCallbacks.size,0);assert.equal(s.faults.length,1);assert.equal(s.stats.audioStopped,1);assert.throws(()=>s.player.setRenderingActive(true),/context lost/);await play.finished;await s.player.dispose();
});
test('public audio pan forwards output balance without replaying speech or changing presentation',async()=>{
 const s=setup();s.player.setAudioPan(.28);assert.deepEqual(s.stats.audioPans,[.28]);assert.equal(s.stats.started,0);
 const prepared=await s.player.prepareSpeech(s.audio,{transcript:'Bonjour madame'});const play=await s.player.playSpeech(prepared);
 s.tick(1050);const pose={...s.stats.poses.at(-1)};s.player.setAudioPan(-.28);s.player.setAudioPan(0);
 assert.equal(s.stats.started,1);assert.deepEqual(s.stats.poses.at(-1),pose);assert.deepEqual(s.stats.audioPans,[.28,-.28,0]);
 assert.throws(()=>s.player.setAudioPan(NaN),RangeError);await s.player.dispose();await play.finished;
 assert.throws(()=>s.player.setAudioPan(0),{name:'AbortError'});
});
function timeline(){const values=new Float32Array(96*4),activity=new Uint8Array(96);for(let i=0;i<96;i++){values[4*i]=.2;values[4*i+2]=.3;}for(let i=93;i<96;i++){activity[i]=1;values[4*i]=0;values[4*i+2]=Math.fround(-.1);}return{preparationId:'fixture',values,activity,frameCount:96,channelCount:4,firstCenterSample:100,sampleStep:200,sampleRateHz:16000,processingSize:2,sourceSampleCount:17800,paddedSamples:0,zeroWindows:8,endReason:'silence'};}
test('direct handshake rejects stale activation and preserves two-stage queue/cancellation ownership',async()=>{
 const p=new QueensLipPresentation(),bridge=new DirectSpeechPresentation(p,()=>undefined),a=await bridge.stageTimeline(timeline());await bridge.activateTimeline(a,{mediaTimeSeconds:1,startSample:0});const b=await bridge.stageTimeline(timeline());await assert.rejects(bridge.stageTimeline(timeline()),/full or stale/);await bridge.activateTimeline(b,{mediaTimeSeconds:3,startSample:0});
 await bridge.cancelTimeline(a,'completed');assert.equal(p.isActive,true);await bridge.cancelTimeline(b,'stop');assert.equal(p.isActive,false);await assert.rejects(bridge.activateTimeline(a,{mediaTimeSeconds:1,startSample:0}),/absent or stale/);
 const abort=new AbortController();abort.abort();await assert.rejects(bridge.stageTimeline(timeline(),{signal:abort.signal}),{name:'AbortError'});
});

test('manual articulation is copied, yields to audio, and returns after stop', async () => {
  const s = setup();
  const manual = {width:.1,cornerY:0,opening:.55,stretchY:0,rest:false,activity:'idle',source:'static',closure:0};
  s.player.setSpeechPose(manual); manual.opening = 0;
  s.tick(40); assert.equal(s.stats.poses.at(-1).opening, .55);
  const prepared = await s.player.prepareSpeech(s.audio, {transcript:'Bonjour madame'});
  const play = await s.player.playSpeech(prepared); s.tick(1050);
  assert.equal(s.stats.poses.at(-1).source, 'timeline');
  await s.player.stopSpeech(); await play.finished; s.tick(40);
  assert.equal(s.stats.poses.at(-1).source, 'static'); assert.equal(s.stats.poses.at(-1).opening, .55);
  await s.player.dispose();
});

test('immediate and resized frames apply the latest articulation while suspended', async () => {
  const s = setup();
  try {
    s.player.setSpeechPose({width:0,cornerY:0,opening:.55,stretchY:0,rest:false,activity:'idle',source:'static',closure:0});
    s.tick(40); s.player.setRenderingActive(false);
    s.player.setSpeechPose({width:0,cornerY:0,opening:-.1,stretchY:0,rest:true,activity:'idle',source:'static',closure:0});
    s.player.renderNow();
    assert.equal(s.stats.poses.at(-1).opening, -.1, 'closing the mouth cannot wait for a suspended RAF');
    s.player.setSpeechPose({width:0,cornerY:0,opening:.2,stretchY:0,rest:false,activity:'idle',source:'static',closure:0});
    s.player.resize(320,320);
    assert.equal(s.stats.poses.at(-1).opening, .2);
    assert.equal(s.frameCallbacks.size, 0); assert.equal(s.player.playerState, 'suspended');
  } finally { await s.player.dispose(); }
});

test('the first resumed frame samples the running voice instead of its stale hidden pose', async () => {
  const s = setup();
  try {
    s.tick(40); assert.equal(s.stats.poses.at(-1).source, 'static');
    s.player.setRenderingActive(false);
    const prepared = await s.player.prepareSpeech(s.audio, {transcript:'Bonjour madame'});
    const play = await s.player.playSpeech(prepared);
    s.tick(1050);
    s.player.setRenderingActive(true);
    assert.equal(s.stats.poses.at(-1).source, 'timeline');
    assert.equal(s.stats.audioStopped, 0); assert.equal(s.frameCallbacks.size, 1);
    await s.player.stopSpeech(); await play.finished;
  } finally { await s.player.dispose(); }
});

test('portrait replacement keeps its canvas, audio engine and bound render callback, releasing GPU data first', async () => {
  const s = setup(), originalLoad = QueensStablePortrait.load;
  const callback = [...s.frameCallbacks.values()][0];
  let replacements = 0;
  QueensStablePortrait.load = async () => {
    assert.equal(s.stats.disposed, 1, 'old GPU resources are freed before the replacement loads');
    replacements++;
    return { setSpeechPose(){return undefined;}, render(){return undefined;}, dispose(){return undefined;}, diagnostics: { state:'ready' } };
  };
  try {
    await s.player.replacePortrait(new ArrayBuffer(1));
    assert.equal(replacements, 1); assert.equal(s.stats.audioClosed, 0);
    assert.equal([...s.frameCallbacks.values()][0], callback, 'RAF callback identity remains stable');
    assert.equal(s.player.playerState, 'running');
    await s.player.dispose(); assert.equal(s.stats.audioClosed, 1);
  } finally { QueensStablePortrait.load = originalLoad; await s.player.dispose(); }
});

test('prewarmed portraits swap on one canvas without decoding again and release both bounded allocations',async()=>{
 const s=setup(),original=QueensStablePortrait.load,loads=[],disposed=[],renders=[];
 QueensStablePortrait.load=async(canvas,source)=>{loads.push({canvas,source});return{
  diagnostics:{state:'ready'},setControls(){return undefined;},setSpeechPose(){return undefined;},setHeadMotionState(){return undefined;},resize(){return undefined;},
  render(){renders.push(source);},dispose(){disposed.push(source);}
 };};
 try {
  await s.player.replacePortrait('a',{},'sha-a');
  await s.player.preloadPortrait('b','sha-b');
  assert.equal(s.player.hasPortrait('sha-a'),true);assert.equal(s.player.hasPortrait('sha-b'),true);
  assert.equal(loads[0].canvas,loads[1].canvas,'warmup reuses the WebGL canvas');
  assert.ok(renders.filter(x=>x==='b').length>=2,'both frontal and angled GPU paths are warmed');
  await s.player.replacePortrait('b',{},'sha-b');await s.player.replacePortrait('a',{},'sha-a');
  assert.equal(loads.length,2,'both switches reuse already prepared rendering data');
  await s.player.preloadPortrait('c','sha-c');assert.deepEqual(disposed,['b'],'only one standby survives');
  await s.player.dispose();assert.deepEqual(disposed.sort(),['a','b','c']);
  assert.equal(s.frameCallbacks.size,0);
 } finally {QueensStablePortrait.load=original;await s.player.dispose();}
});
test('replacing a prewarmed portrait honors the requested decoded material policy',async()=>{
 const s=setup(),original=QueensStablePortrait.load,retention=[];
 QueensStablePortrait.load=async(_canvas,_source,options)=>{
  retention.push(options.retainDecodedMaterials);
  return {diagnostics:{state:'ready'},resize(){},setControls(){},setSpeechPose(){},render(){},dispose(){}};
 };
 try{
  await s.player.preloadPortrait('b','sha-b',{retainDecodedMaterials:true});
  await s.player.replacePortrait('b',{retainDecodedMaterials:false},'sha-b');
  assert.deepEqual(retention,[true,false]);
 }finally{QueensStablePortrait.load=original;await s.player.dispose();}
});
test('a failing standby destructor still releases the active portrait, audio and render listeners exactly once',async()=>{
 const s=setup(),original=QueensStablePortrait.load;let standbyDisposed=0;
 QueensStablePortrait.load=async()=>({resize(){return undefined;},setControls(){return undefined;},render(){return undefined;},dispose(){standbyDisposed++;throw Error('standby disposal failed');}});
 try{
  await s.player.preloadPortrait('b','b');const first=s.player.dispose();assert.equal(first,s.player.dispose());
  await assert.rejects(first,/standby disposal failed/);
  assert.equal(standbyDisposed,1);assert.equal(s.stats.disposed,1);assert.equal(s.stats.audioClosed,1);
  assert.equal(s.frameCallbacks.size,0);assert.equal(s.listeners.size,0);
 }finally{QueensStablePortrait.load=original;await s.player.dispose().catch(()=>undefined);}
});

test('cached portraits reconcile their own texture size after viewport changes, in both directions',async()=>{
 const s=setup(),original=QueensStablePortrait.load,loads=[],resizes=[];
 let sharedCanvas;
 QueensStablePortrait.load=async(canvas,source)=>{
  sharedCanvas=canvas;canvas.width=768;canvas.height=768;loads.push(source);
  let textureWidth=768,textureHeight=768;
  return {diagnostics:{state:'ready'},setControls(){return undefined;},setSpeechPose(){return undefined;},setHeadMotionState(){return undefined;},dispose(){return undefined;},
   resize(w,h){canvas.width=w;canvas.height=h;textureWidth=w;textureHeight=h;resizes.push([source,w,h]);},
   render(){assert.equal(textureWidth,canvas.width,'feature texture width matches the rendered frame');assert.equal(textureHeight,canvas.height,'feature texture height matches the rendered frame');},
  };
 };
 try{
  await s.player.replacePortrait('vesper',{},'v');
  s.player.resize(320,320);await s.player.preloadPortrait('solenne','s');
  s.player.resize(256,256);
  await s.player.replacePortrait('solenne',{},'s');s.tick(40);
  assert.deepEqual(resizes.at(-1),['solenne',256,256]);
  s.player.resize(384,320);
  await s.player.replacePortrait('vesper',{},'v');s.tick(40);
  assert.deepEqual(resizes.at(-1),['vesper',384,320]);
  assert.equal(sharedCanvas.width,384);assert.equal(sharedCanvas.height,320);
  const allocations=resizes.length;
  await s.player.replacePortrait('solenne',{},'s');s.tick(40);
  await s.player.replacePortrait('vesper',{},'v');s.tick(40);
  assert.equal(resizes.length,allocations,'unchanged viewport does not reallocate textures on handoff');
  assert.deepEqual(loads,['vesper','solenne'],'preloaded archives stay decoded');
  assert.deepEqual(s.faults,[]);assert.equal(s.frameCallbacks.size,1);
 }finally{QueensStablePortrait.load=original;await s.player.dispose();}
});


test('surface attachments observe completed frames, detach, and follow the current head projection',async()=>{
 const s=setup(),seen=[];let detach;
 try{
  detach=s.player.observeRender(()=>seen.push(s.stats.rendered));
  s.tick(40);assert.deepEqual(seen,[s.stats.rendered]);
  const pose=new Float64Array(19);pose[0]=.1;pose[1]=-.1;
  s.player.setHeadMotionState(pose);s.player.renderNow();
  assert.deepEqual(s.player.projectHeadPoint([.3,.4]),[.4,.30000000000000004]);
  assert.equal(seen.length,2);assert.equal(seen[1],s.stats.rendered);
  detach();s.tick(40);assert.equal(seen.length,2);
  s.player.observeRender(()=>seen.push(99));await s.player.dispose();
  assert.throws(()=>s.player.observeRender(()=>undefined),{name:'AbortError'});
  assert.throws(()=>s.player.projectHeadPoint([.5,.5]),{name:'AbortError'});
 }finally{detach?.();await s.player.dispose();}
});

test('composition attachment paints immediately on the existing cadence, including while suspended',async()=>{
 const s=setup(),factory=()=>({});
 try{
  assert.equal(s.player.compositionActive,false);s.player.setComposition(undefined);assert.equal(s.stats.compositions.length,0);
  s.player.setComposition(factory);assert.equal(s.player.compositionActive,true);assert.equal(s.stats.rendered,1);assert.equal(s.frameCallbacks.size,1);
  s.player.setRenderingActive(false);s.player.setComposition(undefined);assert.equal(s.player.compositionActive,false);assert.equal(s.stats.rendered,2);assert.equal(s.frameCallbacks.size,0);
  assert.deepEqual(s.stats.compositions,[factory,undefined]);
  s.player.setComposition(factory,{render:false});
  assert.equal(s.player.compositionActive,true);assert.equal(s.stats.rendered,2);assert.equal(s.frameCallbacks.size,0);
  s.player.renderNow();
  assert.equal(s.stats.rendered,3);
  assert.deepEqual(s.stats.compositions,[factory,undefined,factory]);
 }finally{await s.player.dispose();}
 assert.throws(()=>s.player.setComposition(factory),{name:'AbortError'});
});

test('warming while composed retains the bounded native size and the original fallback dimensions', async () => {
 const s=setup(),original=QueensStablePortrait.load,sizes=[];
 s.canvas.width=301;s.canvas.height=509;
 QueensStablePortrait.load=async()=>({diagnostics:{state:'ready'},resize(w,h){sizes.push([w,h]);assert.ok(w<=2048&&h<=2048);},setControls(){return undefined;},render(){return undefined;},dispose(){return undefined;}});
 try {
  s.player.setComposition(()=>({}));s.canvas.width=3000;s.canvas.height=600;
  await s.player.preloadPortrait('wide-view','wide-view');
  assert.deepEqual(sizes,[[301,509]]);assert.deepEqual(s.stats.resizes.at(-1),[301,509]);assert.equal(s.player.compositionActive,true);
  s.player.resize(512,512);await s.player.preloadPortrait('another','another');
  assert.deepEqual(sizes.at(-1),[512,512]);assert.deepEqual(s.faults,[]);
 }finally{QueensStablePortrait.load=original;await s.player.dispose();}
});

test('cached replacements and prewarming cancel pending makeup before another portrait uses the canvas',async()=>{
 const s=setup(),original=QueensStablePortrait.load,events=[];
 QueensStablePortrait.load=async(_canvas,source)=>({
  diagnostics:{state:'ready'},setControls(){},setSpeechPose(){},setHeadMotionState(){},resize(){},setComposition(){},
  render(){events.push('render:'+source);},dispose(){events.push('dispose:'+source);},
  async setAppearance(_update,{signal}){
   events.push('makeup:start:'+source);
   await new Promise((_,reject)=>{
    const cancelled=()=>{events.push('makeup:cancel:'+source);reject(signal.reason);};
    if(signal.aborted)cancelled();else signal.addEventListener('abort',cancelled,{once:true});
   });
   events.push('makeup:commit:'+source);return true;
  },
 });
 try{
  await s.player.replacePortrait('a',{},'a');await s.player.preloadPortrait('b','b');
  const pending=s.player.setAppearance({mouth:'red'}),rejection=assert.rejects(pending,{name:'AbortError'});
  await s.player.replacePortrait('b',{},'b');await rejection;s.player.renderNow();
  assert.ok(events.lastIndexOf('makeup:cancel:a')<events.lastIndexOf('render:b'));
  assert.equal(events.includes('makeup:commit:a'),false);assert.equal(s.player.hasPortrait('a'),true,'old portrait remains as standby without a late makeup render');
  const warming=s.player.setAppearance({mouth:'other'}),warmRejection=assert.rejects(warming,{name:'AbortError'});
  await s.player.preloadPortrait('c','c');await warmRejection;
  assert.ok(events.indexOf('makeup:cancel:b')<events.indexOf('render:c'));
  assert.equal(events.includes('makeup:commit:b'),false);
 }finally{QueensStablePortrait.load=original;await s.player.dispose();}
});

test('player disposal cancels and joins a pending makeup without closing audio twice',async()=>{
 const s=setup(),original=QueensStablePortrait.load;let cancelled=false,disposed=0;
 QueensStablePortrait.load=async()=>({
  diagnostics:{state:'ready'},setSpeechPose(){},render(){},dispose(){disposed++;},
  async setAppearance(_update,{signal}){await new Promise((_,reject)=>signal.addEventListener('abort',()=>{cancelled=true;reject(signal.reason);},{once:true}));return true;},
 });
 try{
  await s.player.replacePortrait('a',{},'a');const pending=s.player.setAppearance({mouth:'red'}),rejection=assert.rejects(pending,{name:'AbortError'});
  await s.player.dispose();await rejection;assert.equal(cancelled,true);assert.equal(disposed,1);assert.equal(s.stats.audioClosed,1);
 }finally{QueensStablePortrait.load=original;await s.player.dispose();}
});

test('disposal cancels and joins makeup on a cached replacement before the canvas can be reused',async()=>{
 const s=setup(),original=QueensStablePortrait.load,entered=defer(),release=defer(),events=[];
 let replacement,disposal,finished=false;
 QueensStablePortrait.load=async(_canvas,source)=>({
  diagnostics:{state:'ready'},setControls(){},setSpeechPose(){},resize(){},setComposition(){},
  render(){events.push('render:'+source);},dispose(){events.push('dispose:'+source);},
  async setAppearance(_update,{signal}={}){
   entered.resolve();await release.promise;signal?.throwIfAborted();events.push('late-makeup:'+source);return true;
  },
 });
 try{
  await s.player.replacePortrait('a',{},'a');await s.player.preloadPortrait('b','b');
  replacement=s.player.replacePortrait('b',{appearance:{mouth:'red'}},'b');
  const rejected=assert.rejects(replacement,{name:'AbortError'});
  await entered.promise;disposal=s.player.dispose().then(()=>{finished=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(finished,false,'disposal must join the transition that still owns the canvas');
  release.resolve();await Promise.all([rejected,disposal]);
  assert.equal(events.includes('late-makeup:b'),false);
  assert.equal(events.filter(e=>e==='dispose:b').length,1);
 }finally{release.resolve();await Promise.allSettled([replacement,disposal]);QueensStablePortrait.load=original;await s.player.dispose();}
});

test('disposal aborts and joins a pending styled preload before releasing the canvas',async()=>{
 const s=setup(),original=QueensStablePortrait.load,entered=defer(),release=defer();let signal,finished=false,warming,disposal;
 QueensStablePortrait.load=async(_canvas,_source,options)=>{
  signal=options.signal;entered.resolve();await release.promise;signal?.throwIfAborted();
  throw new Error('a disposed preload must not reach GPU allocation');
 };
 try{
  warming=s.player.preloadPortrait('next','next',{appearance:{eyes:'day'}});
  const rejected=assert.rejects(warming,{name:'AbortError'});await entered.promise;
  disposal=s.player.dispose().then(()=>{finished=true;});
  assert.equal(signal?.aborted,true);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(finished,false);release.resolve();await Promise.all([rejected,disposal]);
  assert.equal(s.stats.audioClosed,1);assert.equal(s.frameCallbacks.size,0);
 }finally{release.resolve();await Promise.allSettled([warming,disposal]);QueensStablePortrait.load=original;await s.player.dispose();}
});

test('abort callbacks reentering disposal join the same promise and release audio once',async()=>{
 const s=setup(),original=QueensStablePortrait.load;let nested;
 QueensStablePortrait.load=async()=>({diagnostics:{state:'ready'},setSpeechPose(){},render(){},dispose(){},
  async setAppearance(_update,{signal}){
   await new Promise((_,reject)=>signal.addEventListener('abort',()=>{nested=s.player.dispose();reject(signal.reason);},{once:true}));return true;
  },
 });
 try{
  await s.player.replacePortrait('a');const pending=s.player.setAppearance({mouth:'red'}),rejected=assert.rejects(pending,{name:'AbortError'});
  const disposal=s.player.dispose();assert.equal(nested,disposal);await Promise.all([disposal,rejected]);
  assert.equal(s.stats.audioClosed,1);
 }finally{QueensStablePortrait.load=original;await s.player.dispose();}
});

test('a suspended cached replacement presents its new makeup at the idle pose before returning',async()=>{
 const s=setup(),original=QueensStablePortrait.load,seen=[];let shown,detach;
 QueensStablePortrait.load=async(_canvas,source)=>{
  let pose='warm',makeup='natural';
  return{diagnostics:{state:'ready'},setControls(){},setComposition(){},resize(){},dispose(){},
   projectHeadPoint(){return source==='a'?[.1,.2]:[.3,.4];},
   setSpeechPose(){pose='idle';},render(){shown={source,pose,makeup};},
   async setAppearance(){makeup='red';pose='previous cached pose';this.render();return true;},
  };
 };
 try{
  await s.player.replacePortrait('a',{},'a');await s.player.preloadPortrait('b','b');
  s.player.setRenderingActive(false);
  detach=s.player.observeRender(()=>seen.push({frame:{...shown},point:s.player.projectHeadPoint([0,0])}));
  await s.player.replacePortrait('b',{appearance:{mouth:'red'}},'b');
  assert.deepEqual(shown,{source:'b',pose:'idle',makeup:'red'});
  assert.deepEqual(seen,[{frame:shown,point:[.3,.4]}]);
  await s.player.replacePortrait('a',{},'a');
  assert.deepEqual(shown,{source:'a',pose:'idle',makeup:'natural'});
  assert.equal(seen.length,2);assert.deepEqual(seen.at(-1),{frame:shown,point:[.1,.2]});
  assert.equal(s.frameCallbacks.size,0);
 }finally{detach?.();QueensStablePortrait.load=original;await s.player.dispose();}
});
