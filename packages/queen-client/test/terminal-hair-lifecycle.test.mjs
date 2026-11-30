import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTerminalHairHermite, projectTerminalHairHermite } from '../src/head/stable-appearance/TerminalHairHermiteRenderer.mjs';

function fixture({ linked = true, failBuffer = 0, failBinding = false } = {}) {
  const resources = new Set(), deleted = new Set(); let buffers = 0;
  const allocate = kind => { const resource = { kind }; resources.add(resource); return resource; };
  const release = resource => { if (resource == null) return; assert.ok(!deleted.has(resource), 'resources are deleted once'); deleted.add(resource); resources.delete(resource); };
  const gl = new Proxy({
    createProgram: () => allocate('program'), createShader: () => allocate('shader'),
    createVertexArray: () => allocate('vao'), createBuffer: () => ++buffers === failBuffer ? null : allocate('buffer'),
    deleteProgram: release, deleteShader: release, deleteVertexArray: release, deleteBuffer: release,
    getProgramParameter: () => linked, getProgramInfoLog: () => 'link failed', getShaderInfoLog: () => 'compile failed',
    getAttribLocation: () => 0, getUniformLocation: () => 0,
    vertexAttribPointer: () => { if (failBinding) throw Error('binding failed'); },
  }, { get(target, key) { return key in target ? target[key] : /^[A-Z_]+$/u.test(String(key)) ? 1 : () => { /* Unused fake GL operation. */ }; } });
  return { gl, resources };
}

for (const [name, options] of [
  ['shader link failure', { linked: false }], ['partial buffer allocation', { failBuffer: 2 }], ['vertex binding failure', { failBinding: true }],
]) test(`terminal hair releases every GPU allocation after ${name}`, () => {
  const f = fixture(options);
  assert.throws(() => createTerminalHairHermite(f.gl, [{}], []));
  assert.equal(f.resources.size, 0);
});

test('terminal hair retains only its rendering resources and disposal is idempotent', () => {
  const f = fixture(), renderer = createTerminalHairHermite(f.gl, [{}], []);
  assert.equal(f.resources.size, 7, 'one program, one VAO and five buffers');
  renderer.dispose(); renderer.dispose(); assert.equal(f.resources.size, 0);
});

test('portraits without terminal hair sites allocate nothing', () => {
  const f = fixture(); assert.equal(createTerminalHairHermite(f.gl, [], []), null); assert.equal(f.resources.size, 0);
});

test('terminal hair follows a corrected rear shell while retaining its front attachment', () => {
  const node = i => ({ids: [i,i,i], weights: [1,0,0], uv: [10,i*10]});
  const upper = {node: node(0), segment: {nodes: [node(0),node(1)]}};
  const lower = {node: node(2), segment: {nodes: [node(2),node(3)]}};
  const site = {upper,lower,cap: [0,0,10,10,1],width:768,height:768,rear: []};
  const headTarget = new Float32Array([.2,.2,.2,.3,.3,.6,.3,.7]);
  const surface = {headTarget,target:headTarget.slice(),projectedDepth:new Float32Array(4)};
  const before = projectTerminalHairHermite([site],surface,new Float32Array(4),[0,0,0]).profiles[0];
  surface.rearTarget = headTarget.slice(); surface.rearTarget[0] += .02; surface.rearTarget[2] += .02;
  const after = projectTerminalHairHermite([site],surface,new Float32Array(4),[0,0,0]).profiles[0];
  assert.equal(after.x0,surface.rearTarget[0]); assert.notEqual(after.x0,before.x0);
  assert.equal(after.x1,before.x1); assert.equal(after.y0,before.y0); assert.equal(after.y1,before.y1);
});
