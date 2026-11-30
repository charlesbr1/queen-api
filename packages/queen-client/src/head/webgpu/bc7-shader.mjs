export const bc7Shader = `
// BC7 mode 6, one 4x4 block per invocation. Interpolate premultiplied RGBA.
struct ImageSize { width: u32, height: u32, layers: u32, blockPitch: u32 }
@group(0) @binding(0) var<storage, read> input: array<u32>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4<u32>>;
@group(0) @binding(2) var<uniform> size: ImageSize;
const weights = array<f32,16>(0.,4.,9.,13.,17.,21.,26.,30.,34.,38.,43.,47.,51.,55.,60.,64.);
const channelWeight = vec4<f32>(1.,1.2,.9,1.4);

fn bits(block: ptr<function,vec4<u32>>, offset: u32, width: u32, value: u32) {
 let word=offset>>5u;
 let shift=offset&31u;
 (*block)[word] |= value<<shift;
 if(shift+width>32u) { (*block)[word+1u] |= value>>(32u-shift); }
}
fn quantize(c: vec4<f32>, p: u32) -> vec4<f32> {
 return clamp(round((c-f32(p))*.5),vec4<f32>(0.),vec4<f32>(127.))*2.+f32(p);
}
fn palette(a: vec4<f32>, b: vec4<f32>, index: u32) -> vec4<f32> {
 return floor((a*(64.-weights[index])+b*weights[index]+32.)/64.);
}
fn selectIndex(c: vec4<f32>, a: vec4<f32>, b: vec4<f32>) -> u32 {
 let d=(b-a)*channelWeight;
 let t=clamp(dot((c-a)*channelWeight,d)/max(.001,dot(d,d)),0.,1.);
 let guess=u32(round(t*15.));
 let first=select(guess,guess-1u,guess>0u);
 let end=min(15u,guess+1u);
 var best=first; var lowest=1e20;
 for(var i=first;i<=end;i++){
  let err=(palette(a,b,i)-c)*channelWeight;
  let cost=dot(err,err);
  if(cost<lowest){best=i;lowest=cost;}
 }
 return best;
}

@compute @workgroup_size(8,4,1)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
 let bw=(size.width+3u)/4u; let bh=(size.height+3u)/4u;
 if(id.x>=bw||id.y>=bh||id.z>=size.layers){return;}
 var pixels: array<vec4<f32>,16>;
 var centre=vec4<f32>(0.);
 var minValue=vec4<f32>(255.);var maxValue=vec4<f32>(0.);
 for(var i=0u;i<16u;i++){
  let x=min(size.width-1u,id.x*4u+(i&3u));
  let y=min(size.height-1u,id.y*4u+(i>>2u));
  let word=input[(id.z*size.height+y)*size.width+x];
  let c=vec4<f32>(vec4<u32>(word,word>>8u,word>>16u,word>>24u)&vec4<u32>(255u));
  pixels[i]=c;centre+=c;minValue=min(minValue,c);maxValue=max(maxValue,c);
 }
 centre/=16.;
 var direction=(maxValue-minValue)*channelWeight;
 for(var iteration=0u;iteration<3u;iteration++){
  var next=vec4<f32>(0.);
  for(var i=0u;i<16u;i++){let d=(pixels[i]-centre)*channelWeight;next+=d*dot(d,direction);}
  direction=next/max(.001,length(next));
 }
 var lo=0.;var hi=0.;
 for(var i=0u;i<16u;i++){let v=dot((pixels[i]-centre)*channelWeight,direction);lo=min(lo,v);hi=max(hi,v);}
 var a=centre+direction*lo/channelWeight;
 var b=centre+direction*hi/channelWeight;
 let opaque=minValue.a==255.;
 var bestA=vec4<f32>(0.);var bestB=vec4<f32>(0.);
 var bestP0=0u;var bestP1=0u;var bestCost=1e20;
 for(var iteration=0u;iteration<3u;iteration++){
  for(var p0=select(0u,1u,opaque);p0<2u;p0++){
   for(var p1=select(0u,1u,opaque);p1<2u;p1++){
    let ca=quantize(a,p0);let cb=quantize(b,p1);
    var cost=0.;
    for(var i=0u;i<16u;i++){
     let index=selectIndex(pixels[i],ca,cb);
     let err=(palette(ca,cb,index)-pixels[i])*channelWeight;
     cost+=dot(err,err);
    }
    if(cost<bestCost){bestCost=cost;bestA=ca;bestB=cb;bestP0=p0;bestP1=p1;}
   }
  }
  var aa=0.;var bb=0.;var ab=0.;
  var ar=vec4<f32>(0.);var br=vec4<f32>(0.);
  for(var i=0u;i<16u;i++){
   let t=weights[selectIndex(pixels[i],bestA,bestB)]/64.;
   let u=1.-t;
   aa+=u*u;bb+=t*t;ab+=u*t;ar+=u*pixels[i];br+=t*pixels[i];
  }
  let determinant=aa*bb-ab*ab;
  if(determinant>.0001){a=(ar*bb-br*ab)/determinant;b=(br*aa-ar*ab)/determinant;}
  if(opaque){a.a=255.;b.a=255.;}
 }
 var indices: array<u32,16>;
 for(var i=0u;i<16u;i++){indices[i]=selectIndex(pixels[i],bestA,bestB);}
 if(indices[0]>=8u){
  let c=bestA;bestA=bestB;bestB=c;
  let p=bestP0;bestP0=bestP1;bestP1=p;
  for(var i=0u;i<16u;i++){indices[i]=15u-indices[i];}
 }
 var block=vec4<u32>(64u,0u,0u,0u);
 let c0=vec4<u32>(bestA)>>vec4<u32>(1u);let c1=vec4<u32>(bestB)>>vec4<u32>(1u);
 for(var i=0u;i<4u;i++){
  bits(&block,7u+i*14u,7u,c0[i]);
  bits(&block,14u+i*14u,7u,c1[i]);
 }
 bits(&block,63u,1u,bestP0);bits(&block,64u,1u,bestP1);bits(&block,65u,3u,indices[0]);
 for(var i=1u;i<16u;i++){bits(&block,68u+(i-1u)*4u,4u,indices[i]);}
 output[(id.z*bh+id.y)*size.blockPitch+id.x]=block;
}
`;
