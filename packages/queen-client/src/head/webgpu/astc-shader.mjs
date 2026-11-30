import {colorBlockShader} from './color-block-shader.mjs';

// Invert the trit decoder from the ASTC specification. Prefer the smallest
// code so a partial final group has zeroes in its implicit padding.
function tritCodes() {
 const codes=new Uint8Array(243);
 for(let packed=255;packed>=0;packed--){
  const upper=(packed>>2&7)===7;
  const c=upper?((packed>>5)<<2)|(packed&3):packed&31;
  const pair=packed>>5&3;
  const t4=upper||pair===3?2:packed>>7;
  const t3=upper?2:pair===3?packed>>7:pair;
  const lo=c&3, mid=c>>2&3;
  const t2=lo===3||mid===3?2:c>>4;
  const t1=lo===3?c>>4:Math.min(mid,2);
  const t0=lo===3?Math.min(mid,2):mid===3?lo:Math.min(lo,2);
  codes[t0+3*t1+9*t2+27*t3+81*t4]=packed;
 }
 return codes;
}

function endpointCodes(bits) {
 const span=1<<bits;
 const decoded=Array.from({length:span*3},(_,code)=>{
  const m=code&(span-1);
  const a=m&1?511:0;
  const b=bits===6?((m>>1)<<4)|(m>>5):((m>>1)<<6)|(m>>1);
  return (a&128)|((((code>>bits)*(bits===6?5:22)+b)^a)>>2);
 });
 return Array.from({length:256},(_,value)=>{
  let nearest=0;
  for(let code=1;code<decoded.length;code++){
   if(Math.abs(decoded[code]-value)<Math.abs(decoded[nearest]-value))nearest=code;
  }
  return nearest|(decoded[nearest]<<8);
 });
}

export function astcTables() {
 return Uint32Array.from([...tritCodes(),...endpointCodes(6),...endpointCodes(4)]);
}

export const astcShader=colorBlockShader+`
@group(0) @binding(3) var<storage, read> tables: array<u32>;
const endpoint192Offset=243u;
const endpoint48Offset=499u;
const weights8=array<f32,8>(0.,9.,18.,27.,37.,46.,55.,64.);
const weights16=array<f32,16>(0.,4.,8.,12.,17.,21.,25.,29.,35.,39.,43.,47.,52.,56.,60.,64.);
const channelWeight=vec4<f32>(1.,1.2,.9,1.4);

fn endpoint(value: f32, bitCount: u32) -> u32 {
 let q=u32(clamp(round(value),0.,255.));
 if(bitCount==8u){return q|(q<<8u);}
 if(bitCount==6u){return tables[endpoint192Offset+q];}
 return tables[endpoint48Offset+q];
}
fn weight(index: u32, wide: bool) -> f32 {
 if(wide){return weights16[index]/64.;}
 return weights8[index]/64.;
}
fn emitEndpoints(block: ptr<function,vec4<u32>>, codes: array<u32,8>, bitCount: u32, count: u32) {
 var offset=17u;
 if(bitCount==8u){
  for(var i=0u;i<count;i++){putBits(block,offset,8u,codes[i]);offset+=8u;}
  return;
 }
 let groupWidths=array<u32,5>(2u,2u,1u,2u,1u);
 let radix=array<u32,5>(1u,3u,9u,27u,81u);
 let mask=(1u<<bitCount)-1u;
 for(var start=0u;start<count;start+=5u){
  let end=min(5u,count-start);
  var index=0u;
  for(var i=0u;i<end;i++){index+=(codes[start+i]>>bitCount)*radix[i];}
  var trits=tables[index];
  for(var i=0u;i<end;i++){
   putBits(block,offset,bitCount,codes[start+i]&mask);
   offset+=bitCount;
   let width=groupWidths[i];
   putBits(block,offset,width,trits&((1u<<width)-1u));
   trits>>=width;
   offset+=width;
  }
 }
}

struct Fit {
 cost: f32,
 a: vec4<u32>,
 b: vec4<u32>,
 indices: array<u32,16>,
}

fn fit(pixels: ptr<function,array<vec4<f32>,16>>, lo: vec4<f32>, hi: vec4<f32>,
       bitCount: u32, wide: bool, opaque: bool) -> Fit {
 var best: Fit;
 best.cost=1e20;
 var a=lo;
 var b=hi;
 let maxIndex=select(7u,15u,wide);
 for(var iteration=0u;iteration<2u;iteration++){
  let codeA=vec4<u32>(endpoint(a.r,bitCount),endpoint(a.g,bitCount),endpoint(a.b,bitCount),
   endpoint(select(a.a,255.,opaque),bitCount));
  let codeB=vec4<u32>(endpoint(b.r,bitCount),endpoint(b.g,bitCount),endpoint(b.b,bitCount),
   endpoint(select(b.a,255.,opaque),bitCount));
  let start=vec4<f32>(codeA>>vec4<u32>(8u));
  let delta=vec4<f32>(codeB>>vec4<u32>(8u))-start;
  let axis=delta*channelWeight;
  let inverse=1./max(.001,dot(axis,axis));
  var fitCost=0.;
  var aa=0.;var ab=0.;var bb=0.;
  var ar=vec4<f32>(0.);var br=vec4<f32>(0.);
  var indices: array<u32,16>;
  for(var i=0u;i<16u;i++){
   let c=(*pixels)[i];
   let t=clamp(dot((c-start)*channelWeight,axis)*inverse,0.,1.)*f32(maxIndex);
   let low=u32(t);
   let high=min(low+1u,maxIndex);
   let e0=(start+delta*weight(low,wide)-c)*channelWeight;
   let e1=(start+delta*weight(high,wide)-c)*channelWeight;
   let c0=dot(e0,e0);
   let c1=dot(e1,e1);
   let index=select(high,low,c0<=c1);
   indices[i]=index;
   fitCost+=min(c0,c1);
   let v=weight(index,wide);
   let u=1.-v;
   aa+=u*u;ab+=u*v;bb+=v*v;ar+=u*c;br+=v*c;
  }
  if(fitCost<best.cost){best=Fit(fitCost,codeA,codeB,indices);}
  let det=aa*bb-ab*ab;
  if(det<=.0001){break;}
  a=(ar*bb-br*ab)/det;
  b=(br*aa-ar*ab)/det;
 }
 return best;
}

fn encodeBlock(pixels: ptr<function,array<vec4<f32>,16>>) -> vec4<u32> {
 var lo=vec4<f32>(255.);
 var hi=vec4<f32>(0.);
 var mean=vec4<f32>(0.);
 for(var i=0u;i<16u;i++){
  let c=(*pixels)[i];
  lo=min(lo,c);hi=max(hi,c);mean+=c;
 }
 if(all(lo==hi)){
  let c=vec4<u32>(lo)*257u;
  return vec4<u32>(0xfffffdfcu,0xffffffffu,c.r|(c.g<<16u),c.b|(c.a<<16u));
 }
 mean*=.0625;
 var direction=(hi-lo)*channelWeight;
 for(var iteration=0u;iteration<2u;iteration++){
  var next=vec4<f32>(0.);
  for(var i=0u;i<16u;i++){
   let d=((*pixels)[i]-mean)*channelWeight;
   next+=d*dot(d,direction);
  }
  direction=next/max(.001,length(next));
 }
 var minProjection=0.;
 var maxProjection=0.;
 for(var i=0u;i<16u;i++){
  let p=dot(((*pixels)[i]-mean)*channelWeight,direction);
  minProjection=min(minProjection,p);maxProjection=max(maxProjection,p);
 }
 let a=mean+direction*minProjection/channelWeight;
 let b=mean+direction*maxProjection/channelWeight;
 let opaque=lo.a==255.;
 var endpointBits=select(6u,8u,opaque);
 var best=fit(pixels,a,b,endpointBits,false,opaque);
 var wide=false;
 // 16 weights are useful on high-contrast blocks. Small endpoint errors
 // matter more on smooth colors, where the 8-weight mode already wins.
 if(best.cost>64.){
  let bits16=select(4u,6u,opaque);
  let candidate=fit(pixels,a,b,bits16,true,opaque);
  if(candidate.cost<best.cost){wide=true;endpointBits=bits16;best=candidate;}
 }
 let first=vec3<f32>(best.a.rgb>>vec3<u32>(8u));
 let second=vec3<f32>(best.b.rgb>>vec3<u32>(8u));
 let swap=dot(first-second,vec3<f32>(1.))>0.;
 var codes: array<u32,8>;
 for(var i=0u;i<4u;i++){
  codes[i*2u]=select(best.a[i],best.b[i],swap)&255u;
  codes[i*2u+1u]=select(best.b[i],best.a[i],swap)&255u;
 }
 let mode=select(0x53u,0x242u,wide);
 let cem=select(12u,8u,opaque);
 var block=vec4<u32>(mode|(cem<<13u),0u,0u,0u);
 emitEndpoints(&block,codes,endpointBits,select(8u,6u,opaque));
 let width=select(3u,4u,wide);
 let maxIndex=(1u<<width)-1u;
 for(var i=0u;i<16u;i++){
  let index=select(best.indices[i],maxIndex-best.indices[i],swap);
  putBits(&block,128u-(i+1u)*width,width,reverseBits(index)>>(32u-width));
 }
 return block;
}
`;
