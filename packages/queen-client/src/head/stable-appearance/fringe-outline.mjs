import {createRearSnapshot} from './rear-snapshot.mjs';
import {releasePortraitProgram,submitSharedPortraitProgram} from './shader-program.mjs';

const vertex=`#version 300 es
out vec2 uv;
void main(){
 vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 uv=p;
 gl_Position=vec4(p*2.-1.,0.,1.);
}`;
const fragment=`#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D portrait;
uniform vec2 horizontal,outer,vertical;
uniform vec4 bands[4];
uniform int count;
uniform float strength;
vec2 shift(vec2 p){
 float x=1.-p.x,y=1.-p.y;
 float support=smoothstep(horizontal.x,horizontal.y,x)*(1.-smoothstep(outer.x,outer.y,x))*
  smoothstep(.035,.095,y)*(1.-smoothstep(vertical.x,vertical.y,y));
 vec2 offset=vec2(0.);
 for(int i=0;i<count;i++){
  vec4 b=bands[i];
  float distance=(y-b.x)/b.y;
  offset+=vec2(b.z,-b.w)*exp(-distance*distance);
 }
 return strength*support*offset;
}
void main(){
 if(uv.x>1.-horizontal.x+.05||uv.x<1.-outer.y-.05||
    1.-uv.y<.035-.026||1.-uv.y>vertical.y+.026){
  color=texture(portrait,uv);
  return;
 }
 vec2 source=uv;
 // The contour is authored as a forward offset. Solve its inverse to
 // sample the texture without duplicating or leaving gaps between strands.
 for(int i=0;i<14;i++)source=uv-shift(source);
 color=texture(portrait,source);
}`;

// The fringe extends across the front and rear hair. Resample the resolved
// silhouette once, before the eye and mouth passes, so it keeps one outline.
const profileFragment=`#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D portrait;
uniform vec3 rows[16];
uniform int count;
uniform float strength,tipDrop,pitch,roll;

// Monotone cubic interpolation between the fitted outline points. The
// shoulder and the taper meet without an angle at any measured row.
vec2 slope(vec2 previous,vec2 next){
 return vec2(previous.x*next.x>0.?2.*previous.x*next.x/(previous.x+next.x):0.,
             previous.y*next.y>0.?2.*previous.y*next.y/(previous.y+next.y):0.);
}
vec2 profile(float y){
 for(int i=1;i<count;i++){
  vec3 a=rows[i-1],b=rows[i];
  if(y>b.x)continue;
  vec3 p=rows[max(0,i-2)],n=rows[min(count-1,i+1)];
  float span=b.x-a.x,t=clamp((y-a.x)/span,0.,1.),t2=t*t,t3=t2*t;
  vec2 secant=(b.yz-a.yz)/span;
  vec2 left=slope((a.yz-p.yz)/max(.0001,a.x-p.x),secant);
  vec2 right=slope(secant,(n.yz-b.yz)/max(.0001,n.x-b.x));
  return (2.*t3-3.*t2+1.)*a.yz+(t3-2.*t2+t)*span*left+
         (3.*t2-2.*t3)*b.yz+(t3-t2)*span*right;
 }
 return rows[count-1].yz;
}
void main(){
 float x=uv.x,y=1.-uv.y;
 if(x>=.48||y<.07||y>.70){
  color=texture(portrait,uv);
  return;
 }
 float phase=strength*strength*(3.-2.*strength);
 float tip=tipDrop*phase*smoothstep(.46,.58,y)*(1.-smoothstep(.63,.69,y))*
  smoothstep(.16,.27,x)*(1.-smoothstep(.30,.365,x));
 float row=y-tip;
 float profileY=row+.019*pitch+(x-.50)*roll*.105;
 vec2 edges=profile(profileY);
 float crown=smoothstep(.07,.12,y)*smoothstep(.085,.13,profileY);
 float drift=(edges.x-edges.y)*phase*crown*(1.-smoothstep(.625,.68,profileY));
 float edge=edges.x-drift;
 float inner=mix(.475,.389,smoothstep(.26,.55,row));
 float weight=smoothstep(0.,edge,x)*(1.-smoothstep(edge,inner,x));
 color=texture(portrait,vec2(x+drift*weight,1.-row));
}`;

export function createFringeOutline(gl,contour,onStorage){
 const measured=contour.kind==='registered-fringe-profile-v1';
 const compiled=submitSharedPortraitProgram(gl,vertex,measured?profileFragment:fragment,'Fringe outline');
 let program,snapshot;
 try{
  program=compiled.take();
  snapshot=createRearSnapshot(gl,onStorage,{linear:true});
 }catch(error){
  if(program)releasePortraitProgram(gl,program);
  throw error;
 }finally{compiled.dispose();}
 const profileUniforms=measured?['rows[0]','tipDrop','pitch','roll']:['horizontal','outer','vertical','bands[0]'];
 const uniforms=Object.fromEntries(['portrait','count','strength',...profileUniforms]
  .map(name=>[name,gl.getUniformLocation(program,name)]));
 const rows=contour.rows??contour.bands,stride=measured?3:4;
 const values=new Float32Array((measured?16:4)*stride);
 rows.forEach((row,i)=>values.set(row,i*stride));
 return {
  render(width,height,target,yaw,pitch=0,roll=0){
   if(yaw<=0)return;
   const source=snapshot.capture(width,height,target,{copy:true});
   snapshot.withBound(()=>{
    gl.useProgram(program);
    gl.uniform1i(uniforms.portrait,3);
    if(measured){
     gl.uniform3fv(uniforms['rows[0]'],values);
     gl.uniform1f(uniforms.tipDrop,contour.tipDrop);
     gl.uniform1f(uniforms.pitch,pitch);
     gl.uniform1f(uniforms.roll,roll);
    }else{
     gl.uniform2fv(uniforms.horizontal,contour.horizontal);
     gl.uniform2fv(uniforms.outer,contour.outer);
     gl.uniform2fv(uniforms.vertical,contour.vertical);
     gl.uniform4fv(uniforms['bands[0]'],values);
    }
    gl.uniform1i(uniforms.count,rows.length);
    gl.uniform1f(uniforms.strength,yaw);
    gl.drawArrays(gl.TRIANGLES,0,3);
   },source);
  },
  dispose(){snapshot.dispose();releasePortraitProgram(gl,program);},
 };
}
