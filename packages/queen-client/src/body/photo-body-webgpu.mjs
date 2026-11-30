import {cameraFor, createPhotoBodyMesh, prepareBodyMotion} from './photo-body-motion.mjs';

const format = 'rgba8unorm';
const overlapEnd = 224;
const neckExtent = [1, 1, 208, 208, 145, 145];
const blend = {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'};

const shader = `
struct BodyUniforms {
  chart: vec4f,
  camera: vec4f,
  motion: array<vec4f, 5>,
  arms: array<vec4f, 24>,
  hands: array<vec4f, 4>,
}
@group(0) @binding(0) var<uniform> body: BodyUniforms;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var photoSampler: sampler;

struct Vertex {
  @location(0) point: vec2f,
  @location(1) uv: vec2f,
  @location(2) ribs: vec4f,
  @location(3) support: vec4f,
  @location(4) trunk: vec4f,
  @location(5) chest: f32,
  @location(6) surface: vec3f,
  @location(7) joints: vec3f,
}
struct Fragment {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

fn rotatePoint(p: vec3f, offset: u32, weight: f32) -> vec3f {
  let h = vec4f(p, 1.0);
  let rotated = vec3f(dot(body.arms[offset], h), dot(body.arms[offset + 1u], h), dot(body.arms[offset + 2u], h));
  return p + weight * (rotated - p);
}

fn armPosition(v: Vertex, side: u32) -> vec2f {
  let weight = v.joints.z;
  var arm = v.point;
  if (weight < 1.0) {
    let first = 12u * side;
    var p = v.surface;
    if (weight > 0.0) { p = rotatePoint(p, first, weight); }
    if (v.joints.y > 0.0) { p = rotatePoint(p, first + 3u, v.joints.y); }
    if (v.joints.x > 0.0) { p = rotatePoint(p, first + 6u, v.joints.x); }
    p = rotatePoint(p, first + 9u, 1.0);
    arm = body.camera.xy + (p.xy - body.camera.xy) * (body.camera.z / (body.camera.z - p.z));
  }
  if (weight > 0.0) {
    let hand = body.hands[2u * side];
    let axes = body.hands[2u * side + 1u];
    let fromWrist = v.point - hand.xy;
    let projected = hand.zw + vec2f(dot(axes.xy, fromWrist), dot(axes.zw, fromWrist));
    arm += weight * (projected - arm);
  }
  return arm;
}

@vertex fn vertex(v: Vertex) -> Fragment {
  let motion = body.motion;
  let side = select(1u, 0u, v.ribs.x > v.ribs.y);
  let weight = v.ribs[side];
  let elbow = v.trunk.z * motion[1][side + 2u];
  var point = v.point + vec2f(select(elbow, -elbow, side == 0u), -.19 * elbow);
  if (v.support.y != 0.0) {
    let towardLeg = select(min(0.0, motion[0].z), max(0.0, motion[0].z), side == 0u);
    var displacement = vec2f(1.65 * v.ribs.z * motion[0].x + v.support.x * motion[0].y - v.trunk.w * towardLeg,
      (1.65 * v.ribs.w - 2.2 * weight) * motion[0].x + v.trunk.y * motion[2].w);
    displacement += v.trunk.x * motion[0].zw;
    let liftBlend = smoothstep(-132.0, 132.0, v.point.x - body.camera.w);
    let shrug = mix(motion[1].x, motion[1].y, liftBlend);
    displacement += v.support.zw * shrug;
    displacement.y -= v.chest * mix(motion[4].x, motion[4].y, liftBlend);
    if (weight != 0.0 && (u32(motion[3].w) & (1u << side)) != 0u) {
      displacement += weight * (armPosition(v, side) - v.point);
    }
    if (v.point.y < 145.0) {
      let across = v.point.x - body.camera.w;
      let neckWeight = (1.0 - smoothstep(49.0, 145.0, v.point.y))
        * (1.0 - smoothstep(126.0, 208.0, abs(across)));
      let neck = vec3f(1.0, across, v.point.y);
      displacement = displacement * (1.0 - motion[4].z * neckWeight)
        + neckWeight * vec2f(dot(motion[2].xyz, neck), dot(motion[3].xyz, neck));
    }
    point += v.support.y * displacement;
  }
  let p = (point + vec2f(body.chart.z, 0.0)) / body.chart.xy * vec2f(1.0, body.chart.w);
  return Fragment(vec4f(2.0 * p.x - 1.0, 1.0 - 2.0 * p.y, 0.0, 1.0), v.uv);
}

@fragment fn fragment(v: Fragment) -> @location(0) vec4f {
  return textureSample(photo, photoSampler, v.uv);
}

@vertex fn clearVertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn clearFragment() -> @location(0) vec4f { return vec4f(0.0); }
`;

export function createPhotoBodyGpuPipelines(device) {
  const module = device.createShaderModule({label: 'Queens photo body', code: shader});
  const attributes = ['float32x2', 'float32x2', 'float32x4', 'float32x4', 'float32x4', 'float32', 'float32x3', 'float32x3'];
  const offsets = [0, 8, 16, 32, 48, 64, 68, 80];
  const paint = device.createRenderPipeline({label: 'Queens body mesh', layout: 'auto',
    vertex: {module, entryPoint: 'vertex', buffers: [{arrayStride: 92,
      attributes: attributes.map((format, shaderLocation) => ({format, shaderLocation, offset: offsets[shaderLocation]}))}]},
    fragment: {module, entryPoint: 'fragment', targets: [{format, blend: {color: blend, alpha: blend}}]}});
  const clear = device.createRenderPipeline({label: 'Queens neck cache clear', layout: 'auto',
    vertex: {module, entryPoint: 'clearVertex'}, fragment: {module, entryPoint: 'clearFragment', targets: [{format}]}});
  return {paint, clear, sampler: device.createSampler({magFilter: 'linear', minFilter: 'linear'})};
}

function writePose(profile, pose, output) {
  const {arms, amount, sway, lift, chestLift, elbowOffset, trunk, anchorNeck} = prepareBodyMotion(profile, pose);
  output.fill(0, 8);
  output.set([amount, sway, trunk[0], trunk[1], ...lift, ...elbowOffset, 0, 0, 0, trunk[2],
    0, 0, 0, Number(!!arms[0]) + 2 * Number(!!arms[1]), ...chestLift, Number(anchorNeck), 0], 8);
  for (let side = 0; side < 2; side++) {
    const arm = arms[side];
    if (!arm) continue;
    const offset = 28 + 48 * side;
    output.set(arm.wrist, offset);
    output.set(arm.roll, offset + 12);
    output.set(arm.elbow, offset + 24);
    output.set(arm.shoulder, offset + 36);
    const {wrist, x, y, xx, xy, yx, yy} = arm.hand;
    output.set([...wrist, x, y, xx, xy, yx, yy], 124 + 8 * side);
  }
}

function packVertices(mesh) {
  const count = mesh.vertices.length / 2;
  const vertices = new Float32Array(23 * count);
  for (let index = 0; index < count; index++) {
    const to = 23 * index;
    vertices.set(mesh.vertices.subarray(index * 2, index * 2 + 2), to);
    vertices.set(mesh.coordinates.subarray(index * 2, index * 2 + 2), to + 2);
    vertices.set(mesh.weights.subarray(index * 13, index * 13 + 13), to + 4);
    vertices.set(mesh.surface.subarray(index * 3, index * 3 + 3), to + 17);
    vertices.set(mesh.joints.subarray(index * 3, index * 3 + 3), to + 20);
  }
  return vertices;
}

/** This layer owns textures and buffers on the portrait device, without a canvas or queue submission. */
export function createPhotoBodyGpuLayer(device, pipelines, profile, photo, {overscan = 0, additionalMobility} = {}) {
  const [width, height] = profile.size;
  const chartWidth = width + 2 * overscan;
  const mesh = createPhotoBodyMesh(profile, additionalMobility);
  const resources = [];
  const stats = {bodyDraws: 0, neckDraws: 0};
  let cache, cacheView, cacheWidth = 0, cacheHeight = 0, widthRequested, heightRequested, dirty = true, disposed = false;
  let next = new Float32Array(140), previous = new Float32Array(140);
  const neck = new Float32Array(6), nextNeck = new Float32Array(6);
  const partialIndexCount = mesh.columns * 6 * Math.min(mesh.rows, Math.ceil(overlapEnd * mesh.rows / height) + 1);
  const camera = cameraFor(profile);
  next.set([chartWidth, height, overscan, 1, ...camera.center, camera.distance, profile.center]);
  previous.set(next);

  function dispose() {
    if (disposed) return;
    disposed = true;
    cache?.destroy();
    for (const resource of resources) resource.destroy();
  }
  function upload(data, usage) {
    const buffer = device.createBuffer({size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST});
    resources.push(buffer);
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  try {
    const vertex = upload(packVertices(mesh), GPUBufferUsage.VERTEX);
    const index = upload(mesh.indices, GPUBufferUsage.INDEX);
    const uniform = upload(next, GPUBufferUsage.UNIFORM);
    const atlas = device.createTexture({label: 'Queens body photograph', size: [width, height], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT});
    resources.push(atlas);
    device.queue.copyExternalImageToTexture({source: photo}, {texture: atlas, premultipliedAlpha: true}, [width, height]);
    const group = device.createBindGroup({layout: pipelines.paint.getBindGroupLayout(0), entries: [
      {binding: 0, resource: {buffer: uniform}}, {binding: 1, resource: atlas.createView()}, {binding: 2, resource: pipelines.sampler},
    ]});
    return {
      chartWidth, chartHeight: height, stats,
      get cacheScale() { return heightRequested / cacheHeight; },
      setMobility(mask) {
        if (disposed) return;
        device.queue.writeBuffer(vertex, 0, packVertices(createPhotoBodyMesh(profile, mask)));
        dirty = true;
      },
      update(pose, pixelWidth, pixelHeight) {
        if (disposed) return false;
        const resized = pixelWidth !== widthRequested || pixelHeight !== heightRequested;
        widthRequested = pixelWidth;
        heightRequested = pixelHeight;
        writePose(profile, pose, next);
        // The prior packet retains only the torso, arm and breath parameters.
        if (resized || next.some((value, i) => value !== previous[i])) {
          [next, previous] = [previous, next];
          dirty = true;
        }
        return dirty;
      },
      prepare(encoder, projection, visibleFraction = 1) {
        if (disposed || !widthRequested || !heightRequested) return undefined;
        // Keep the original texel density and the next row needed by linear filtering.
        const visibleHeight = Math.max(1, Math.min(heightRequested, Math.ceil(visibleFraction * heightRequested + .5)));
        if (cacheWidth !== widthRequested || cacheHeight !== visibleHeight) {
          const replacement = device.createTexture({label: 'Queens cached body', size: [widthRequested, visibleHeight], format,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT});
          cache?.destroy();
          cache = replacement;
          cacheView = replacement.createView();
          cacheWidth = widthRequested;
          cacheHeight = visibleHeight;
          dirty = true;
        }
        let neckDistance = 0;
        for (let i = 0; i < 6; i++) {
          nextNeck[i] = Math.max(i < 2 ? -18 : -.12, Math.min(i < 2 ? 18 : .12, projection?.[i] ?? 0));
          neckDistance += Math.abs(nextNeck[i] - neck[i]) * neckExtent[i];
        }
        if (!dirty && neckDistance * cacheWidth / chartWidth < .18) return cacheView;
        neck.set(nextNeck);
        next.set(previous);
        next[3] = heightRequested / cacheHeight;
        next[16] = neck[0]; next[17] = neck[2]; next[18] = neck[4];
        next[20] = neck[1]; next[21] = neck[3]; next[22] = neck[5];
        device.queue.writeBuffer(uniform, 0, next);
        next[3] = 1;
        const full = dirty;
        const pass = encoder.beginRenderPass({colorAttachments: [{view: cacheView, loadOp: full ? 'clear' : 'load', storeOp: 'store'}]});
        if (!full) {
          const band = Math.min(cacheHeight, Math.ceil(overlapEnd * heightRequested / height));
          pass.setScissorRect(0, 0, cacheWidth, band);
          pass.setPipeline(pipelines.clear);
          pass.draw(3);
        }
        pass.setPipeline(pipelines.paint);
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, vertex);
        pass.setIndexBuffer(index, 'uint16');
        pass.drawIndexed(full ? mesh.indices.length : partialIndexCount);
        pass.end();
        if (full) stats.bodyDraws++;
        else stats.neckDraws++;
        dirty = false;
        return cacheView;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
