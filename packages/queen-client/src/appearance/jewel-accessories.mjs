import {createPortraitProgram} from '../head/stable-appearance/shader-program.mjs';
import {jewelSurface} from './jewel-materials.mjs';
import {paintOrnament} from './jewel-ornaments.mjs';

const patchSize = 96;
const center = patchSize / 2;
const rad = Math.PI / 180;

const vertex = `#version 300 es
uniform vec2 origin, viewport;
out vec2 uv;
out vec2 headUV;
void main() {
  uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 p = origin + uv * ${patchSize}.;
  headUV = vec2(p.x / viewport.x, 1. - p.y / viewport.x);
  gl_Position = vec4(p.x / viewport.x * 2. - 1., 1. - p.y / viewport.y * 2., 0., 1.);
}`;
const fragment = `#version 300 es
precision mediump float;
uniform sampler2D stamp, portrait;
uniform bool rearHair;
in vec2 uv;
in vec2 headUV;
out vec4 color;
void main() {
  color = texture(stamp, uv);
  if (rearHair && color.a > .001) {
    // The fitted rear mount sits on dark hair. Keep the foreground skin and
    // the antialiased edge of the bun when the cheek crosses the accessory.
    vec4 head = texture(portrait, headUV);
    float light = dot(head.rgb, vec3(.213, .715, .072)) / max(head.a, .001);
    color *= head.a * (1. - smoothstep(.25, .43, light));
  }
}`;

function projectStamp(item, [x, y], projectHair) {
  const point = (dx, dy) => projectHair([(x + dx) / 768, (y + dy) / 768], item.hairLayer ?? 'front')
    .map(v => v * 768);
  const [px, py] = point(0, 0);
  const origin = [Math.round(px) - center, Math.round(py) - center];
  const [hx, hy] = point(8, 0), [vx, vy] = point(0, 8);
  return {origin, transform: [(hx - px) / 8, (hy - py) / 8, (vx - px) / 8, (vy - py) / 8,
    px - origin[0], py - origin[1]]};
}

function paintStamp(ctx, item, transform, angle, surface) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, patchSize, patchSize);
  ctx.setTransform(...transform);
  ctx.rotate(angle * rad);
  ctx.shadowColor = 'rgba(22, 13, 10, 0.6)';
  ctx.shadowBlur = 1.7;
  ctx.shadowOffsetY = 1.4;
  paintOrnament(ctx, item.ornament, .3, .85, ...item.size, item.metal, undefined, true);
  ctx.shadowColor = 'transparent';
  paintOrnament(ctx, item.ornament, 0, 0, ...item.size, item.metal, item.accent, false, 0, surface);
}

/** Draw a calibrated hair jewel over a body composition without a new full-frame target. */
export function withHairJewel(factory, {select, projectHair, readPose, onMaterialReady}) {
  return gl => {
    const base = factory(gl);
    let raster;
    function dispose() {
      if (raster) {
        gl.deleteTexture(raster.texture);
        gl.deleteProgram(raster.program);
        gl.deleteVertexArray(raster.vao);
        raster = undefined;
      }
      base.dispose();
    }
    return {
      width: base.width, height: base.height, portraitSize: base.portraitSize,
      get gpuTextureBytes() { return (base.gpuTextureBytes ?? 0) + (raster ? patchSize ** 2 * 4 : 0); },
      draw(frame) {
        base.draw(frame);
        const selected = select();
        if (!selected) return;
        const [item, anchor] = selected;
        const {origin, transform} = projectStamp(item, anchor, projectHair);
        const surface = jewelSurface(item, readPose(), onMaterialReady);
        const previousUnit = gl.getParameter(gl.ACTIVE_TEXTURE);
        const previousProgram = gl.getParameter(gl.CURRENT_PROGRAM);
        const previousVAO = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
        const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
        const blend = gl.isEnabled(gl.BLEND);
        const factors = [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA]
          .map(parameter => gl.getParameter(parameter));
        gl.activeTexture(gl.TEXTURE1);
        const previousPortrait = gl.getParameter(gl.TEXTURE_BINDING_2D);
        gl.bindTexture(gl.TEXTURE_2D, frame.texture);
        gl.activeTexture(gl.TEXTURE0);
        const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
        try {
          if (!raster) {
            const canvas = new OffscreenCanvas(patchSize, patchSize);
            const program = createPortraitProgram(gl, vertex, fragment, 'Jewelry accessories');
            const texture = gl.createTexture(), vao = gl.createVertexArray();
            if (!texture || !vao) {
              gl.deleteTexture(texture);
              gl.deleteProgram(program);
              gl.deleteVertexArray(vao);
              throw new Error('Jewelry accessory allocation failed');
            }
            raster = {canvas, program, texture, vao, ctx: canvas.getContext('2d'),
              origin: gl.getUniformLocation(program, 'origin'),
              viewport: gl.getUniformLocation(program, 'viewport'),
              portrait: gl.getUniformLocation(program, 'portrait'),
              rearHair: gl.getUniformLocation(program, 'rearHair')};
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, patchSize, patchSize);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          }
          gl.useProgram(raster.program);
          gl.bindVertexArray(raster.vao);
          gl.bindTexture(gl.TEXTURE_2D, raster.texture);
          gl.uniform2f(raster.viewport, base.width, base.height);
          gl.uniform1i(raster.portrait, 1);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
          const cached = raster.stamp;
          if (cached?.item !== item || cached.angle !== anchor[2] || cached.tile !== surface.tile ||
              cached.lightX !== surface.lightX || cached.lightY !== surface.lightY ||
              transform.some((value, i) => value !== cached.transform[i])) {
            paintStamp(raster.ctx, item, transform, anchor[2], surface);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, raster.canvas);
            raster.stamp = {item, angle: anchor[2], tile: surface.tile, lightX: surface.lightX,
              lightY: surface.lightY, transform};
          }
          gl.uniform2f(raster.origin, ...origin);
          gl.uniform1i(raster.rearHair, item.hairLayer === 'rear');
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } finally {
          gl.blendFuncSeparate(...factors);
          if (!blend) gl.disable(gl.BLEND);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
          gl.bindTexture(gl.TEXTURE_2D, previousTexture);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, previousPortrait);
          gl.activeTexture(previousUnit);
          gl.bindVertexArray(previousVAO);
          gl.useProgram(previousProgram);
        }
      },
      dispose,
    };
  };
}
