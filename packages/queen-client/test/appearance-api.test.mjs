import test from 'node:test';import assert from 'node:assert/strict';import {build}from'esbuild';
const h={backends:[],programs:[],tokens:[],prepareCalls:0,reads:[],fail:false,gates:new Map(),abortAfterPrepare:null,disposeFail:false};globalThis.__appearanceApiTest=h;
const prepared=`
const data=new WeakMap();
function store(bytes,value){const token={archiveBytes:bytes.byteLength,sourceBytes:bytes,disposals:0,dispose(){this.disposals++;data.set(token,null)}};globalThis.__appearanceApiTest.tokens.push(token);data.set(token,value);return token;}
export async function preparePortraitSource(bytes,options={}){const h=globalThis.__appearanceApiTest;h.prepareCalls++;const token=store(bytes,{decoded:{},materials:{tag:options.hair?options.hair.manifest.id:'base'}});options.onDecoded?.({mouthBank:{}});if(options.hair&&h.gates.has('prepare:'+options.hair.manifest.id))await h.gates.get('prepare:'+options.hair.manifest.id).promise;if(h.abortAfterPrepare){h.abortAfterPrepare.abort();h.abortAfterPrepare=null;}return token;}
export const isPreparedPortrait=v=>data.has(v);
export function readPreparedPortrait(v){const d=data.get(v);if(d===null)throw new Error('disposed token');return d;}
export const retainPreparedPortrait=v=>store(v.sourceBytes,readPreparedPortrait(v));
export const retainPreparedMakeup=(v,select)=>store(v.sourceBytes,{...readPreparedPortrait(v),materials:select(readPreparedPortrait(v).materials)});
`;
const materials=`export const STYLE_LIMITS={bytes:16777216,packChunks:256};export const validateStyleManifest=value=>value;export const prepareOwnedStylePack=async()=>{throw new Error('Mock has no embedded pack');};export async function readPortraitStyle(source,{signal}={}){const h=globalThis.__appearanceApiTest;h.reads.push(source);if(h.gates.has(source))await h.gates.get(source).promise;signal?.throwIfAborted();if(source==='bad')throw new Error('bad style');return{manifest:{id:source,name:source,category:source.startsWith('eyes')?'eyes':'mouth',reviewState:'approved'},patches:[{group:'portrait',index:0,destination:[0,0],size:[1,1]}],bytes:1};}export const styleSha256=async()=> 'base';export const styleMaterialSize=()=>[1,1];export async function prepareStyledMaterials(d,base,sha,styles){if(styles.some(s=>s.manifest.id==='materials-bad'))throw new Error('invalid materials');return{...base,tag:[...(base.tag==='base'?[]:[base.tag]),...styles.map(s=>s.manifest.id)].sort().join(',')||'base'};}`;
const makeupPreload=`export const preloadStylePixels=async()=>{};export const makeupBaseMaterials=materials=>materials;`;
const renderer=`import{readPreparedPortrait}from'./prepared-portrait.mjs';export function submitStablePortraitPrograms(){const ticket={disposals:0,dispose(){this.disposals++;}};globalThis.__appearanceApiTest.programs.push(ticket);return ticket;}export async function loadStablePortrait(canvas,token,options){const h=globalThis.__appearanceApiTest;if(h.fail){h.fail=false;throw new Error('GPU allocation failed');}const r={tag:(options.materials??readPreparedPortrait(token).materials).tag,angularLimits:{yaw:16,pitch:9},independentHeadAxes:true,preserveSpeechSmile:true,stats:{archiveBytes:1,gpuTextureBytes:1},state:'ready',setControls(c){this.pose={...c};return 0;},resize(w,h){this.size=[w,h];},render(){this.rendered=true;h.onRender?.();this.overlay?.(768);},setHeadOverlay(draw){this.overlay=draw;},setComposition(c){this.composition=c;if(c)h.onComposition?.();},dispose(){this.disposed=true;if(h.disposeFail){h.disposeFail=false;throw new Error('GPU disposal failed');}}};if(h.inPlace){r.canUpdateMakeup=()=>true;r.updateMakeup=materials=>{r.tag=materials.tag;};}h.backends.push(r);return r;}`;
const hair=`export async function readPortraitHair(source,{signal}={}){const h=globalThis.__appearanceApiTest;h.reads.push(source);if(h.gates.has(source))await h.gates.get(source).promise;signal?.throwIfAborted();if(source==='bad-hair')throw new Error('bad hair');return{manifest:{id:source,name:source,category:'hair',reviewState:'draft'},bytes:2};}`;

const splitPortrait=`
export const isPortraitParts = source => Boolean(source?.queen);
export const prepareQueensPortraitParts = source => source;
export async function readPortraitParts({queen, hair}) {
 const bytes = Uint8Array.from(queen);
 return {bytes, archiveBytes: bytes.byteLength, independentCut: hair !== undefined, assembledSha256: 'mock-split'};
}`;
const diadem=`export const readPreparedDiadem = () => ({manifest: {portraitSha256: 'mock-split'}});`;
const diademLayer=`
export function createDiademLayer() {
 let disposed = false;
 return {
  bytes: 1,
  draw() {
   if (disposed) throw new Error('Rendered a released diadem');
   globalThis.__appearanceApiTest.diademDraws++;
  },
  dispose() { disposed = true; }
 };
}`;
const mocks=[['portrait-hair.mjs',hair],['prepared-portrait.mjs',prepared],['StablePortraitRenderer.mjs',renderer],['portrait-style.mjs',materials+makeupPreload],['portrait-parts.mjs',splitPortrait],['diadem-jewel.mjs',diadem],['diadem-layer.mjs',diademLayer],['source.mjs',`export const readStableSource=async source=>source;`]];
const built=await build({stdin:{contents:`export {QueensStablePortrait}from '../src/head/queens-stable-portrait.ts';`,resolveDir:import.meta.dirname},bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'appearance-api-boundary',setup(b){b.onResolve({filter:/prepared-portrait\.mjs$|StablePortraitRenderer\.mjs$|portrait-style\.mjs$|portrait-hair\.mjs$|portrait-parts\.mjs$|diadem-(?:jewel|layer)\.mjs$|\/source\.mjs$/},args=>{const match=mocks.find(([name])=>args.path.endsWith('/'+name));return match?{path:match[0],namespace:'mock'}:undefined;});b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks.find(([name])=>name===args.path)[1],loader:'js'}));}}]});
const{QueensStablePortrait:Q}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'));
const canvas=()=>({width:768,height:768});
const parts = (queen = Uint8Array.of(1)) => ({queen, makeup: Uint8Array.of(2)});
test('a look unavailable on a standalone portrait does not supersede a pending style', async()=>{
 const portrait=await Q.load(canvas(),parts());
 let release;
 h.gates.set('pending-lipstick',new Promise(resolve=>{release=resolve;}));
 try{
  const pending=portrait.setAppearance({mouth:'pending-lipstick'});
  await assert.rejects(portrait.setAppearance({makeup:'jour'}),/no embedded .makeup/);
  release();
  assert.equal(await pending,true);
  assert.equal(portrait.appearance[0].id,'pending-lipstick');
 }finally{
  release();
  h.gates.delete('pending-lipstick');
  portrait.dispose();
 }
});
test('hair is independent of both makeup slots and null restores the original cut',async()=>{
 const p=await Q.load(canvas(),parts());p.setControls({yaw:.4,pitch:-.2,jawOpen:.5,blink:.3});
 await p.setAppearance({hair:'hair-v03',mouth:'red-hair',eyes:'eyes-hair'});
 assert.equal(h.backends.at(-1).tag,'eyes-hair,hair-v03,red-hair');assert.equal(h.backends.at(-1).pose.yaw,.4);
 await p.setAppearance({mouth:null});assert.equal(h.backends.at(-1).tag,'eyes-hair,hair-v03');
 await p.setAppearance({hair:null});assert.equal(h.backends.at(-1).tag,'eyes-hair');assert.deepEqual(p.appearance.map(s=>s.category),['eyes']);
 await p.setAppearance({eyes:null});assert.equal(h.backends.at(-1).tag,'base');p.dispose();
});
test('initial hair does not mutate a shared prepared queen or accumulate cosmetics',async()=>{
 const base=await Q.prepare(parts()),start=h.tokens.length,baseToken=h.tokens.at(-1);
 const p=await Q.load(canvas(),base,{appearance:{hair:'hair-initial',mouth:'red-initial'}});
 assert.equal(h.backends.at(-1).tag,'hair-initial,red-initial');assert.equal(h.tokens[start+1].disposals,1);
 const natural=await Q.load(canvas(),base);assert.equal(h.backends.at(-1).tag,'base');
 await p.setAppearance({mouth:null});assert.equal(h.backends.at(-1).tag,'hair-initial');
 p.dispose();natural.dispose();assert.equal(baseToken.disposals,0);base.dispose();
});
test('a pending hair selection joins later makeup updates and is fetched once',async()=>{
 let release;h.gates.set('hair-pending',{promise:new Promise(r=>{release=r;})});const p=await Q.load(canvas(),parts()),start=h.reads.length;
 const a=p.setAppearance({hair:'hair-pending'}),b=p.setAppearance({eyes:'eyes-pending'});release();
 assert.equal(await a,false);assert.equal(await b,true);assert.equal(h.backends.at(-1).tag,'eyes-pending,hair-pending');assert.deepEqual(h.reads.slice(start),['hair-pending','eyes-pending']);
 h.gates.delete('hair-pending');p.dispose();
});
test('disposing during hair CPU preparation releases the private variant without a GPU commit',async()=>{
 let release;h.gates.set('prepare:hair-cpu',{promise:new Promise(r=>{release=r;})});const p=await Q.load(canvas(),parts()),count=h.backends.length,start=h.tokens.length;
 const change=p.setAppearance({hair:'hair-cpu'});for(let i=0;i<20&&h.tokens.length===start;i++)await Promise.resolve();assert.equal(h.tokens.length,start+1);
 p.dispose();release();assert.equal(await change,false);assert.equal(h.backends.length,count);assert.equal(h.tokens[start].disposals,1);h.gates.delete('prepare:hair-cpu');
});
test('failed hair retains the active cut and makes later partial makeup changes safe',async()=>{
 const p=await Q.load(canvas(),parts());await p.setAppearance({hair:'hair-kept'});const active=h.backends.at(-1);
 await assert.rejects(p.setAppearance({hair:'bad-hair'}),/bad hair/);assert.equal(active.disposed,undefined);await p.setAppearance({eyes:'eyes-after-hair'});assert.equal(h.backends.at(-1).tag,'eyes-after-hair,hair-kept');p.dispose();
});
test('apply/remove preserve pose, dimensions and composition without mutating the base',async()=>{
 const p=await Q.load(canvas(),parts());const factory=()=>{};p.setComposition(factory);p.resize(900,800);p.setControls({yaw:.3,pitch:0,jawOpen:.5,blink:0,speechOpening:.5,speechWidth:-1});
 assert.equal(await p.setAppearance({mouth:'mouth-red'}),true);let b=h.backends.at(-1);assert.equal(b.tag,'mouth-red');assert.equal(b.pose.speechWidth,-1);assert.deepEqual(b.size,[900,800]);assert.equal(b.composition,factory);
 await p.setAppearance({eyes:'eyes-day'});assert.equal(h.backends.at(-1).tag,'eyes-day,mouth-red');
 await p.setAppearance({mouth:null});assert.equal(h.backends.at(-1).tag,'eyes-day');
 await p.setAppearance({eyes:null});assert.equal(h.backends.at(-1).tag,'base');assert.equal(p.appearance.length,0);p.dispose();
});
test('latest requested makeup wins even when an older download finishes last',async()=>{
 let release;h.gates.set('slow',{promise:new Promise(r=>{release=r;})});const p=await Q.load(canvas(),parts());
 const old=p.setAppearance({mouth:'slow'});assert.equal(await p.setAppearance({mouth:'fast'}),true);release();assert.equal(await old,false);assert.equal(p.appearance[0].id,'fast');h.gates.delete('slow');p.dispose();
});
test('failed or aborted changes retain the current appearance and renderer',async()=>{
 const p=await Q.load(canvas(),parts());await p.setAppearance({mouth:'red'});const active=h.backends.at(-1);
 await assert.rejects(p.setAppearance({mouth:'bad'}),/bad style/);assert.equal(p.appearance[0].id,'red');assert.equal(active.disposed,undefined);
 h.fail=true;await assert.rejects(p.setAppearance({mouth:'other'}),/GPU allocation/);assert.equal(p.appearance[0].id,'red');assert.equal(active.disposed,undefined);
 const ac=new AbortController();ac.abort();await assert.rejects(p.setAppearance({mouth:'other'},{signal:ac.signal}));assert.equal(p.appearance[0].id,'red');
 await assert.rejects(p.setAppearance({mouth:'eyes-day'}),/category/);await assert.rejects(p.setAppearance({clothes:'invalid'}),/category/);p.dispose();
});
test('disposing while a style downloads prevents any later GPU commit',async()=>{
 let release;h.gates.set('dispose-slow',{promise:new Promise(r=>{release=r;})});const p=await Q.load(canvas(),parts());const count=h.backends.length;
 const change=p.setAppearance({mouth:'dispose-slow'});p.dispose();release();assert.equal(await change,false);assert.equal(h.backends.length,count);h.gates.delete('dispose-slow');
});

test('unchanged slots reuse their decoded snapshot without re-fetching a URL',async()=>{
 const p=await Q.load(canvas(),parts());const start=h.reads.length;
 await p.setAppearance({mouth:'red-snapshot'});await p.setAppearance({eyes:'eyes-snapshot'});await p.setAppearance({eyes:null});
 assert.deepEqual(h.reads.slice(start),['red-snapshot','eyes-snapshot']);assert.equal(p.appearance[0].id,'red-snapshot');p.dispose();
});
test('partial updates carry pending slots and a failed inherited request rolls back to the active selection',async()=>{
 const p=await Q.load(canvas(),parts());await p.setAppearance({mouth:'active'});
 let release;h.gates.set('pending',{promise:new Promise(r=>{release=r;})});
 const mouth=p.setAppearance({mouth:'pending'}),eyes=p.setAppearance({eyes:'eyes-next'});release();
 assert.equal(await mouth,false);assert.equal(await eyes,true);assert.deepEqual(p.appearance.map(s=>s.id),['pending','eyes-next']);h.gates.delete('pending');
 h.gates.set('bad',{promise:new Promise(r=>{release=r;})});
 const failedMouth=p.setAppearance({mouth:'bad'}),failedEyes=p.setAppearance({eyes:'eyes-failed'});
 const checks=[assert.rejects(failedMouth,/bad style/),assert.rejects(failedEyes,/bad style/)];release();await Promise.all(checks);h.gates.delete('bad');
 assert.deepEqual(p.appearance.map(s=>s.id),['pending','eyes-next']);
 await p.setAppearance({eyes:'eyes-final'});assert.deepEqual(p.appearance.map(s=>s.id),['pending','eyes-final']);p.dispose();
});
test('fixed playback releases decoded data and rebuilds it for an appearance edit',async()=>{
 const portrait=await Q.load(canvas(),parts(),{retainDecodedMaterials:false});
 const token=h.tokens.at(-1),calls=h.prepareCalls;
 try{
  assert.equal(token.disposals,1);
  await portrait.setAppearance({mouth:'fixed-red'});
  assert.equal(h.backends.at(-1).tag,'fixed-red');
  assert.equal(h.prepareCalls,calls+1);
  assert.equal(h.tokens.at(-1).disposals,1);
 }finally{portrait.dispose();}
 assert.equal(token.disposals,1);
});
test('failed initial loads release owned prepared data, while an external prepared source remains reusable',async()=>{
 let start=h.tokens.length,programs=h.programs.length;h.fail=true;await assert.rejects(Q.load(canvas(),parts()),/GPU allocation/);assert.equal(h.tokens[start].disposals,1);assert.equal(h.programs[programs].disposals,1);
 const ac=new AbortController();start=h.tokens.length;programs=h.programs.length;h.abortAfterPrepare=ac;await assert.rejects(Q.load(canvas(),parts(),{signal:ac.signal}),{name:'AbortError'});assert.equal(h.tokens[start].disposals,1);assert.equal(h.programs[programs].disposals,1);
 const external=await Q.prepare(parts()),externalToken=h.tokens.at(-1);start=h.tokens.length;
 await assert.rejects(Q.load(canvas(),external,{appearance:{mouth:'materials-bad'}}),/invalid materials/);
 assert.equal(h.tokens[start].disposals,1);assert.equal(externalToken.disposals,0);
 const p=await Q.load(canvas(),external);p.dispose();assert.equal(externalToken.disposals,0);external.dispose();
});
test('a broken renderer destructor still releases the privately owned CPU data',async()=>{
 const p=await Q.load(canvas(),parts());const token=h.tokens.at(-1);h.disposeFail=true;
 assert.throws(()=>p.dispose(),/GPU disposal failed/);assert.equal(token.disposals,1);p.dispose();
});


test('a failed retired renderer destructor leaves the committed appearance consistent for later partial updates',async()=>{
 const p=await Q.load(canvas(),parts());
 await p.setAppearance({mouth:'red-before'});
 h.disposeFail=true;
 await assert.rejects(p.setAppearance({mouth:'red-after'}),/GPU disposal failed/);
 assert.equal(h.backends.at(-1).tag,'red-after');
 assert.deepEqual(p.appearance.map(s=>s.id),['red-after']);
 await p.setAppearance({eyes:'eyes-after'});
 assert.equal(h.backends.at(-1).tag,'eyes-after,red-after');
 p.dispose();
});

test('a renderer retains its prepared source for later styles after the source is disposed',async()=>{
 const base=await Q.prepare(parts()),baseToken=h.tokens.at(-1);
 const p=await Q.load(canvas(),base);
 const calls=h.prepareCalls;
 base.dispose();
 try {
  assert.equal(await p.setAppearance({mouth:'red-first'}),true);
  assert.equal(h.backends.at(-1).tag,'red-first');
  assert.equal(h.prepareCalls,calls);
  assert.equal(baseToken.disposals,1);
 }finally{p.dispose();}
});


test('disposal inside a composition factory prevents a later makeup commit and frees the candidate',async()=>{
 const p=await Q.load(canvas(),parts());
 p.setComposition(()=>{});
 const first=h.backends.length;
 h.onComposition=()=>{h.onComposition=null;p.dispose();};
 try{
  assert.equal(await p.setAppearance({mouth:'disposed-in-factory'}),false);
  assert.deepEqual(p.appearance,[]);
  assert.equal(h.backends[first].disposed,true);
  assert.equal(h.backends[first].rendered,undefined);
 }finally{h.onComposition=null;p.dispose();}
});

test('aborting inside a composition factory preserves the active makeup and restores its composition',async()=>{
 const p=await Q.load(canvas(),parts());
 await p.setAppearance({mouth:'before-factory-abort'});
 const factory=()=>{};p.setComposition(factory);
 const previous=h.backends.at(-1),ac=new AbortController();
 h.onComposition=()=>{h.onComposition=null;ac.abort();};
 try{
  await assert.rejects(p.setAppearance({mouth:'after-factory-abort'},{signal:ac.signal}),{name:'AbortError'});
  assert.deepEqual(p.appearance.map(s=>s.id),['before-factory-abort']);
  assert.equal(previous.disposed,undefined);
  assert.equal(previous.composition,factory);
  assert.equal(h.backends.at(-1).disposed,true);
 }finally{h.onComposition=null;p.dispose();}
});


test('a newer makeup requested inside a composition factory supersedes the candidate',async()=>{
 const p=await Q.load(canvas(),parts());p.setComposition(()=>{});
 let latest;
 h.onComposition=()=>{h.onComposition=null;latest=p.setAppearance({mouth:'latest-from-factory'});};
 try{
  assert.equal(await p.setAppearance({mouth:'superseded-in-factory'}),false);
  assert.equal(await latest,true);
  assert.deepEqual(p.appearance.map(s=>s.id),['latest-from-factory']);
 }finally{h.onComposition=null;p.dispose();}
});

test('disposal inside a composed draw frees the candidate without reactivating the portrait',async()=>{
 const p=await Q.load(canvas(),parts());p.setComposition(()=>{});
 h.onRender=()=>{h.onRender=null;p.dispose();};
 try{
  assert.equal(await p.setAppearance({mouth:'disposed-in-draw'}),false);
  assert.deepEqual(p.appearance,[]);
  assert.equal(h.backends.at(-1).disposed,true);
 }finally{h.onRender=null;p.dispose();}
});

test('changing the diadem during a replacement draw keeps the new renderer in sync', async()=>{
 const data = Uint8Array.of(1);
 const source = {queen: data, makeup: data, hair: data};
 const p = await Q.load({...canvas(), getContext: () => ({isContextLost: () => false})}, source);
 const jewel = {id: 'test-diadem', name: 'Diadème'};
 h.diademDraws = 0;
 try {
  p.setDiadem(jewel);
  h.onRender = () => {h.onRender = null;p.setDiadem(undefined);};
  assert.equal(await p.setAppearance({mouth: 'red'}), true);
  p.render();
  assert.equal(h.diademDraws, 0);

  h.onRender = () => {h.onRender = null;p.setDiadem(jewel);};
  assert.equal(await p.setAppearance({mouth: null}), true);
  p.render();
  assert.equal(h.diademDraws, 1);
 } finally {
  h.onRender = null;
  p.dispose();
 }
});

test('an initial appearance uploads one renderer and leaves the first frame to the view',async()=>{
 const first=h.backends.length;
 const p=await Q.load(canvas(),parts(),{appearance:{mouth:'initial-red',eyes:'eyes-initial'}});
 try{
  assert.equal(h.backends.length-first,1);
  assert.equal(h.backends.at(-1).tag,'eyes-initial,initial-red');
  assert.equal(h.backends.at(-1).rendered,undefined);
  await p.setAppearance({eyes:null});
  assert.equal(h.backends.at(-1).tag,'initial-red');
 }finally{p.dispose();}
});

test('initial styles on a shared prepared base remain private to each portrait',async()=>{
 const base=await Q.prepare(parts()),baseToken=h.tokens.at(-1);
 const calls=h.prepareCalls;
 const a=await Q.load(canvas(),base,{appearance:{mouth:'shared-red'}});
 const b=await Q.load(canvas(),base,{appearance:{eyes:'eyes-shared'}});
 const natural=await Q.load(canvas(),base);
 try{
  assert.equal(h.prepareCalls,calls);
  assert.equal(h.backends.at(-1).tag,'base');
  assert.deepEqual(a.appearance.map(s=>s.id),['shared-red']);
  assert.deepEqual(b.appearance.map(s=>s.id),['eyes-shared']);
  await a.setAppearance({mouth:null});assert.equal(h.backends.at(-1).tag,'base');
  assert.deepEqual(b.appearance.map(s=>s.id),['eyes-shared']);
  assert.equal(baseToken.disposals,0);
 }finally{a.dispose();b.dispose();natural.dispose();assert.equal(baseToken.disposals,0);base.dispose();}
});

test('a failed in-place makeup draw restores the original textures and selection',async()=>{
 h.inPlace=true;
 const portrait=await Q.load(canvas(),parts());
 const renderer=h.backends.at(-1),count=h.backends.length;
 try{
  await portrait.setAppearance({mouth:'lipstick-before'});
  assert.equal(renderer.tag,'lipstick-before');
  h.onRender=()=>{h.onRender=undefined;throw new Error('draw failed');};
  await assert.rejects(portrait.setAppearance({mouth:'lipstick-after'}),/draw failed/);
  assert.equal(renderer.tag,'lipstick-before');
  assert.equal(portrait.appearance[0].id,'lipstick-before');
  await portrait.setAppearance({mouth:null});
  assert.equal(renderer.tag,'base');
  assert.equal(h.backends.length,count);
 }finally{h.inPlace=false;portrait.dispose();}
});

test('portrait preparation owns split bytes and rejects a monolithic source', async () => {
 const source = Uint8Array.of(27);
 await assert.rejects(Q.load(canvas(), source), /split portrait files/);
 const pending = Q.prepare(parts(source));
 source.fill(0);
 const prepared = await pending;
 const token = h.tokens.at(-1);
 assert.deepEqual(token.sourceBytes, Uint8Array.of(27));
 prepared.dispose();
 prepared.dispose();
 assert.equal(token.disposals, 1);
 await assert.rejects(Q.load(canvas(), prepared), {name: 'AbortError'});
});

test('standalone loading requires an explicit source and snapshots bounded caller bytes', async () => {
 const bytes = Uint8Array.of(19, 27);
 const pending = Q.loadStandalone(canvas(), bytes.subarray(1));
 bytes.fill(0);
 const portrait = await pending;
 try {
  assert.deepEqual(h.tokens.at(-1).sourceBytes, Uint8Array.of(27));
  await assert.rejects(Q.loadStandalone(canvas(), Uint8Array.of(1, 2), {maxBytes: 1}), /size limit/);
 } finally {
  portrait.dispose();
 }
});
