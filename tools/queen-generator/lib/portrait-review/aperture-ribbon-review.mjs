import {compileApertureRibbon,apertureRibbonAt,apertureRibbonGlsl} from '../../../../packages/queen-client/src/head/stable-appearance/aperture-ribbon.mjs';

const status=document.querySelector('#status'),button=document.querySelector('#run'),download=document.querySelector('#download');
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const config=await(await fetch('/natural/common-aperture-ribbon-binding.json')).json();
button.disabled=false;
button.onclick=async()=>{
 button.disabled=true;download.hidden=true;const started=performance.now();
 const report={kind:'common-aperture-ribbon-gpu-primitive-review-v1',binding:config,startedAt:new Date().toISOString(),fullPortraitRendered:false,visualAccepted:false,productionAccepted:false,rows:[],failure:null};
 let gl;
 try{
  const response=await fetch(config.inputs.url),bytes=await response.arrayBuffer();
  if(!response.ok||bytes.byteLength!==config.inputs.bytes||await sha(bytes)!==config.inputs.sha256)throw Error('Frozen primitive inputs differ');
  const cases=JSON.parse(new TextDecoder().decode(bytes)).cases;
  const canvas=document.querySelector('canvas');canvas.width=512;canvas.height=1;gl=canvas.getContext('webgl2',{antialias:false});
  if(!gl||!gl.getExtension('EXT_color_buffer_float'))throw Error('Float32 framebuffer is unavailable');
  const shader=(kind,source)=>{const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;};
  const vertex=shader(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}');
  const fragment=shader(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;precision highp int;uniform sampler2D queries;'+apertureRibbonGlsl(5)+'\nout vec4 colour;void main(){float x=texelFetch(queries,ivec2(int(gl_FragCoord.x),0),0).r;if(!apertureRibbonDomain(x)){colour=vec4(0.);return;}colour=vec4(apertureRibbonSample(x),1.);}');
  const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
  const u=Object.fromEntries(['apertureRibbonCount','apertureRibbonX[0]','apertureRibbonMean[0]','apertureRibbonGap[0]','apertureRibbonScale','apertureRibbonShift','queries'].map(k=>[k,gl.getUniformLocation(program,k)]));
  if(Object.values(u).some(v=>v===null))throw Error('Primitive shader uniform missing');
  const output=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,output);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,512,1);
  const framebuffer=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,output,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete Float32 framebuffer');
  const input=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,input);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texStorage2D(gl.TEXTURE_2D,1,gl.R32F,512,1);gl.uniform1i(u.queries,0);gl.viewport(0,0,512,1);gl.disable(gl.BLEND);
  const queries=new Float32Array(512),pixels=new Float32Array(512*4);let total=0,maximumDifference=0;
  for(const c of cases){
   const r=compileApertureRibbon(c.input);queries.fill(0);queries.set(c.queries);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,512,1,gl.RED,gl.FLOAT,queries);
   gl.uniform1i(u.apertureRibbonCount,r.count);gl.uniform1fv(u['apertureRibbonX[0]'],r.x);gl.uniform4fv(u['apertureRibbonMean[0]'],r.meanBezier.flat());gl.uniform4fv(u['apertureRibbonGap[0]'],r.gapBezier.flat());gl.uniform1f(u.apertureRibbonScale,r.apertureScale);gl.uniform1f(u.apertureRibbonShift,r.centreShift);
   gl.drawArrays(gl.TRIANGLES,0,3);gl.readPixels(0,0,512,1,gl.RGBA,gl.FLOAT,pixels);const error=gl.getError();if(error!==gl.NO_ERROR)throw Error('Primitive WebGL error '+error);
   let maximum=0,positive=0,unresolvedEdges=0;
   for(let i=0;i<c.queries.length;i++){
    const cpu=apertureRibbonAt(r,queries[i],{float32:true}),p=Array.from(pixels.subarray(i*4,i*4+4));
    if(!cpu.inside){if(p.some(v=>v!==0))throw Error('GPU extrapolated outside the domain');continue;}
    if(!p.every(Number.isFinite)||p[3]!==1||p[2]<0||p[0]>p[1]){report.failureContext={id:c.id,index:i,x:queries[i],gpu:p,cpu,input:c.input};throw Error('GPU primitive has nonfinite/crossed bounds');}
    if(cpu.gap>0&&p[2]===0){report.failureContext={id:c.id,index:i,x:queries[i],gpu:p,cpu,input:c.input};throw Error('GPU silently erased a positive gap');}
    const difference=Math.max(...[cpu.upper,cpu.lower,cpu.gap].map((v,k)=>Math.abs(v-p[k])));maximum=Math.max(maximum,difference);if(p[2]>0)positive++;if(p[2]>0&&p[0]===p[1])unresolvedEdges++;
   }
   // This is a numerical discrepancy budget for an isolated primitive, not
   // a relaxation of any portrait area, anatomy or diction acceptance gate.
   if(maximum>2e-6)throw Error('GPU primitive differs from literal Float32 replay');
   report.rows.push({id:c.id,queries:c.queries.length,maximumFloat32Difference:maximum,positiveGapQueries:positive,unresolvedPositiveEdges:unresolvedEdges});total+=c.queries.length;maximumDifference=Math.max(maximumDifference,maximum);
   status.textContent=`GPU : ${report.rows.length}/${cases.length} représentations`;
  }
  report.complete=true;report.queries=total;report.maximumFloat32Difference=maximumDifference;
 }catch(error){report.complete=false;report.failure=error.message;}
 finally{report.seconds=(performance.now()-started)/1000;report.finishedAt=new Date().toISOString();gl?.getExtension('WEBGL_lose_context')?.loseContext();}
 const json=JSON.stringify(report,null,2);document.querySelector('#report').textContent=json;
 download.href=URL.createObjectURL(new Blob([json+'\n'],{type:'application/json'}));download.download='common-aperture-ribbon-gpu.json';download.hidden=false;
 status.textContent=report.complete?`${report.rows.length} représentations, ${report.queries} requêtes GPU vérifiées. Primitive seule ; portrait et diction non qualifiés.`:'Refus : '+report.failure;
 button.disabled=false;
};
