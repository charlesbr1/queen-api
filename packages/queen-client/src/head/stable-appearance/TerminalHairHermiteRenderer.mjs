import {createPortraitProgram} from './shader-program.mjs';
import {projectionGrid} from './surface-projection.mjs';
/** A local, explicitly inferred silhouette fillet. Native geometry and ear
 * coordinates remain authoritative; the two projected contour tangents set
 * one cubic Hermite profile. Photographed premultiplied RGBA stays intact. */
export function hermiteProfile(t,x0,x1,m0,m1,span){const t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*x0+(t3-2*t2+t)*span*m0+(-2*t3+3*t2)*x1+(t3-t2)*span*m1;}
export function hermiteDerivative(t,x0,x1,m0,m1,span){return((6*t*t-6*t)*x0+(3*t*t-4*t+1)*span*m0+(-6*t*t+6*t)*x1+(3*t*t-2*t)*span*m1)/span;}
export function prepareTerminalHairHermite(rearAlpha,frontAlpha,reference,indices,caps,width,height,upperClosure=false){
 const stride=rearAlpha.length===width*height*4?4:1,alphaChannel=stride-1;
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||rearAlpha.length!==width*height*stride||frontAlpha.length!==width*height*stride||reference.length%2||indices.length%3)throw new RangeError('Terminal Hermite dimensions');
 const rp=Array.from(reference,(v,i)=>v*(i%2?height:width)-.5);
 const candidates=projectionGrid(reference,indices);
 function locate(q){
  // Use the shared grid to shortlist triangles and retain the exact
  // pixel-space test, including the original tie order at shared edges.
  for(const i of candidates((q[0]+.5)/width,(q[1]+.5)/height)??[]){
   const ids=[indices[i],indices[i+1],indices[i+2]],p=ids.map(id=>[rp[id*2],rp[id*2+1]]),[a,b,c]=p;
   if(q[0]<Math.min(a[0],b[0],c[0])-1e-6||q[0]>Math.max(a[0],b[0],c[0])+1e-6||
      q[1]<Math.min(a[1],b[1],c[1])-1e-6||q[1]>Math.max(a[1],b[1],c[1])+1e-6)continue;
   const ax=b[0]-a[0],ay=b[1]-a[1],bx=c[0]-a[0],by=c[1]-a[1],det=ax*by-ay*bx;
   if(Math.abs(det)<1e-10)continue;
   const x=q[0]-a[0],y=q[1]-a[1],u=(x*by-y*bx)/det,v=(ax*y-ay*x)/det,weights=[1-u-v,u,v];
   if(Math.min(...weights)>=-1e-6)return{ids,weights,reference:p,uv:q};
  }
  return null;
 }
 function contour(alpha,cap,from=null,to=null){const[x,y,w,h,side]=cap,medial=side>0?x:x+w-1,segments=[];
  for(let py=Math.max(0,Math.floor(from??(y-w-3)));py<Math.min(height-1,Math.ceil(to??(y+w/8+3)));py++)for(let px=0;px<width-1;px++){
   if((px+.5-medial)*side<=0)continue;
   const offset=(py*width+px)*stride+alphaChannel;
   const a=alpha[offset],b=alpha[offset+stride],c=alpha[offset+(width+1)*stride],d=alpha[offset+width*stride];
   const inside=a>127.5;
   if(inside===(b>127.5)&&inside===(c>127.5)&&inside===(d>127.5))continue;
   const corners=[[px,py],[px+1,py],[px+1,py+1],[px,py+1]],values=[a/255,b/255,c/255,d/255],points=[];
   for(const[a,b]of[[0,1],[1,2],[2,3],[3,0]])if((values[a]>.5)!==(values[b]>.5)){const t=(.5-values[a])/(values[b]-values[a]);points.push(corners[a].map((p,k)=>p+t*(corners[b][k]-p)));}
   if(points.length!==2)continue;const nodes=points.map(locate);if(nodes.some(n=>!n))continue;
   const gradient=[(values[1]-values[0]+values[2]-values[3])/2,(values[3]-values[0]+values[2]-values[1])/2],length=Math.hypot(...gradient);if(length<1e-9)continue;
   const inward=gradient.map(v=>v/length);segments.push({nodes,inward});
  }return segments;
 }
 function anchor(segments,y,side){let best=null;for(const segment of segments){const[a,b]=segment.nodes,dy=b.uv[1]-a.uv[1];if(Math.abs(dy)<1e-8)continue;const t=(y-a.uv[1])/dy;if(t<0||t>1)continue;const uv=a.uv.map((v,k)=>v+t*(b.uv[k]-v));if(!best||uv[0]*side>best.uv[0]*side)best={uv,node:locate(uv),segment,t};}return best;}
 const sites=[];for(const cap of caps){const rear=contour(rearAlpha,cap),front=contour(frontAlpha,cap),side=cap[4],upper=anchor(rear,cap[1]-cap[2],side),lower=anchor(front,cap[1]+cap[2]/8,side);if(upper&&lower){sites.push({cap,rear,upper,lower,width,height});if(upperClosure){const sourceStart=cap[1]-2.5*cap[2],sourceEnd=cap[1]-cap[2],upperRear=contour(rearAlpha,cap,sourceStart-3,sourceEnd+3),start=anchor(upperRear,sourceStart,side);if(start){const middle=anchor(upperRear,cap[1]-1.5*cap[2],side);if(middle){sites[sites.length-1].connectedStart=true;sites[sites.length-1].upperNoDepth=true;const shared={cap:[cap[0],sourceEnd,cap[2],cap[3],side],rear:upperRear,width,height,upperNoDepth:true,upperMaterial:true,colorEnd:upper,colorEndNoDepth:true};sites.push({...shared,upper:start,lower:middle,lowerNoDepth:true});sites.push({...shared,upper:middle,lower:upper,lowerNoDepth:true,connectedStart:true});}}}}}return sites;
}
function projectNode(node,surface,hairDepth,projection,rear){const field=rear?(surface.rearTarget??surface.headTarget):surface.target;let x=0,y=0,z=0,d=0;for(let k=0;k<3;k++){const id=node.ids[k],w=node.weights[k];x+=w*field[id*2];y+=w*field[id*2+1];z+=w*surface.projectedDepth[id];d+=w*hairDepth[id];}return[x+(rear===true?d*projection[0]:0),y+(rear===true?d*projection[1]:0),z+(rear===true?d*projection[2]:0)];}
export function projectTerminalHairHermite(sites,surface,hairDepth,projection,steps=64){
 const vertices=[],uvs=[],seams=[],materials=[],indices=[],profiles=[];
 for(const site of sites){const{upper,lower,cap,width,height}=site,side=cap[4],u=projectNode(upper.node,surface,hairDepth,projection,site.upperNoDepth?'head':true),l=projectNode(lower.node,surface,hairDepth,projection,site.lowerNoDepth?'head':!!site.lowerRear),ut=upper.segment.nodes.map(n=>projectNode(n,surface,hairDepth,projection,site.upperNoDepth?'head':true)),lt=lower.segment.nodes.map(n=>projectNode(n,surface,hairDepth,projection,site.lowerNoDepth?'head':!!site.lowerRear)),span=l[1]-u[1];if(span<=1e-5||Math.abs(ut[1][1]-ut[0][1])<1e-8||Math.abs(lt[1][1]-lt[0][1])<1e-8)continue;
  const m0=(ut[1][0]-ut[0][0])/(ut[1][1]-ut[0][1]),m1=(lt[1][0]-lt[0][0])/(lt[1][1]-lt[0][1]),profile={y0:u[1],y1:l[1],x0:u[0],x1:l[0],m0,m1,side,cap,...(site.connectedStart?{connectedStart:true}:{})};profiles.push(profile);
  const projected=site.rear.map(segment=>({...segment,points:segment.nodes.map(n=>projectNode(n,surface,hairDepth,projection,true))}));const start=vertices.length/3;let lastPair=false;
  for(let j=0;j<=steps;j++){const t=j/steps,y=u[1]+t*span,x=hermiteProfile(t,u[0],l[0],m0,m1,span);let best=null;
   for(const segment of projected){const[a,b]=segment.points,dy=b[1]-a[1];if(Math.abs(dy)<1e-8)continue;const q=(y-a[1])/dy;if(q<0||q>1)continue;const oldX=a[0]+q*(b[0]-a[0]);if(!best||oldX*side>best.x*side)best={x:oldX,z:a[2]+q*(b[2]-a[2]),source:segment.nodes[0].uv.map((v,k)=>v+q*(segment.nodes[1].uv[k]-v)),inward:segment.inward};}
   if(!best){lastPair=false;continue;}
   const innerX=Math.min(x*side,best.x*side)-2/width,base=vertices.length/3,source=best.source,alphaInset=site.upperNoDepth?Math.max(2,(x-innerX*side)*side*width):2,inner=source.map((v,k)=>(v+best.inward[k]*alphaInset+.5)/(k?height:width)),outer=source.map((v,k)=>(v+.5)/(k?height:width));vertices.push(innerX*side,y,best.z,x,y,best.z);uvs.push(...inner,...outer);const seamStart=site.connectedStart?-1:u[1];seams.push((x-innerX*side)*side,seamStart,0,seamStart);
   // Upper bridge keeps its photographic coverage while sampling hair color
   // inside the matte edge. Return to acquired UV/material at the shared end.
   const materialEnd=site.colorEnd?projectNode(site.colorEnd.node,surface,hairDepth,projection,site.colorEndNoDepth?'head':true)[1]:l[1],fade=Math.max(0,Math.min(1,(materialEnd-y)/(site.cap[2]/8/height))),colorWeight=site.upperMaterial?fade*fade*(3-2*fade):0;
   const colorUV=(inside)=>source.map((v,k)=>(v+best.inward[k]*(inside+4*colorWeight)+.5)/(k?height:width));
   materials.push(...colorUV(2),colorWeight,...colorUV(0),colorWeight);if(lastPair)indices.push(base-2,base-1,base,base-1,base+1,base);lastPair=true;
  }
 }
 return{vertices:Float32Array.from(vertices),uvs:Float32Array.from(uvs),seams:Float32Array.from(seams),materials:Float32Array.from(materials),indices:Uint32Array.from(indices),profiles};
}
export function createTerminalHairHermite(gl,sites,hairDepth){
 if(!sites.length)return null;
 let program,vao,position,uv,seam,material,ib,disposed=false;
 const release=()=>{if(disposed)return;disposed=true;if(program)gl.deleteProgram(program);for(const buffer of[position,uv,seam,material,ib])if(buffer)gl.deleteBuffer(buffer);if(vao)gl.deleteVertexArray(vao);};
 try{
  program=createPortraitProgram(gl,`#version 300 es\nin vec3 position;in vec2 sourceUV;in vec2 seamInput;in vec3 materialInput;out vec2 sampleUV;out vec2 seamData;out vec3 materialData;void main(){sampleUV=sourceUV;seamData=seamInput;materialData=materialInput;gl_Position=vec4(position.x*2.-1.,1.-position.y*2.,position.z,1.);}`,`#version 300 es\nprecision highp float;precision highp sampler2DArray;in vec2 sampleUV;in vec2 seamData;in vec3 materialData;out vec4 color;uniform vec2 frameSize;uniform sampler2DArray photos;uniform float layer;uniform float opacity;void main(){vec4 source=mix(texture(photos,vec3(sampleUV,0.)),texture(photos,vec3(sampleUV,1.)),layer);if(source.a<.002)discard;if(materialData.z>0.){vec4 photographic=mix(texture(photos,vec3(materialData.xy,0.)),texture(photos,vec3(materialData.xy,1.)),layer);source.rgb=photographic.rgb/max(photographic.a,.00001)*source.a;}float y=1.-gl_FragCoord.y/frameSize.y;float weight=smoothstep(0.,4./frameSize.y,y-seamData.y);float clip=clamp(.5+seamData.x/max(fwidth(seamData.x),1./frameSize.x),0.,1.);float originalCoverage=mix(1.,clip,weight);float complementary=(1.-originalCoverage)/max(.00001,1.-source.a*opacity*originalCoverage);float coverage=mix(complementary,1.,weight);color=source*opacity*coverage;}`,'Terminal hair');
  vao=gl.createVertexArray();position=gl.createBuffer();uv=gl.createBuffer();seam=gl.createBuffer();material=gl.createBuffer();ib=gl.createBuffer();
  if(!vao||[position,uv,seam,material,ib].some(buffer=>!buffer))throw Error('Terminal hair geometry allocation failed');
  gl.bindVertexArray(vao);for(const[name,buffer,size]of[['position',position,3],['sourceUV',uv,2],['seamInput',seam,2],['materialInput',material,3]]){const location=gl.getAttribLocation(program,name);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);}gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bindVertexArray(null);const uniforms=Object.fromEntries(['photos','layer','opacity','frameSize'].map(key=>[key,gl.getUniformLocation(program,key)]));return{update(surface,pose){return projectTerminalHairHermite(sites,surface,hairDepth,pose.projection);},render(mesh,pose){if(disposed)throw Error('Terminal Hermite disposed');gl.useProgram(program);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,position);gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.DYNAMIC_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,uv);gl.bufferData(gl.ARRAY_BUFFER,mesh.uvs,gl.DYNAMIC_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,seam);gl.bufferData(gl.ARRAY_BUFFER,mesh.seams,gl.DYNAMIC_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,material);gl.bufferData(gl.ARRAY_BUFFER,mesh.materials,gl.DYNAMIC_DRAW);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.DYNAMIC_DRAW);gl.uniform2f(uniforms.frameSize,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.uniform1i(uniforms.photos,9);gl.uniform1f(uniforms.layer,pose.layer);gl.uniform1f(uniforms.opacity,pose.opacity);gl.drawElements(gl.TRIANGLES,mesh.indices.length,gl.UNSIGNED_INT,0);},dispose:release};
 }catch(error){release();throw error;}
}
