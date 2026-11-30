import {createPortraitProgram} from '../head/stable-appearance/shader-program.mjs';
import {EAR_PATCH_SIZE} from './jewel-layer.mjs';
import {PHOTO_JEWEL_MATTE_GLSL} from './photo-jewel-matte.mjs';

const size = 768;
const vertex = `#version 300 es
void main(){
 vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
 gl_Position=vec4(corner*2.-1.,0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D image,ears,neck;
uniform vec4 earPatches[2],neckRect;
uniform bool earHairMask,neckHairMask;
out vec4 color;
float skin(vec4 photo){
 vec3 rgb=photo.rgb/max(photo.a,.001);
 float light=dot(rgb,vec3(.2126,.7152,.0722));
 float warmth=(rgb.r-rgb.b)/max(light,.001);
 return smoothstep(.12,.27,light)*smoothstep(.16,.42,warmth);
}
${PHOTO_JEWEL_MATTE_GLSL}
bool inPlate(vec2 p){return all(greaterThanEqual(p,vec2(0.)))&&all(lessThan(p,vec2(1.)));}
void main(){
 vec2 photo=gl_FragCoord.xy/${size}.;
 vec2 p=vec2(gl_FragCoord.x,${size}.-gl_FragCoord.y);
 color=texture(image,photo);
 if(neckRect.z>0.&&color.a>0.){
  vec2 uv=(p-neckRect.xy)/neckRect.zw;
  if(inPlate(uv)){
   if(neckHairMask)uv.y*=.5;
   vec4 metal=texture(neck,uv);
   if(metal.a>0.){
    float region=neckHairMask?texture(neck,uv+vec2(0.,.5)).a:0.;
    vec4 hair=photoNeckHair(photo,region,region);
    color.rgb=color.rgb*(1.-metal.a)+color.a*(metal.rgb*(1.-hair.a)+hair.rgb*metal.a);
   }
  }
 }
 for(int i=0;i<2;i++){
  vec4 mount=earPatches[i];
  if(mount.z==2.)continue;
  vec2 uv=(p-mount.xy)/${EAR_PATCH_SIZE}.;
  if(!inPlate(uv))continue;
  uv=vec2((uv.x+float(i))*.5,uv.y*(earHairMask?.5:1.));
  vec4 metal=texture(ears,uv);
  if(metal.a<=0.)continue;
  vec2 q=vec2(photo.x,1.-photo.y);
  if(mount.z!=0.)metal*=1.-cheekCoverage(q,mount.z*(mount.w-p.x),mount.z);
  vec2 mask=earHairMask?texture(ears,uv+vec2(0.,.5)).rg:vec2(0.);
  color=max(mask.r,mask.g)>0.?earMetalBehindHair(color,metal,q,mask):metal+color*(1.-metal.a);
 }
}`;

/** Fit jewels directly on the animated portrait photograph in its native chart. */
export function createPortraitJewelComposition({drawJewels, readPose, projectSurfacePoint, projectHairPoint}) {
  const chart = [size, size];
  const projectNeck = point => projectSurfacePoint(point.map(value => value / size)).map(value => value * size);
  const projectEarHair = point => projectHairPoint(point, 'front');
  return gl => {
    const program = createPortraitProgram(gl, vertex, fragment, 'Portrait jewelry');
    const vao = gl.createVertexArray();
    if (!vao) {
      gl.deleteProgram(program);
      throw new Error('Portrait jewelry allocation failed');
    }
    const uniforms = Object.fromEntries(['image', 'ears', 'neck', 'earPatches[0]', 'neckRect', 'earHairMask', 'neckHairMask']
      .map(name => [name, gl.getUniformLocation(program, name)]));
    const patches = new Float32Array(8);
    const slots = [{}, {}];
    const emptyEar = [0, 0, 2, 0];
    const emptyNeck = [0, 0, 0, 0];
    function upload(slot, canvas) {
      if (!slot.texture) {
        slot.texture = gl.createTexture();
        if (!slot.texture) throw new Error('Portrait jewelry texture allocation failed');
        gl.bindTexture(gl.TEXTURE_2D, slot.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else gl.bindTexture(gl.TEXTURE_2D, slot.texture);
      if (slot.width !== canvas.width || slot.height !== canvas.height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        slot.width = canvas.width;
        slot.height = canvas.height;
      } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    }
    return {
      width: size, height: size, portraitSize: size,
      get gpuTextureBytes() { return slots.reduce((bytes, {width = 0, height = 0}) => bytes + 4 * width * height, 0); },
      draw({texture}) {
        const plate = drawJewels({size: chart, pose: readPose(), projectNeck, projectEarHair,
          photographicEarOcclusion: true, photographicNeckOcclusion: true, portraitOnly: true});
        const active = gl.getParameter(gl.ACTIVE_TEXTURE), previousProgram = gl.getParameter(gl.CURRENT_PROGRAM);
        const previousVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING), blend = gl.isEnabled(gl.BLEND);
        const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
        const flipped = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
        const bindings = [gl.TEXTURE0, gl.TEXTURE1, gl.TEXTURE2].map(unit => {
          gl.activeTexture(unit);
          return gl.getParameter(gl.TEXTURE_BINDING_2D);
        });
        try {
          gl.disable(gl.BLEND);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.useProgram(program);
          gl.bindVertexArray(vao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.uniform1i(uniforms.image, 0);
          for (const [i, source] of [plate?.ears, plate?.front].entries()) {
            if (source) {
              gl.activeTexture(gl.TEXTURE1 + i);
              upload(slots[i], source);
            }
            gl.uniform1i(i === 0 ? uniforms.ears : uniforms.neck, source ? i + 1 : 0);
          }
          for (let i = 0; i < 2; i++) patches.set(plate?.earPatches?.[i] ?? emptyEar, 4 * i);
          gl.uniform4fv(uniforms['earPatches[0]'], patches);
          gl.uniform4fv(uniforms.neckRect, plate?.front ? plate.neckRect : emptyNeck);
          gl.uniform1i(uniforms.earHairMask, Number(Boolean(plate?.earHairMask)));
          gl.uniform1i(uniforms.neckHairMask, Number(Boolean(plate?.neckHairMask)));
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } finally {
          for (const [i, binding] of bindings.entries()) {
            gl.activeTexture(gl.TEXTURE0 + i);
            gl.bindTexture(gl.TEXTURE_2D, binding);
          }
          gl.activeTexture(active);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipped);
          gl.bindVertexArray(previousVao);
          gl.useProgram(previousProgram);
          if (blend) gl.enable(gl.BLEND);
        }
      },
      dispose() {
        for (const slot of slots) {
          if (slot.texture) gl.deleteTexture(slot.texture);
          slot.texture = slot.width = slot.height = undefined;
        }
        gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
      },
    };
  };
}
