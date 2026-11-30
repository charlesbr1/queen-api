import assert from 'node:assert/strict';
import test from 'node:test';
import {createPhotoBodyGpuLayer, createPhotoBodyGpuPipelines} from '../src/body/photo-body-webgpu.mjs';
import {createMobilePortraitOutput} from '../src/head/webgpu/mobile-portrait-output.mjs';

// Record the commands submitted by the real layer/compositor. No browser or GPU
// is needed to verify cache lifetime, sample coordinates and partial redraws.
function recordingGpu(t) {
  const writes = [], textures = [], passes = [], groups = [], configurations = [];
  function install(name, value) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable: true, value});
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  install('GPUBufferUsage', {UNIFORM: 1, COPY_DST: 2, VERTEX: 4, INDEX: 8});
  install('GPUTextureUsage', {TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4});
  const resource = spec => ({...spec, destroys: 0, destroy() { this.destroys++; }});
  const device = {
    createBuffer: resource,
    createTexture(spec) {
      assert.ok(spec.size.every(Number.isFinite), 'finite texture dimensions');
      assert.ok(spec.size.every(n => Number.isInteger(n) && n > 0), 'positive integer texture dimensions');
      const texture = resource(spec);
      texture.createView = () => ({texture});
      textures.push(texture);
      return texture;
    },
    createShaderModule: spec => spec,
    createSampler: spec => spec,
    createRenderPipeline: spec => ({...spec, getBindGroupLayout: () => ({})}),
    createBindGroup(spec) { groups.push(spec); return spec; },
    queue: {
      writeBuffer(buffer, offset, data) {
        writes.push({buffer, offset, data: new data.constructor(data)});
      },
      copyExternalImageToTexture() {},
    },
  };
  const encoder = {
    beginRenderPass(spec) {
      const pass = {spec, calls: []};
      for (const method of ['setScissorRect', 'setPipeline', 'draw', 'setBindGroup', 'setVertexBuffer', 'setIndexBuffer', 'drawIndexed', 'end']) {
        pass[method] = (...args) => pass.calls.push([method, ...args]);
      }
      passes.push(pass);
      return pass;
    },
  };
  const context = {
    configure(spec) { configurations.push(spec); },
    unconfigure() {},
    getCurrentTexture: () => ({createView: () => ({})}),
  };
  const canvas = {width: 300, height: 150, attributes: new Set(), style: {setProperty() {}},
    getContext: () => context, setAttribute(name) { this.attributes.add(name); },
    toggleAttribute(name, enabled) { enabled ? this.attributes.add(name) : this.attributes.delete(name); },
    remove() {},
  };
  install('document', {createElement: () => canvas});
  const view = {id: 'portrait', setAttribute() {}, removeAttribute() {},
    after(node) { this.nextElementSibling = node; },
  };
  return {device, encoder, writes, textures, passes, groups, canvas, view, configurations,
    uniform: size => writes.filter(w => w.buffer.size === size).at(-1)?.data,
    cache: () => textures.filter(texture => texture.label === 'Queens cached body').at(-1),
  };
}

const profile = {
  size: [1200, 1600], center: 600, gridStep: 80, maxDegrees: 45,
  arms: [
    {shoulder: [230, 250], elbow: [190, 850], wrist: [220, 1450], boundary: [[0, 200], [1600, 220]]},
    {shoulder: [970, 250], elbow: [1010, 850], wrist: [980, 1450], boundary: [[0, 1000], [1600, 980]]},
  ],
};
const close = (a, b) => assert.ok(Math.abs(a - b) < .0001, `${a} != ${b}`);
const layerFor = gpu => createPhotoBodyGpuLayer(gpu.device, createPhotoBodyGpuPipelines(gpu.device), profile, {});

test('cropped body cache preserves full-resolution texels and the linear-filter guard row', t => {
  const gpu = recordingGpu(t), layer = layerFor(gpu);
  t.after(() => layer.dispose());
  layer.update({}, 600, 800);
  layer.prepare(gpu.encoder, undefined, .25);
  assert.deepEqual(gpu.cache().size, [600, 201]);
  close(gpu.uniform(560)[3] * gpu.cache().size[1], 800);
  close(layer.cacheScale, 800 / 201);
  assert.deepEqual(layer.stats, {bodyDraws: 1, neckDraws: 0});

  // The crop factor must not be mistaken for a changed body pose next frame.
  assert.equal(layer.update({}, 600, 800), false);
  const writes = gpu.writes.length, passes = gpu.passes.length;
  layer.prepare(gpu.encoder, undefined, .25);
  assert.equal(gpu.writes.length, writes);
  assert.equal(gpu.passes.length, passes);
});

test('neck-only redraw covers the same physical pixels in cropped and full caches', t => {
  const gpu = recordingGpu(t), layer = layerFor(gpu);
  t.after(() => layer.dispose());
  layer.update({}, 600, 800);
  layer.prepare(gpu.encoder, undefined, .5);
  layer.prepare(gpu.encoder, [2, 0, 0, 0, 0, 0], .5);
  const partial = gpu.passes.at(-1);
  assert.equal(partial.spec.colorAttachments[0].loadOp, 'load');
  assert.deepEqual(partial.calls.find(([name]) => name === 'setScissorRect'), ['setScissorRect', 0, 0, 600, 112]);
  assert.ok(partial.calls.find(([name]) => name === 'draw'), 'clear the changed band before painting');
  assert.deepEqual(layer.stats, {bodyDraws: 1, neckDraws: 1});

  layer.prepare(gpu.encoder, [2, 0, 0, 0, 0, 0], .05);
  layer.prepare(gpu.encoder, [4, 0, 0, 0, 0, 0], .05);
  assert.deepEqual(gpu.passes.at(-1).calls.find(([name]) => name === 'setScissorRect'), ['setScissorRect', 0, 0, 600, 41]);
});

test('crop expansion, density changes and disposal replace each cache safely', t => {
  const gpu = recordingGpu(t), layer = layerFor(gpu);
  layer.update({}, 600, 800);
  const firstView = layer.prepare(gpu.encoder, undefined, .2), first = gpu.cache();
  assert.equal(layer.prepare(gpu.encoder, undefined, .2), firstView);
  layer.prepare(gpu.encoder, undefined, 1);
  const full = gpu.cache();
  assert.equal(first.destroys, 1);
  assert.deepEqual(full.size, [600, 800]);
  assert.equal(layer.cacheScale, 1);
  assert.equal(gpu.passes.at(-1).spec.colorAttachments[0].loadOp, 'clear');
  layer.update({}, 900, 1200);
  layer.prepare(gpu.encoder, undefined, .5);
  assert.equal(full.destroys, 1);
  assert.deepEqual(gpu.cache().size, [900, 601]);
  close(gpu.uniform(560)[3] * 601, 1200);
  layer.dispose();
  layer.dispose();
  assert.equal(layer.prepare(gpu.encoder), undefined);
  assert.equal(layer.update({}, 600, 800), false);
  assert.ok(gpu.textures.every(texture => texture.destroys === 1));
});

test('composition crops to the visible viewport without changing photo sample density', t => {
  const gpu = recordingGpu(t);
  const output = createMobilePortraitOutput(gpu.device, 'bgra8unorm', '', null);
  t.after(() => { output.detach(gpu.view); output.dispose(); });
  output.attach(gpu.view, () => {});
  const body = gpu.view.mountPhotoBody(profile, {});
  const face = {width: 512, height: 512, view: {}};
  body.update({}, 600, 800);
  body.setWindow(1100, 1500);
  const result = output.frame(gpu.encoder, gpu.view, face);
  assert.ok(result.pipeline && result.group);
  assert.equal(gpu.canvas.height, 750);
  assert.equal(gpu.canvas.width, 550);
  assert.equal(gpu.uniform(32)[0], 19, 'face origin remains an integer output pixel');
  const composite = gpu.uniform(32), cache = gpu.cache();
  const bodyStartOutput = composite[1] * gpu.canvas.height;
  close(bodyStartOutput, 512 * 5 / 6);
  // A chart-space unit below the neck maps to the same cached-photo texel
  // before and after shortening the cache and presentation canvas.
  close(composite[5] * cache.size[1] / (1024 * gpu.canvas.height / face.width), 800 / 1600);
  const group = result.group;
  assert.equal(output.frame(gpu.encoder, gpu.view, face).group, group);
  body.setWindow(1100, 1700);
  const expanded = output.frame(gpu.encoder, gpu.view, face);
  assert.notEqual(expanded.group, group, 'the replacement texture must be rebound');
  assert.equal(cache.destroys, 1);
});

test('same output size refreshes composite scale after a body resolution change', t => {
  const gpu = recordingGpu(t);
  const output = createMobilePortraitOutput(gpu.device, 'bgra8unorm', '', null);
  t.after(() => { output.detach(gpu.view); output.dispose(); });
  output.attach(gpu.view, () => {});
  const body = gpu.view.mountPhotoBody(profile, {});
  const face = {width: 512, height: 512, view: {}};
  body.update({}, 600, 800);
  body.setWindow(1100, 1500);
  output.frame(gpu.encoder, gpu.view, face);
  const before = gpu.uniform(32), configurationCount = gpu.configurations.length;
  body.update({}, 675, 900);
  output.frame(gpu.encoder, gpu.view, face);
  const after = gpu.uniform(32);
  assert.equal(gpu.configurations.length, configurationCount);
  assert.notEqual(after[5], before[5], 'guard-row rounding changes cacheScale even at the same canvas size');
  close(after[5] * gpu.cache().size[1] / 1500, 900 / 1600);
});

test('an unready or disposed body falls back to the complete face surface', t => {
  const gpu = recordingGpu(t);
  const output = createMobilePortraitOutput(gpu.device, 'bgra8unorm', '', null);
  t.after(() => { output.detach(gpu.view); output.dispose(); });
  output.attach(gpu.view, () => {});
  const body = gpu.view.mountPhotoBody(profile, {});
  const face = {width: 512, height: 512, view: {}};
  body.setWindow(1100, 1500);
  assert.equal(output.frame(gpu.encoder, gpu.view, face).pipeline, undefined);
  assert.deepEqual([gpu.canvas.width, gpu.canvas.height], [512, 512]);
  body.update({}, 600, 800);
  assert.ok(output.frame(gpu.encoder, gpu.view, face).pipeline);
  body.dispose();
  assert.equal(output.frame(gpu.encoder, gpu.view, face).pipeline, undefined);
  assert.deepEqual([gpu.canvas.width, gpu.canvas.height], [512, 512]);
  assert.ok(gpu.canvas.attributes.has('data-mobile-canvas'));
  assert.ok(!gpu.canvas.attributes.has('data-photo-composed'));
});
