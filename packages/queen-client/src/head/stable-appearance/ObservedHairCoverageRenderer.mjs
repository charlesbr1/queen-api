import {createPortraitProgram} from './shader-program.mjs';
import {createRearSnapshot} from './rear-snapshot.mjs';
import {activeObservedHairCoverage} from './observed-hair-coverage.mjs';

const VS=`#version 300 es
precision highp float;precision highp int;
uniform highp sampler2D referenceFields;uniform highp sampler2D targetFields;
out vec2 referenceUV;
void main(){referenceUV=texelFetch(referenceFields,ivec2(gl_VertexID,0),0).rg;vec2 p=texelFetch(targetFields,ivec2(gl_VertexID,0),0).rg;gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.);}`;
const FS=`#version 300 es
precision highp float;precision highp int;
uniform sampler2D nativePixels;uniform sampler2D confidenceImage;uniform sampler2D headSnapshot;
uniform vec2 chartSize;uniform vec2 atlasSize;uniform int count;uniform bool partitionCoverage;
uniform vec4 crops[8];uniform vec2 offsets[8];uniform float weights[8];
in vec2 referenceUV;out vec4 color;
void main(){vec2 p=referenceUV*chartSize;vec4 result=texelFetch(headSnapshot,ivec2(gl_FragCoord.xy),0);vec4 observed=vec4(0.);float mass=0.;bool hasCoverage=false;
for(int i=0;i<8;i++){if(i>=count)break;if(weights[i]<=0.)continue;vec4 c=crops[i];vec2 q=p-c.xy;
if(any(lessThan(q,vec2(.5)))||any(greaterThan(q,c.zw-vec2(.5))))continue;
vec2 uv=(offsets[i]+clamp(q,vec2(.5),c.zw-vec2(.5)))/atlasSize;
float a=texture(confidenceImage,uv).r*weights[i];if(a<=0.)continue;
if(partitionCoverage){observed+=texture(nativePixels,uv)*a;mass+=a;}else{result=mix(result,texture(nativePixels,uv),a);}hasCoverage=true;}
if(!hasCoverage)discard;color=partitionCoverage?result*(1.-mass)+observed:result;}`;

/** One GPU snapshot of the completed head, followed by a replacement pass.
 * Existing rear hair is included; no pixel readback or image encoding occurs. */
export function createObservedHairCoverageRenderer(gl, photographs, indices, onStorage=()=>{}) {
  if (!photographs.patches.some(p=>p.nativeHairCoverage)) return null;
  const selected=photographs.patches.map((p,i)=>({coverage:p.nativeHairCoverage,index:i})).filter(p=>p.coverage);
  const width=Math.max(...selected.map(p=>p.coverage.crop[2]));
  const height=selected.reduce((n,p)=>n+p.coverage.crop[3],0);
  if(Math.max(width,height)>gl.getParameter(gl.MAX_TEXTURE_SIZE))throw Error('Native hair coverage atlas exceeds GPU limit');
  const pixels=new Uint8Array(width*height*4),confidence=new Uint8Array(width*height);
  const crops=new Float32Array(32),offsets=new Float32Array(16),weights=new Float32Array(8);
  let y=0;
  for(const[i,{coverage:c}]of selected.entries()){
    crops.set(c.crop,i*4);offsets.set([0,y],i*2);
    for(let row=0;row<c.crop[3];row++){
      pixels.set(c.pixels.subarray(row*c.crop[2]*4,(row+1)*c.crop[2]*4),((y+row)*width)*4);
      confidence.set(c.confidence.subarray(row*c.crop[2],(row+1)*c.crop[2]),(y+row)*width);
    }y+=c.crop[3];
  }
  const program=createPortraitProgram(gl,VS,FS,'Native observed hair coverage'),vao=gl.createVertexArray(),ib=gl.createBuffer();
  const uniforms=Object.fromEntries(['referenceFields','targetFields','nativePixels','confidenceImage','headSnapshot','chartSize','atlasSize','count','partitionCoverage','crops[0]','offsets[0]','weights[0]'].map(k=>[k,gl.getUniformLocation(program,k)]));
  const textures=[];let snapshot,disposed=false;
  const oldVao=gl.getParameter(gl.VERTEX_ARRAY_BINDING),oldTexture=gl.getParameter(gl.TEXTURE_BINDING_2D),oldAlignment=gl.getParameter(gl.UNPACK_ALIGNMENT);
  try{
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    for(const[data,internal,format]of[[pixels,gl.RGBA8,gl.RGBA],[confidence,gl.R8,gl.RED]]){
      const t=gl.createTexture();textures.push(t);gl.bindTexture(gl.TEXTURE_2D,t);
      for(const[p,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,p,v);
      gl.texImage2D(gl.TEXTURE_2D,0,internal,width,height,0,format,gl.UNSIGNED_BYTE,data);onStorage(t,data.byteLength);
    }
    snapshot=createRearSnapshot(gl,onStorage);
  }catch(error){for(const t of textures){gl.deleteTexture(t);onStorage(t,0);}gl.deleteBuffer(ib);gl.deleteVertexArray(vao);gl.deleteProgram(program);throw error;}
  finally{gl.bindTexture(gl.TEXTURE_2D,oldTexture);gl.pixelStorei(gl.UNPACK_ALIGNMENT,oldAlignment);gl.bindVertexArray(oldVao);}
  return {
    render({width:renderWidth,height:renderHeight,target,referenceTexture,targetTexture}){
      if(disposed)throw Error('Native hair coverage renderer disposed');
      // No GL query, copy, bind or draw when the observed branch is inactive.
      const currentWeights=photographs.coverageWeights??photographs.weights;
      if(!activeObservedHairCoverage(photographs.patches,currentWeights))return;
      weights.fill(0);for(const[i,p]of selected.entries())weights[i]=currentWeights[p.index];
      const headColor=snapshot.capture(renderWidth,renderHeight,target);
      const previousProgram=gl.getParameter(gl.CURRENT_PROGRAM),previousVao=gl.getParameter(gl.VERTEX_ARRAY_BINDING),active=gl.getParameter(gl.ACTIVE_TEXTURE),bindings=[];
      try{
        for(const[unit,t]of[[0,textures[0]],[1,textures[1]],[2,referenceTexture],[4,targetTexture]]){gl.activeTexture(gl.TEXTURE0+unit);bindings.push([unit,gl.getParameter(gl.TEXTURE_BINDING_2D)]);gl.bindTexture(gl.TEXTURE_2D,t);}
        gl.useProgram(program);gl.bindVertexArray(vao);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
        for(const[name,unit]of[['nativePixels',0],['confidenceImage',1],['referenceFields',2],['headSnapshot',3],['targetFields',4]])gl.uniform1i(uniforms[name],unit);
        gl.uniform2fv(uniforms.chartSize,photographs.chartSize);gl.uniform2f(uniforms.atlasSize,width,height);gl.uniform1i(uniforms.count,selected.length);gl.uniform1i(uniforms.partitionCoverage,photographs.coveragePartition?1:0);
        gl.uniform4fv(uniforms['crops[0]'],crops);gl.uniform2fv(uniforms['offsets[0]'],offsets);gl.uniform1fv(uniforms['weights[0]'],weights);
        snapshot.withBound(()=>gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_INT,0),headColor);
      }finally{for(const[unit,t]of bindings){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);}gl.activeTexture(active);gl.useProgram(previousProgram);gl.bindVertexArray(previousVao);}
    },
    dispose(){if(disposed)return;disposed=true;snapshot.dispose();for(const t of textures){gl.deleteTexture(t);onStorage(t,0);}gl.deleteBuffer(ib);gl.deleteVertexArray(vao);gl.deleteProgram(program);},
  };
}
