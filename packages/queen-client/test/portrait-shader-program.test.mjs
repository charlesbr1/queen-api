import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPortraitProgram, releasePortraitProgram, retainPortraitProgramCache, submitPortraitProgram, submitSharedPortraitProgram } from '../src/head/stable-appearance/shader-program.mjs';

function fixture({ linked = true, failShader = 0, failProgram = false } = {}) {
  const calls = [], shaders = [], removedShaders = [], removedPrograms = [];
  const program = {};
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, LINK_STATUS: 3,
    createProgram: () => failProgram ? null : program,
    createShader(type) { if (type === failShader) return null; const shader = { type }; shaders.push(shader); return shader; },
    shaderSource(shader, source) { calls.push(['source', shader.type, source]); },
    compileShader(shader) { calls.push(['compile', shader.type]); },
    attachShader(_program, shader) { calls.push(['attach', shader.type]); },
    linkProgram: () => calls.push(['link']),
    getShaderParameter() { assert.fail('per-shader compilation barriers must not return'); },
    getProgramParameter(_program, parameter) { assert.equal(parameter, gl.LINK_STATUS); calls.push(['status']); return linked; },
    getProgramInfoLog: () => 'link log', getShaderInfoLog: shader => `shader ${shader.type} log`,
    deleteShader: shader => removedShaders.push(shader), deleteProgram: p => removedPrograms.push(p),
  };
  return { gl, program, shaders, calls, removedShaders, removedPrograms };
}

test('both shaders are submitted and linked before querying one blocking status', () => {
  const f = fixture();
  assert.equal(createPortraitProgram(f.gl, 'vertex', 'fragment'), f.program);
  assert.deepEqual(f.calls, [['source', 1, 'vertex'], ['compile', 1], ['attach', 1], ['source', 2, 'fragment'], ['compile', 2], ['attach', 2], ['link'], ['status']]);
  assert.deepEqual(f.removedShaders, f.shaders); assert.deepEqual(f.removedPrograms, []);
});
test('link failure preserves both compilation diagnostics and deletes all resources', () => {
  const f = fixture({ linked: false });
  assert.throws(() => createPortraitProgram(f.gl, 'vertex', 'fragment', 'Features'), /Features program link failed: link log\nshader 1 log\nshader 2 log/u);
  assert.deepEqual(f.removedShaders, f.shaders); assert.deepEqual(f.removedPrograms, [f.program]);
});
test('partial shader allocation failure releases the preceding shader and program', () => {
  const f = fixture({ failShader: 2 });
  assert.throws(() => createPortraitProgram(f.gl, 'vertex', 'fragment'), /shader allocation failed/u);
  assert.deepEqual(f.removedShaders, f.shaders); assert.deepEqual(f.removedPrograms, [f.program]);
});
test('failed program allocation creates no shaders', () => {
  const f = fixture({ failProgram: true });
  assert.throws(() => createPortraitProgram(f.gl, 'vertex', 'fragment'), /program allocation failed/u);
  assert.deepEqual(f.shaders, []); assert.deepEqual(f.removedPrograms, []);
});

test('submitted links wait only when taken and abandoned links release their resources', () => {
  const active = fixture(), abandoned = fixture();
  const first = submitPortraitProgram(active.gl, 'vertex', 'fragment');
  const second = submitPortraitProgram(abandoned.gl, 'vertex', 'fragment');
  assert.deepEqual(active.calls.at(-1), ['link']);
  assert.deepEqual(abandoned.calls.at(-1), ['link']);
  assert.equal(first.take(), active.program);
  first.dispose();
  second.dispose();
  second.dispose();
  assert.deepEqual(active.removedPrograms, []);
  assert.deepEqual(abandoned.removedPrograms, [abandoned.program]);
  assert.deepEqual(abandoned.removedShaders, abandoned.shaders);
});

test('a shared program survives avatar disposal until the stage releases it', () => {
  const f = fixture();
  const dispose = retainPortraitProgramCache(f.gl);
  const first = submitSharedPortraitProgram(f.gl, 'vertex', 'fragment', 'Head');
  const second = submitSharedPortraitProgram(f.gl, 'vertex', 'fragment', 'Head');
  assert.equal(f.calls.filter(([type]) => type === 'link').length, 1);
  first.dispose();
  assert.equal(second.take(), f.program);
  assert.equal(first.take(), f.program);
  releasePortraitProgram(f.gl, f.program);
  assert.deepEqual(f.removedPrograms, []);
  dispose();
  assert.deepEqual(f.removedPrograms, [f.program]);
});

test('a failed shared link is evicted so a later request can retry', () => {
  const f = fixture({ linked: false });
  const dispose = retainPortraitProgramCache(f.gl);
  assert.throws(() => submitSharedPortraitProgram(f.gl, 'vertex', 'fragment').take(), /link failed/u);
  submitSharedPortraitProgram(f.gl, 'vertex', 'fragment');
  assert.equal(f.calls.filter(([type]) => type === 'link').length, 2);
  dispose();
});
