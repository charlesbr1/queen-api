import {packedProgram,profilesByDigest,sourceLengths} from './shared-mouth-program-data.mjs';

let payload, fragment;
const programs = [];

async function unpackProgram() {
 const bytes=Uint8Array.from(atob(packedProgram),character=>character.charCodeAt(0));
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
 return new Response(stream).json();
}

function assembleFragment(parts, offsets, source) {
 let start=0, index=0;
 return parts.map(part=>{
  if(typeof part==='string')return part;
  start+=offsets[index++];
  return source.slice(start,start+part);
 }).join('');
}

function readCurves(source, width, height, curves) {
 const values=new Float32Array(width*height*2);
 for(const [row,start,end] of curves){
  const base=row*width*2;
  let offset=base+2;
  for(const [,x,y] of source.slice(start,end).matchAll(/vec2\(([^,]+),([^)]+)\)/g)){
   values[offset++]=Number(x);
   values[offset++]=Number(y);
  }
  values[base]=(offset-base-2)/2;
  values[base+1]=values[offset-2];
 }
 return values;
}

/** Only the exact shader sources reviewed against the shared program opt in. */
export async function matchSharedMouthProgram(source) {
 if(!sourceLengths.includes(source.length)||!globalThis.crypto?.subtle||!globalThis.DecompressionStream)return;
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
 const digest=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(!Object.hasOwn(profilesByDigest,digest))return;
 payload??=unpackProgram();
 const index=profilesByDigest[digest];
 const {parts,profiles}=await payload;
 if(!programs[index]){
  const {width,height,variant,offsets,curves}=profiles[index];
  fragment??=assembleFragment(parts,offsets,source);
  programs[index]={width,height,variant,fragment,values:readCurves(source,width,height,curves)};
 }
 return programs[index];
}
