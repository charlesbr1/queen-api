import {createPhotoBodyGpuLayer, createPhotoBodyGpuPipelines} from '../../body/photo-body-webgpu.mjs';

const chartSize = 1024;
const bodyStart = chartSize * 5 / 6;

export function createMobilePortraitOutput(device, format, lightSource, lightBuffer) {
  const canvas = document.createElement('canvas');
  canvas.className = 'salon-avatar-presentation';
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('webgpu');
  if (!context) throw Error('Surface WebGPU indisponible');
  const layers = new WeakMap();
  const uniform = device.createBuffer({size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
  const values = new Float32Array(8);
  const sampler = device.createSampler({magFilter: 'linear', minFilter: 'linear'});
  let layerPipelines, groups, pipeline, currentView, currentLayer, textureView, faceWidth, cacheScale, configured = false;

  function compositionPipeline() {
    const module = device.createShaderModule({label: 'Queens mobile composition', code: `
      ${lightSource}
      struct Composite { head: vec4f, photoScale: vec4f }
      @group(0) @binding(0) var face: texture_2d<f32>;
      @group(0) @binding(1) var photoBody: texture_2d<f32>;
      @group(0) @binding(2) var atlasSampler: sampler;
      @group(0) @binding(3) var<uniform> frame: Composite;
      ${lightBuffer ? '@group(0) @binding(4) var<uniform> light: vec4f;' : ''}
      struct Varying { @builtin(position) position: vec4f, @location(0) uv: vec2f }
      @vertex fn vertex(@builtin(vertex_index) i: u32) -> Varying {
        let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
        return Varying(vec4f(2.0 * p.x - 1.0, 1.0 - 2.0 * p.y, 0.0, 1.0), p);
      }
      @fragment fn fragment(v: Varying) -> @location(0) vec4f {
        var body = vec4f(0.0);
        if (v.uv.y >= frame.head.y) {
          let uv = vec2f(.5 + (v.uv.x - .5) * frame.photoScale.x, (v.uv.y - frame.head.y) * frame.photoScale.y);
          body = textureSampleLevel(photoBody, atlasSampler, uv, 0.0);
        }
        let pixel = vec2i(v.position.xy) - vec2i(i32(frame.head.x), 0);
        let size = vec2i(textureDimensions(face));
        if (pixel.x < 0 || pixel.x >= size.x || pixel.y >= size.y) { return body; }
        let uv = (vec2f(pixel) + .5) / vec2f(size);
        var head = textureLoad(face, vec2i(pixel.x, size.y - 1 - pixel.y), 0);
        ${lightBuffer ? 'head = applyPoseLight(head, uv, light.xyz);' : ''}
        // Match the existing photographic head mask in its own chart coordinates.
        let upper = 1.0 - clamp((uv.y - .615) / .065, 0.0, 1.0);
        let side = clamp(min(uv.x, 1.0 - uv.x) / .095, 0.0, 1.0);
        let lower = 1.0 - clamp((uv.y - frame.head.z) / (frame.head.w - frame.head.z), 0.0, 1.0);
        head *= upper + (1.0 - upper) * side * lower;
        return head + body * (1.0 - head.a);
      }`,
    });
    return device.createRenderPipeline({label: 'Queens face + body presentation', layout: 'auto',
      vertex: {module, entryPoint: 'vertex'}, fragment: {module, entryPoint: 'fragment', targets: [{format}]}});
  }

  function configure(view, layer, face, pixelHeight) {
    const width = layer ? Math.max(chartSize, Math.min(layer.chartWidth, layer.windowWidth)) : chartSize;
    // Center the face on whole output pixels so the added canvas width never softens it.
    const margin = Math.round(face.width * (width - chartSize) / (2 * chartSize));
    const pixelWidth = face.width + 2 * margin;
    const resized = canvas.width !== pixelWidth || canvas.height !== pixelHeight;
    if (!configured || resized) {
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      context.configure({device, format, alphaMode: 'premultiplied'});
      configured = true;
    }
    if (resized || currentView !== view || currentLayer !== layer || faceWidth !== face.width || cacheScale !== layer?.cacheScale) {
      canvas.style.setProperty('--avatar-presentation-ratio', pixelWidth / face.width);
      canvas.toggleAttribute('data-mobile-canvas', !layer);
      canvas.toggleAttribute('data-photo-composed', Boolean(layer));
      if (currentView !== view || currentLayer !== layer) groups = new WeakMap();
      currentView = view;
      currentLayer = layer;
      faceWidth = face.width;
      cacheScale = layer?.cacheScale;
      if (layer) {
        const vesper = view.id === 'portrait';
        const outputWidth = chartSize * pixelWidth / face.width;
        const outputHeight = chartSize * pixelHeight / face.width;
        values.set([margin, bodyStart / outputHeight, vesper ? .97 : .92, vesper ? 1 : .995,
          outputWidth / layer.chartWidth, outputHeight / layer.chartHeight * cacheScale, 0, 0]);
        device.queue.writeBuffer(uniform, 0, values);
      }
    }
    // Wardrobe replacements are inserted after the logical view.
    if (view.nextElementSibling !== canvas) view.after(canvas);
  }

  return {
    context,
    attach(view, request) {
      view.queenPresentation = canvas;
      view.setAttribute('data-photo-logical-view', '');
      view.mountPhotoBody = (profile, source, options) => {
        layerPipelines ??= createPhotoBodyGpuPipelines(device);
        const body = createPhotoBodyGpuLayer(device, layerPipelines, profile, source, options);
        body.windowWidth = body.windowHeight = Infinity;
        const previous = layers.get(view);
        layers.set(view, body);
        previous?.dispose();
        return {
          update(pose, width, height) {
            if (body.update(pose, width, height)) request();
          },
          setWindow(width, height) {
            if (body.windowWidth === width && body.windowHeight === height) return;
            body.windowWidth = width;
            body.windowHeight = height;
            request();
          },
          setMobility(mask) {
            body.setMobility(mask);
            request();
          },
          dispose() {
            if (layers.get(view) === body) {
              layers.delete(view);
              request();
            }
            body.dispose();
          },
        };
      };
    },
    frame(encoder, view, face) {
      const layer = layers.get(view);
      const pixelHeight = layer ? Math.max(face.height,
        Math.round(face.width * Math.min(bodyStart + layer.chartHeight, layer.windowHeight) / chartSize)) : face.height;
      const bodyTexture = layer?.prepare(encoder, view.readPhotoBodyNeck?.(),
        (chartSize * pixelHeight / face.width - bodyStart) / layer.chartHeight);
      configure(view, bodyTexture ? layer : undefined, face, bodyTexture ? pixelHeight : face.height);
      const target = context.getCurrentTexture().createView();
      if (!bodyTexture) return {target};
      if (textureView !== bodyTexture) {
        groups = new WeakMap();
        textureView = bodyTexture;
      }
      pipeline ??= compositionPipeline();
      let group = groups.get(face.view);
      if (!group) {
        group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [
          {binding: 0, resource: face.view}, {binding: 1, resource: bodyTexture}, {binding: 2, resource: sampler},
          {binding: 3, resource: {buffer: uniform}}, ...(lightBuffer ? [{binding: 4, resource: {buffer: lightBuffer}}] : []),
        ]});
        groups.set(face.view, group);
      }
      return {target, pipeline, group};
    },
    detach(view) {
      layers.get(view)?.dispose();
      layers.delete(view);
      delete view.mountPhotoBody;
      delete view.queenPresentation;
      delete view.readPhotoBodyNeck;
      delete view.capturePhotoPresentation;
      view.removeAttribute('data-photo-logical-view');
      if (currentView === view) {
        currentView = currentLayer = groups = textureView = undefined;
        context.unconfigure();
        configured = false;
        canvas.remove();
        canvas.width = canvas.height = 1;
      }
    },
    dispose() {
      context.unconfigure();
      canvas.remove();
      uniform.destroy();
    },
  };
}
