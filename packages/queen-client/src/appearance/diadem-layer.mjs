import {createPortraitProgram} from '../head/stable-appearance/shader-program.mjs';
import {uploadPortraitColor} from '../head/stable-appearance/makeup-texture.mjs';

// Keep the raster bounds and coverage ramps in sync for the partial passes.
const coverageBounds = `
const float returnFeather=.006;
const float templeTop=.72;
const float shadowTop=.65;
const float shadowBottom=.93;`;

const vertexSource = `#version 300 es
layout(location=0) in vec2 uv;
uniform vec2 anchor;
uniform vec2 size;
uniform vec2 viewport;
uniform mat3 rotation;
uniform vec2 depth;
uniform vec3 fit;
uniform vec4 templeShift;
uniform vec2 returnLine;
uniform mediump int pass;
uniform float opacity;
out vec2 texel;
${coverageBounds}
void main(){
  texel=uv;
  if(pass==0) texel.y=mix(clamp(returnLine.y-returnFeather,0.,templeTop),1.,uv.y);
  if(pass==1) texel.y=mix(shadowTop,shadowBottom,uv.y);
  float side=uv.x*2.0-1.0;
  float distanceFromCenter=abs(side);
  float z=-depth.x*side*side;
  if(pass==0) z-=depth.y*smoothstep(.025,.28,min(uv.x,1.0-uv.x));
  vec2 local=(texel-vec2(.5,fit.x))*size;
  local.y+=fit.y*distanceFromCenter*distanceFromCenter*distanceFromCenter;
  // Pin the stone and the band's two ends to the same chart as the photo.
  // Blend only the projection residual so the band still turns as a rigid arc.
  float contact=smoothstep(0.,fit.z,distanceFromCenter);
  vec2 correction=side<0. ? templeShift.xy : templeShift.zw;
  vec2 point=anchor+(rotation*vec3(local,z)).xy+contact*correction;
  if(pass==1) point+=vec2(.7,3.);
  gl_Position=vec4(point/viewport*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
}`;

const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D jewel;
uniform vec3 returnSpan;
uniform vec2 returnLine;
uniform mat3 rotation;
uniform vec2 size;
uniform vec2 depth;
uniform mediump int pass;
uniform float opacity;
in vec2 texel;
out vec4 pixel;
${coverageBounds}

float luminance(vec4 color){
  return dot(color.rgb,vec3(.2126,.7152,.0722))/max(color.a,.001);
}
vec3 studioReflection(vec4 gold){
  vec3 color=gold.rgb/gold.a;
  float brightest=max(color.r,max(color.g,color.b));
  float chroma=brightest-min(color.r,min(color.g,color.b));
  float gem=smoothstep(.48,.78,brightest)*(1.-smoothstep(.06,.29,chroma));
  vec4 l=textureOffset(jewel,texel,ivec2(-1,0)), r=textureOffset(jewel,texel,ivec2(1,0));
  vec4 t=textureOffset(jewel,texel,ivec2(0,-1)), b=textureOffset(jewel,texel,ivec2(0,1));
  // Small changes in the pictured engraving break up the broad band reflection.
  // Alpha edges are coverage, so they do not contribute to the surface normal.
  vec2 detail=vec2(luminance(l)-luminance(r),luminance(t)-luminance(b));
  detail*=smoothstep(.62,.94,vec2(min(l.a,r.a),min(t.a,b.a)));
  vec3 normal=normalize(vec3(4.*depth.x/size.x*(texel.x*2.-1.)+detail.x*.38,
    -.16+detail.y*.46,1.));
  vec3 turned=rotation*normal;
  const vec3 halfKey=vec3(-.211,-.273,.939);
  float sharpness=mix(13.,45.,gem);
  float specular=pow(max(0.,dot(turned,halfKey)),sharpness)-
    pow(max(0.,dot(normal,halfKey)),sharpness);
  const vec3 key=vec3(-.395,-.511,.763);
  float lighting=(dot(turned,key)-dot(normal,key))*.10;
  // The artwork already contains its frontal lighting. Only add the change
  // under a stationary studio key, with a softer rolloff on bright facets.
  vec3 tint=mix(vec3(1.,.77,.44),vec3(.93,.97,1.),gem);
  return clamp(color*(1.+lighting)+tint*specular*mix(.19,.27,gem)*(1.-.45*color),0.,1.)*gold.a;
}
void main(){
  float side=min(texel.x,1.-texel.x);
  float line=mix(returnLine.x,returnLine.y,smoothstep(returnSpan.x,returnSpan.y,side));
  float back=side<returnSpan.z ? smoothstep(line-returnFeather,line+returnFeather,texel.y) : 0.;
  // Tuck the ends of the band's front edge under the fine hairs at the temples.
  back=max(back,(1.-smoothstep(.032,.063,side))*smoothstep(templeTop,.81,texel.y));
  float coverage=pass==0 ? back : 1.-back;
  if(coverage<=.001) discard;
  vec4 gold=texture(jewel,texel);
  if(pass==1){
    float band=smoothstep(shadowTop,.705,texel.y)*(1.-smoothstep(.86,shadowBottom,texel.y));
    float softAlpha=.5*gold.a+.125*(
      textureOffset(jewel,texel,ivec2(-2,0)).a+textureOffset(jewel,texel,ivec2(2,0)).a+
      textureOffset(jewel,texel,ivec2(0,-2)).a+textureOffset(jewel,texel,ivec2(0,2)).a);
    pixel=vec4(0.,0.,0.,softAlpha*band*coverage*.48);
  }else{
    bool turned=rotation[0][0]<1. || rotation[1][1]<1. || rotation[2][2]<1.;
    pixel=vec4(turned && gold.a>.22 ? studioReflection(gold) : gold.rgb,gold.a)*coverage;
  }
  pixel*=opacity;
}`;

const columns = 24;
const strip = new Float32Array((columns + 1) * 4);
for (let column = 0; column <= columns; column++) {
  strip.set([column / columns, 0, column / columns, 1], column * 4);
}
const radians = Math.PI / 180;

/** One immutable texture and strip. The back uses the rendered head's coverage
 * as a soft occluder, including individual hairs and the far side at a turn. */
export function createDiademLayer(gl, {manifest, width, height, pixels}) {
  const {frame: [x, y, w, h], curvature, returnDepth, split, fit} = manifest;
  const stoneV = fit?.stoneV ?? .8, templeDrop = fit?.templeDrop ?? 0;
  const [templeU, templeV] = fit?.temple ?? [.04, .77];
  const templeDistance = 1 - 2 * templeU;
  const mount = [x + w / 2, y + h * stoneV];
  const templeY = (templeV - stoneV) * h + templeDrop * templeDistance ** 3;
  const templeZ = -curvature * templeDistance ** 2;
  const templeX = w * (.5 - templeU);
  const left = [mount[0] - templeX, mount[1] + templeY];
  const right = [mount[0] + templeX, mount[1] + templeY];
  const program = createPortraitProgram(gl, vertexSource, fragmentSource, 'Diadem');
  const vao = gl.createVertexArray();
  const vertices = gl.createBuffer();
  const texture = gl.createTexture();
  function dispose() {
    gl.deleteTexture(texture);
    gl.deleteBuffer(vertices);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
  }
  const previous = {
    active: gl.getParameter(gl.ACTIVE_TEXTURE), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    buffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING), program: gl.getParameter(gl.CURRENT_PROGRAM),
    premultiply: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
  };
  gl.activeTexture(gl.TEXTURE0);
  const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const uniform = name => gl.getUniformLocation(program, name);
  const anchor = uniform('anchor'), viewport = uniform('viewport'), rotation = uniform('rotation'), pass = uniform('pass');
  const templeShift = uniform('templeShift'), opacity = uniform('opacity');
  try {
    if (!vao || !vertices || !texture) throw new Error('Diadem allocation failed');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, strip, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    uploadPortraitColor(gl,texture,()=>gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels),pixels.byteLength);
    gl.useProgram(program);
    gl.uniform1i(uniform('jewel'), 0);
    gl.uniform2f(uniform('size'), w, h);
    gl.uniform2f(uniform('depth'), curvature, returnDepth);
    gl.uniform3f(uniform('fit'), stoneV, templeDrop, templeDistance);
    gl.uniform3f(uniform('returnSpan'), split[0], split[1], split[2]);
    gl.uniform2f(uniform('returnLine'), split[3], split[4]);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Diadem texture upload failed');
  } catch (error) {
    dispose();
    throw error;
  } finally {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, previous.premultiply);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(previous.active);
    gl.bindBuffer(gl.ARRAY_BUFFER, previous.buffer);
    gl.bindVertexArray(previous.vao);
    gl.useProgram(previous.program);
  }
  const drawStrip = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, strip.length / 2);
  const matrix = new Float32Array(9);
  return {
    bytes: width * height * 4,
    dispose,
    draw(projectHead, yaw, pitch, roll, chartHeight, alpha = 1, chartWidth = 768, originX = 0) {
      if (alpha === 0) return;
      const [px, py] = projectHead(mount);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1f(opacity, alpha);
      gl.uniform2f(anchor, px + originX, py);
      gl.uniform2f(viewport, chartWidth, chartHeight);
      // Positive local Z points toward the camera. The ends sit behind
      // the forehead pivot, so they travel less than the stone in a turn.
      const cy = Math.cos(yaw * radians), sy = Math.sin(yaw * radians);
      const cp = Math.cos(pitch * radians), sp = Math.sin(-pitch * radians);
      const cr = Math.cos(roll * radians), sr = Math.sin(roll * radians);
      matrix[0] = cr * cy - sr * sp * sy;
      matrix[1] = sr * cy + cr * sp * sy;
      matrix[2] = -cp * sy;
      matrix[3] = -sr * cp;
      matrix[4] = cr * cp;
      matrix[5] = sp;
      matrix[6] = cr * sy + sr * sp * cy;
      matrix[7] = sr * sy - cr * sp * cy;
      matrix[8] = cp * cy;
      gl.uniformMatrix3fv(rotation, false, matrix);
      if (fit) {
        const [lx, ly] = projectHead(left), [rx, ry] = projectHead(right);
        const projectedX = px + matrix[3] * templeY + matrix[6] * templeZ;
        const projectedY = py + matrix[4] * templeY + matrix[7] * templeZ;
        const spanX = matrix[0] * templeX, spanY = matrix[1] * templeX;
        gl.uniform4f(templeShift, lx - (projectedX - spanX), ly - (projectedY - spanY),
          rx - (projectedX + spanX), ry - (projectedY + spanY));
      }
      // Behind the real (premultiplied) hair, then contact shadow, then metal.
      gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE);
      gl.uniform1i(pass, 0);
      drawStrip();
      gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.uniform1i(pass, 1);
      drawStrip();
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(pass, 2);
      drawStrip();
      gl.bindVertexArray(null);
    },
  };
}
