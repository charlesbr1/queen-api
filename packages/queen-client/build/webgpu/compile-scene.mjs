import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {shaderKey} from '../../src/head/webgpu/shader-key.mjs';
import {compactMouthSource} from './compact-mouth.mjs';
import {splitNeckFragment} from './split-neck.mjs';

const [traceFile,translator,destination]=process.argv.slice(2);
if(!traceFile||!translator||!destination)throw Error('Usage: node compile-scene.mjs <shader trace JSON> <Naga translator> <output JSON>');
const audit=JSON.parse(readFileSync(traceFile));
const dir=mkdtempSync(join(tmpdir(),'portrait-wgsl-'));
const uniform=/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g;
const varying=/\b(in|out)\s+(?:(?:highp|mediump|lowp)\s+)?(float|vec[234]|ivec[234]|int)\s+(\w+)\s*;/g;
const scalarComponents=type=>Number(type.at(-1))||1;
const align=(x,n)=>Math.ceil(x/n)*n;
const descriptors=[];
try {
for(const [id,{vertex,fragment}] of audit.programs.entries()){
 const key=shaderKey(vertex,fragment);
 const fields=new Map(),textures=new Map();
 for(const [stage,code] of [['vert',vertex],['frag',fragment]]){
  for(const [,type,declarations] of code.matchAll(uniform))for(const decl of declarations.split(',')){
   const match=/^(\w+)(?:\[([^\]]+)\])?$/.exec(decl.trim());
   if(!match)throw Error('Bad uniform '+decl);
   const [,name,extent]=match;
   if(type.startsWith('sampler')){
    if(!textures.has(name))textures.set(name,{name,type,binding:1+2*textures.size,stages:[]});
    textures.get(name).stages.push(stage);
   }else if(!fields.has(name)){
    let count=extent?Number(extent):1;
    if(!Number.isInteger(count))count=Number(new RegExp('const int '+extent+'\\s*=\\s*(\\d+)').exec(code)?.[1]);
    if(!Number.isInteger(count))throw Error('Unsupported uniform extent '+decl);
    fields.set(name,{name,type,count,array:!!extent});
   }
  }
 }
 let offset=0;
 for(const field of fields.values()){
  const components=scalarComponents(field.type),matrix=field.type.startsWith('mat'),alignment=components>2?16:components*4;
  offset=align(offset,alignment);
  Object.assign(field,{offset,components,stride:align(components*4,alignment)});
  if(matrix)field.count=components;
  offset+=field.array||matrix?field.stride*field.count:4*components;
 }
 const viewportOffset=align(offset,16);
 const block='layout(std430,set=0,binding=0) readonly buffer PortraitState {'+[...fields.values()].map(f=>
  (f.type==='bool'?'uint':f.type)+' u_'+f.name+(f.array?'['+f.count+']':'')+';').join('')+'vec4 clipViewport;};\n';
 const varyings=new Map([...vertex.matchAll(varying)].filter(m=>m[1]==='out').map((m,i)=>[m[3],i]));
 const attrs={};
 let nextAttr=0;
 for(const [stage,code] of [['vert',vertex],['frag',compactMouthSource(fragment,key)]]){
  let source=code.replace('#version 300 es','#version 450\n').replace(/\bprecision\s+[^;]+;/g,'').replace(uniform,'');
  source=source.replace(varying,(raw,direction,type,name,position)=>{
   if(stage==='vert'&&direction==='in'){
    const explicit=/layout\(location\s*=\s*(\d+)\)\s*$/.exec(source.slice(Math.max(0,position-40),position));
    const loc=explicit?Number(explicit[1]):nextAttr;
    attrs[name]=loc;nextAttr=Math.max(nextAttr,loc+1);
    return explicit?raw:'layout(location='+loc+') '+raw;
   }
   const location=stage==='frag'&&direction==='out'?0:varyings.get(name);
   if(location===undefined)throw Error('Missing interface '+name);
   return 'layout(location='+location+') '+raw;
  });
  for(const f of fields.values())source=source.replace(new RegExp('\\b'+f.name+'\\b','g'),f.type==='bool'?'(u_'+f.name+'!=0u)':'u_'+f.name);
  const textureDecl=[...textures.values()].filter(t=>t.stages.includes(stage)).map(t=>{
   source=source.replace(new RegExp('\\b(texture\\w*|texelFetch)\\(\\s*'+t.name+'\\s*,','g'),
    (_,call)=>call+'('+t.type+'(gpu_'+t.name+',samp_'+t.name+'),');
   return 'layout(set=0,binding='+t.binding+') uniform '+t.type.replace('sampler','texture')+' gpu_'+t.name+';\n'+
    'layout(set=0,binding='+(t.binding+1)+') uniform sampler samp_'+t.name+';\n';
  }).join('');
  if(stage==='vert'){
   source=source.replaceAll('gl_VertexID','gl_VertexIndex').replaceAll('gl_InstanceID','gl_InstanceIndex').replace(/void\s+main\s*\(/,'void portraitMain(');
   // Treat texture row zero as the bottom row for every internal surface.
   source+='\nvoid main(){portraitMain();gl_Position.y=-gl_Position.y;gl_Position.z=(gl_Position.z+gl_Position.w)*.5;gl_Position.xy=gl_Position.xy*clipViewport.xy+gl_Position.w*clipViewport.zw;}\n';
  }
  source=source.replace('#version 450\n','#version 450\n'+block+textureDecl);
  const base=join(dir,id+'.'+stage);
  writeFileSync(base+'.glsl',source);
  execFileSync('glslangValidator',['-V','-S',stage,'-o',base+'.spv',base+'.glsl'],{stdio:'inherit'});
  execFileSync(translator,[base+'.spv',base+'.wgsl'],{stdio:'inherit'});
 }
 const load=stage=>readFileSync(join(dir,id+'.'+stage+'.wgsl'),'utf8');
 const sourceKeys=audit.programs[id].sourceKeys;
 const wgsl='diagnostic(off, derivative_uniformity);\n'+load('frag');
 const shaders=process.argv.includes('--neck-prepass')?splitNeckFragment(wgsl):{fragment:wgsl};
 descriptors.push({id,sourceKey:key,...(sourceKeys?{sourceKeys}:{}),mouth:fragment.includes('oralCavityBands')&&fragment.includes('sampler2D restImage'),vertex:load('vert'),...shaders,
  fields:[...fields.values()],textures:[...textures.values()],attributes:attrs,viewportOffset,byteLength:viewportOffset+16});
}
writeFileSync(destination,JSON.stringify({descriptors,variants:audit.variants,constants:audit.constants})+'\n');
} finally {
 rmSync(dir,{recursive:true,force:true});
}
