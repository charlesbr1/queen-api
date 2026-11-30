const atlasTop = 1024 * 5 / 6;

const shader = `
  struct Fit {
    chart: vec4f,
    lock: vec4f,
    head: vec4f,
    coverage: vec4f,
  }
  @group(0) @binding(0) var fabric: texture_2d<f32>;
  @group(0) @binding(1) var hair: texture_2d<f32>;
  @group(0) @binding(2) var linearSampler: sampler;
  @group(0) @binding(3) var<uniform> fit: Fit;
  @vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  }
  @fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
    let point = (p.xy + fit.chart.xy) * fit.chart.z;
    let uv = vec2f((point.x - fit.lock.x) / fit.lock.z, 1.0 - (point.y - fit.lock.y) / fit.lock.w);
    let inLock = all(uv >= vec2f(0.0)) && all(uv < vec2f(1.0));
    let x = point.x / fit.head.x;
    let y = point.y / fit.head.y;
    let sides = clamp(vec2f(x, 1.0 - x) / .095, vec2f(0.0), vec2f(1.0));
    let upper = 1.0 - clamp((y - .615) / .065, 0.0, 1.0);
    let lower = 1.0 - clamp((y - fit.head.z) / (fit.head.w - fit.head.z), 0.0, 1.0);
    let carried = upper + (1.0 - upper) * min(sides.x, sides.y) * lower;
    let sourceEdges = mix(vec2f(1.0), sides, fit.coverage.xy);
    // The photograph owns the roots. Bring in the separate lock where it
    // leaves the head chart, and keep its full coverage past the shoulder join.
    let desired = min(sourceEdges.x, sourceEdges.y);
    let missing = max(0.0, desired - carried) * smoothstep(fit.lock.y, fit.head.x, point.y);
    if (fit.coverage.z > 0.0) {
      if (!inLock) { return vec4f(0.0); }
      if (missing <= 0.0) { return vec4f(0.0); }
      let lock = textureSampleLevel(hair, linearSampler, uv, 0.0);
      // Restore the missing coverage after source-over blending.
      return lock * (missing / (1.0 - carried * lock.a));
    }
    let cloth = textureLoad(fabric, vec2i(p.xy), 0);
    if (cloth.a == 0.0 || !inLock) { return cloth; }
    let lock = textureSampleLevel(hair, linearSampler, uv, 0.0) * carried;
    // Restore the roots already in the portrait. The separate continuation
    // is composited above the fabric at its own resolution.
    return vec4f(cloth.rgb * (1.0 - lock.a) + lock.rgb * cloth.a, cloth.a);
  }
`;

export function createMobileFrontHairOutput(device, format, configureCanvas, drawable, repeat) {
  const observers = new Map();
  let owner, continuation, wardrobe, pipeline, sampler;

  function release(surface) {
    if (!surface) return;
    surface.target.hidden = true;
    surface.context.unconfigure();
    surface.uniform.destroy();
    surface.fabric?.destroy();
    surface.clippedSource?.style.removeProperty('clip-path');
    surface.composite?.removeAttribute('data-wardrobe-band-ready');
  }

  function surfaceFor(target, width, height) {
    const context = target.getContext('webgpu');
    if (!context) return;
    target.width = width;
    target.height = height;
    configureCanvas(context, target);
    const uniform = device.createBuffer({size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
    if (!pipeline) {
      const module = device.createShaderModule({label: 'Queens foreground hair', code: shader});
      pipeline = device.createRenderPipeline({label: 'Queens foreground hair', layout: 'auto',
        vertex: {module, entryPoint: 'vertex'}, fragment: {module, entryPoint: 'fragment', targets: [{format}]}});
      sampler = device.createSampler({minFilter: 'linear', magFilter: 'linear'});
    }
    return {target, context, uniform};
  }

  function draw(encoder, surface, frame, chart, fadeStart, capture, continuation = false) {
    const {plate, size, clippedLeft, clippedRight, revision} = frame;
    if (surface.plate !== plate || surface.fadeStart !== fadeStart) {
      const fadeEnd = fadeStart > .95 ? 1 : .995;
      device.queue.writeBuffer(surface.uniform, 0, new Float32Array([
        ...chart, 0, ...plate.rect, ...size, fadeStart, fadeEnd, Number(clippedLeft), Number(clippedRight), Number(continuation), 0,
      ]));
      surface.group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [
        {binding: 0, resource: surface.fabricView ?? plate.texture.view},
        {binding: 1, resource: plate.texture.view},
        {binding: 2, resource: sampler},
        {binding: 3, resource: {buffer: surface.uniform}},
      ]});
    } else if (surface.revision === revision && !surface.target.hidden && !capture && !repeat?.matches) return;
    Object.assign(surface, {plate, fadeStart, revision});
    surface.target.hidden = false;
    const pass = encoder.beginRenderPass({colorAttachments: [
      {view: drawable(surface.context, surface.target), loadOp: 'clear', storeOp: 'store'},
    ]});
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, surface.group);
    pass.draw(3);
    pass.end();
  }

  function presentContinuation(encoder, presentation, output, frame, capture) {
    const [left, top, width, height] = frame.plate.rect;
    const [chartWidth] = frame.size;
    const {target, fadeStart} = output;
    // Keep the posed tip in front of every garment, including a newly fitted
    // top and any translucent veil layered over it.
    const stage = presentation.parentElement;
    if (stage.lastElementChild !== target) stage.append(target);
    if (continuation?.target !== target || target.height !== height || target.width !== width) {
      release(continuation);
      continuation = surfaceFor(target, width, height);
    }
    if (continuation && continuation.plate !== frame.plate) {
      target.style.setProperty('--front-hair-width', width / chartWidth);
      target.style.setProperty('--front-hair-left', `${100 * (left - chartWidth / 2) / width}%`);
      target.style.setProperty('--front-hair-offset', `${100 * top / height}%`);
    }
    if (continuation) draw(encoder, continuation, frame, [left, top, 1], fadeStart, capture, true);
  }

  function presentWardrobe(encoder, layer, frame, bottom, capture) {
    const chartScale = frame.size[0] / 1024;
    const bandHeight = layer && Math.min(layer.height, Math.round(bottom / chartScale - atlasTop));
    if (!layer || bandHeight <= 0) {
      release(wardrobe);
      wardrobe = undefined;
      return;
    }
    const {width, height, target, inputs, composite} = layer;
    const [source] = inputs;
    if (wardrobe?.target !== target || target.height !== bandHeight || target.width !== width) {
      release(wardrobe);
      wardrobe = surfaceFor(target, width, bandHeight);
      if (!wardrobe) return;
      target.style.setProperty('--body-atlas-y', `${100 * atlasTop / bandHeight}%`);
      const size = [width, bandHeight];
      const fabric = device.createTexture({label: 'Queens wardrobe band', size, format: 'rgba8unorm',
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT});
      wardrobe.fabric = fabric;
      wardrobe.fabricView = fabric.createView();
      let band = source;
      if (composite || source.width !== width || source.height !== height) {
        band = document.createElement('canvas');
        [band.width, band.height] = size;
        const ctx = band.getContext('2d');
        for (const input of inputs) {
          // Corsets and their shadows use smaller canvases than the fitted tops.
          // Place all of them in the body atlas before sampling the posed lock.
          ctx.globalAlpha = Number(getComputedStyle(input).opacity);
          ctx.drawImage(input, 0, 0, width, height);
        }
      }
      if (composite) {
        wardrobe.composite = composite;
        composite.style.setProperty('--wardrobe-band-height', `${100 * bandHeight / height}%`);
      } else wardrobe.clippedSource = source;
      device.queue.copyExternalImageToTexture({source: band}, {texture: fabric, premultipliedAlpha: true}, size);
    }
    draw(encoder, wardrobe, frame, [(1024 - width) / 2, atlasTop, chartScale], layer.fadeStart, capture);
    wardrobe.clippedSource?.style.setProperty('clip-path', `inset(${100 * bandHeight / height}% 0 0)`);
    wardrobe.composite?.setAttribute('data-wardrobe-band-ready', '');
  }

  function clear() {
    release(continuation);
    release(wardrobe);
    owner = continuation = wardrobe = undefined;
  }

  return {
    attach(view, request) {
      const stage = view.parentElement;
      if (!stage) return;
      let hair = view.frontHairContinuation, outfit = view.wardrobeFrontLocks;
      // Wardrobe swaps also need a fresh composition when motion is paused.
      const observer = new MutationObserver(() => {
        const nextHair = view.frontHairContinuation, nextOutfit = view.wardrobeFrontLocks;
        if (hair === nextHair && outfit === nextOutfit) return;
        hair = nextHair;
        outfit = nextOutfit;
        request();
      });
      observer.observe(stage, {childList: true});
      if (stage.parentElement) {
        observer.observe(stage.parentElement, {attributes: true, attributeFilter: ['data-body-plate', 'data-mobile-composite']});
      }
      observers.set(view, observer);
    },
    present(encoder, view, frame, capture) {
      if (owner && owner !== view) clear();
      const output = view.frontHairContinuation;
      if (!output || !frame) {
        if (owner === view) clear();
        return;
      }
      owner = view;
      const [, top, , height] = frame.plate.rect;
      const bottom = top + height;
      presentContinuation(encoder, view.queenPresentation, output, frame, capture);
      presentWardrobe(encoder, view.wardrobeFrontLocks, frame, bottom, capture);
    },
    detach(view) {
      observers.get(view)?.disconnect();
      observers.delete(view);
      if (owner === view) clear();
    },
    dispose() {
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
      clear();
    },
  };
}
