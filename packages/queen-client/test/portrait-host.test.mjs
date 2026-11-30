import assert from 'node:assert/strict';
import test from 'node:test';
import { QueensPortraitHost, QueensPortraitPlayer } from '../dist/index.js';

const original = QueensPortraitPlayer.load;
test.after(() => { QueensPortraitPlayer.load = original; });
function fixture() {
  const calls = [], canvas = {}, host = new QueensPortraitHost(canvas, 10);
  let fault, finish, defer = false;
  const player = { playerState: 'running', diagnostics:{archiveBytes:1},
    async stopSpeech() { calls.push('stop'); }, setFramesPerSecond() {},
    setRenderingActive(active) { calls.push(active ? 'run' : 'suspend'); this.playerState = active ? 'running' : 'suspended'; },
    async replacePortrait(source) { calls.push('replace:' + source); },
    async dispose() { calls.push('dispose'); this.playerState = 'disposed'; },
  };
  QueensPortraitPlayer.load = async (surface, source, options) => {
    assert.equal(surface, canvas); fault = options.onFault; calls.push('load:' + source);
    if (defer) await new Promise(resolve => { finish = resolve; });
    return player;
  };
  return { host, player, calls, fault: error => { player.playerState = 'faulted'; fault(error); },
    defer: () => { defer = true; }, finish: () => finish() };
}
test('exclusive leases reuse one engine and immutable portrait; changed data replaces it, with bounded idle retention', async () => {
  const f = fixture();
  const first = await f.host.acquire('a', { sourceKey: 'sha-a' });
  await assert.rejects(f.host.acquire('other'), /already leased/);
  assert.equal(first.player, f.player);
  assert.equal(first.release(), first.release()); await first.release();
  const second = await f.host.acquire('a', { sourceKey: 'sha-a' });
  await second.release();
  const third = await f.host.acquire('b', { sourceKey: 'sha-b' }); await third.release();
  assert.deepEqual(f.calls.filter(c => c.startsWith('load:') || c.startsWith('replace:')), ['load:a', 'replace:b']);
  assert.equal(f.player.playerState, 'suspended');
  await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(f.player.playerState, 'disposed');
  await f.host.dispose(); assert.equal(f.calls.filter(c => c === 'dispose').length, 1);
});
test('a mutable source always reloads its portrait, and faults reach only the current lease', async () => {
  const f = fixture(), faults = [];
  const first = await f.host.acquire('url', { onFault: () => faults.push('old') }); await first.release();
  const second = await f.host.acquire('url', { onFault: () => faults.push('current') });
  assert.ok(f.calls.includes('replace:url')); f.fault(new Error('GPU lost'));
  await second.release(); assert.deepEqual(faults, ['current']); await f.host.dispose();
});
test('an immutable portrait is reloaded when the decoded material policy changes', async () => {
  const f = fixture();
  for (const retainDecodedMaterials of [true, false, false]) {
    const lease = await f.host.acquire('a', { sourceKey: 'sha-a', retainDecodedMaterials });
    await lease.release();
  }
  assert.deepEqual(f.calls.filter(c => c.startsWith('load:') || c === 'dispose'), ['load:a', 'dispose', 'load:a']);
  await f.host.dispose();
});
test('host destruction joins a pending load and releases its engine before rejecting; cancellation leaves no lease', async () => {
  const f = fixture(); f.defer();
  const pending = f.host.acquire('a'); const rejected = assert.rejects(pending, { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve)); const disposal = f.host.dispose(); f.finish();
  await rejected; await disposal;
  assert.equal(f.calls.filter(c => c === 'dispose').length, 1);
  await assert.rejects(f.host.acquire('b'), { name: 'AbortError' });
  assert.throws(() => new QueensPortraitHost({}, Infinity), RangeError);
});
test('invalid and cancelled acquisitions preserve the idle engine and its eviction deadline', async () => {
  const f = fixture();
  const lease = await f.host.acquire('a', { sourceKey: 'sha-a' }); await lease.release();
  await assert.rejects(f.host.acquire('a', { sourceKey: '' }), TypeError);
  await assert.rejects(f.host.acquire('a', { signal: {} }), TypeError);
  await assert.rejects(f.host.acquire('a', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(f.host.leased, false);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(f.player.playerState, 'disposed');
  assert.deepEqual(f.calls.filter(c => c.startsWith('load:') || c.startsWith('replace:')), ['load:a']);
  await f.host.dispose();
});
test('release cancels and joins warmup before the shared context can be leased again',async()=>{
 const f=fixture();let finish,signal;
 f.player.preloadPortrait=async(_source,_key,options)=>{signal=options.signal;await new Promise(r=>{finish=r;});signal.throwIfAborted();};
 const lease=await f.host.acquire('a',{sourceKey:'a'});
 const warming=f.host.preload('b','b'),rejected=assert.rejects(warming,{name:'AbortError'});
 const releasing=lease.release();assert.equal(signal.aborted,true);assert.equal(f.host.leased,true);
 await assert.rejects(f.host.acquire('c'),/already leased/);finish();await rejected;await releasing;
 assert.equal(f.player.playerState,'suspended');assert.equal(f.host.leased,false);
 const next=await f.host.acquire('c');await next.release();await f.host.dispose();
});
test('destruction waits for pending warmup and frees the engine only afterwards',async()=>{
 const f=fixture();let finish,signal;
 f.player.preloadPortrait=async(_source,_key,options)=>{signal=options.signal;await new Promise(r=>{finish=r;});signal.throwIfAborted();};
 await f.host.acquire('a');const warming=f.host.preload('b','b'),rejected=assert.rejects(warming,{name:'AbortError'});
 const disposal=f.host.dispose();assert.equal(signal.aborted,true);assert.equal(f.calls.includes('dispose'),false);
 finish();await rejected;await disposal;assert.equal(f.calls.filter(c=>c==='dispose').length,1);assert.equal(f.host.leased,false);
});
test('a failed cleanup does not poison all subsequent engine acquisitions',async()=>{
 const f=fixture();const lease=await f.host.acquire('a');
 f.player.stopSpeech=async()=>{throw Error('stop failed');};f.player.dispose=async()=>{f.calls.push('dispose');throw Error('GPU disposal failed');};
 await assert.rejects(lease.release(),/GPU disposal failed/);
 f.player.stopSpeech=async()=>{};f.player.dispose=async()=>{f.calls.push('dispose');};
 const next=await f.host.acquire('b');await next.release();await f.host.dispose();
 assert.equal(f.calls.filter(c=>c==='load:b').length,1);assert.equal(f.calls.filter(c=>c==='dispose').length,2);
});
test('a rejected acquisition frees its lease even if disposal also fails',async()=>{
 const f=fixture();f.player.diagnostics.archiveBytes=2;
 f.player.dispose=async()=>{throw Error('GPU disposal failed');};
 await assert.rejects(f.host.acquire('a',{maxBytes:1}),/GPU disposal failed/);
 assert.equal(f.host.leased,false);
 f.player.dispose=async()=>{};
 const next=await f.host.acquire('b');await next.release();await f.host.dispose();
});
test('destruction clears ownership even when the renderer destructor rejects',async()=>{
 const f=fixture();await f.host.acquire('a');
 f.player.dispose=async()=>{throw Error('GPU disposal failed');};
 await assert.rejects(f.host.dispose(),/GPU disposal failed/);
 assert.equal(f.host.leased,false);
 await assert.rejects(f.host.acquire('b'),{name:'AbortError'});
});

test('a view composition is detached before the same shared portrait is leased by another view', async () => {
 const f=fixture();let attached=false;
 Object.defineProperty(f.player,'compositionActive',{get:()=>attached});
 f.player.setComposition=factory=>{attached=factory!==undefined;f.calls.push('composition:'+attached);};
 const first=await f.host.acquire('a',{sourceKey:'a'});first.player.setComposition(()=>({}));
 await first.release();assert.equal(attached,false);
 const second=await f.host.acquire('a',{sourceKey:'a'});assert.equal(second.player.compositionActive,false);
 assert.ok(f.calls.indexOf('composition:false')<f.calls.indexOf('suspend'));
 await second.release();await f.host.dispose();
});
