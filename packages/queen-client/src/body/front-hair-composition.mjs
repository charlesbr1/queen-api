import { createPortraitProgram } from '../head/stable-appearance/shader-program.mjs';
import { createShoulderLock, deformShoulderLock } from './front-hair-motion.mjs';
import { uploadPortraitColor } from '../head/stable-appearance/makeup-texture.mjs';
import { alignColorPhoto, alignedPhotoUV } from './color-photo.mjs';

const vertex = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec2 texcoord;
uniform vec2 viewport;
uniform float originX;
out vec2 uv;
out vec2 chart;
void main() {
  uv = texcoord;
  chart = position;
  gl_Position = vec4((position + vec2(originX, 0.)) / viewport * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D plate;
uniform bool lockLayer;
uniform vec4 shoulderInner;
uniform vec2 shoulderOuter;
uniform bool shoulderOcclusion;
in vec2 uv;
in vec2 chart;
out vec4 color;
void main() {
  vec4 pixel = texture(plate, uv);
  if (lockLayer) {
    color = pixel * smoothstep(705., 754., chart.y);
  } else {
    // Give the skin a longer overlap with the stationary neck. Hair keeps
    // its own coverage until the shoulder ribbon takes over.
    float neck = smoothstep(270., 335., chart.x) * (1. - smoothstep(510., 580., chart.x));
    float hair = 1. - smoothstep(740., 768., chart.y);
    float alpha = mix(hair, 1. - smoothstep(645., 758., chart.y), neck);
    if (shoulderOcclusion) {
      vec2 inner = shoulderInner.xy, bend = shoulderInner.zw;
      float first = clamp((chart.x - inner.x) / (bend.x - inner.x), 0., 1.);
      float second = clamp((chart.x - bend.x) / (shoulderOuter.x - bend.x), 0., 1.);
      float rim = mix(inner.y, bend.y, first) + (shoulderOuter.y - bend.y) * second;
      float shoulder = smoothstep(inner.x, inner.x + 24., chart.x) *
        smoothstep(rim - 1.5, rim + 4.5, chart.y);
      alpha *= 1. - shoulder;
    }
    color = pixel * alpha;
  }
}`;

const head = new Float32Array([0, 0, 768, 0, 0, 768, 768, 768]);
const headUv = new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
const identity = point => point;

/** Transparent upper portrait for photographed scenes that own their own body.
 * The SDK supplies the head, fitted lock, root projection and shoulder spring.
 * @param {WebGL2RenderingContext} gl
 * @param {{width: number, height: number, originX: number, rearShoulder?: readonly [number, number, number, number, number, number]}} frame
 */
export function createFrontHairComposition(gl, { width, height, originX, rearShoulder }, projectHair, readPose) {
  const program = createPortraitProgram(gl, vertex, fragment, 'Front hair composition');
  const vao = gl.createVertexArray(), positions = gl.createBuffer(), uv = gl.createBuffer(), indices = gl.createBuffer();
  let source, locks = [];
  function clearLocks() {
    for (const { texture } of locks) gl.deleteTexture(texture);
    locks = [];
  }
  function dispose() {
    clearLocks();
    gl.deleteBuffer(positions); gl.deleteBuffer(uv); gl.deleteBuffer(indices);
    gl.deleteVertexArray(vao); gl.deleteProgram(program);
  }
  if (!vao || !positions || !uv || !indices) { dispose(); throw new Error('Front hair composition allocation failed'); }
  const viewport = gl.getUniformLocation(program, 'viewport'), offset = gl.getUniformLocation(program, 'originX');
  const lockLayer = gl.getUniformLocation(program, 'lockLayer');
  const textureUniform = gl.getUniformLocation(program, 'plate');
  const shoulderOcclusion = gl.getUniformLocation(program, 'shoulderOcclusion');
  const shoulderInner = gl.getUniformLocation(program, 'shoulderInner');
  const shoulderOuter = gl.getUniformLocation(program, 'shoulderOuter');
  function update(next) {
    if (source === next) return;
    clearLocks(); source = next;
    const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    try {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      for (const lock of next ?? []) {
        const ribbon = createShoulderLock(lock);
        const {width, height, pixels} = alignColorPhoto(gl, lock);
        ribbon.uv = alignedPhotoUV(ribbon.uv, lock.rect, width, height);
        const texture = gl.createTexture();
        if (!texture) throw new Error('Shoulder lock allocation failed');
        const entry={ texture, ribbon, contact: lock.contact, bytes: 0 };
        locks.push(entry);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
        for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.LINEAR);
        entry.bytes=uploadPortraitColor(gl,texture,()=>
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels),pixels.byteLength);
      }
    } finally {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    }
  }
  function drawGeometry(vertices, texcoords, texture, elements) {
    gl.bindBuffer(gl.ARRAY_BUFFER, positions);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, uv);
    gl.bufferData(gl.ARRAY_BUFFER, texcoords, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (elements) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, elements, gl.DYNAMIC_DRAW);
      gl.drawElements(gl.TRIANGLES, elements.length, gl.UNSIGNED_SHORT, 0);
    } else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  return {
    width, height, portraitSize: 768,
    get gpuTextureBytes() { return locks.reduce((bytes, lock) => bytes + lock.bytes, 0); },
    draw(frame) {
      gl.activeTexture(gl.TEXTURE0);
      update(frame.frontHair);
      gl.useProgram(program); gl.bindVertexArray(vao);
      gl.uniform2f(viewport, width, height); gl.uniform1f(offset, originX);
      gl.uniform1i(textureUniform, 0);
      gl.uniform1i(shoulderOcclusion, rearShoulder ? 1 : 0);
      if (rearShoulder) {
        const [x1, y1, x2, y2, x3, y3] = rearShoulder;
        gl.uniform4f(shoulderInner, x1, y1, x2, y2); gl.uniform2f(shoulderOuter, x3, y3);
      }
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(lockLayer, 0);
      drawGeometry(head, headUv, frame.texture);
      gl.uniform1i(lockLayer, 1);
      const pose = readPose();
      for (const { texture, ribbon, contact } of locks) {
        deformShoulderLock(ribbon, contact, projectHair, identity, frame.time, pose);
        drawGeometry(ribbon.positions, ribbon.uv, texture, ribbon.indices);
      }
      gl.bindVertexArray(null);
    },
    dispose,
  };
}
