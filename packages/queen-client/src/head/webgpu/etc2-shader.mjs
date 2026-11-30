import {colorBlockShader} from './color-block-shader.mjs';

export const etc2Shader=colorBlockShader+`
// ETC2 RGBA consists of one EAC alpha word and one ETC2 RGB word.
const alphaTable=array<vec4<i32>,32>(
 vec4i(-3,-6,-9,-15),vec4i(2,5,8,14), vec4i(-3,-7,-10,-13),vec4i(2,6,9,12),
 vec4i(-2,-5,-8,-13),vec4i(1,4,7,12), vec4i(-2,-4,-6,-13),vec4i(1,3,5,12),
 vec4i(-3,-6,-8,-12),vec4i(2,5,7,11), vec4i(-3,-7,-9,-11),vec4i(2,6,8,10),
 vec4i(-4,-7,-8,-11),vec4i(3,6,7,10), vec4i(-3,-5,-8,-11),vec4i(2,4,7,10),
 vec4i(-2,-6,-8,-10),vec4i(1,5,7,9), vec4i(-2,-5,-8,-10),vec4i(1,4,7,9),
 vec4i(-2,-4,-8,-10),vec4i(1,3,7,9), vec4i(-2,-5,-7,-10),vec4i(1,4,6,9),
 vec4i(-3,-4,-7,-10),vec4i(2,3,6,9), vec4i(-1,-2,-3,-10),vec4i(0,1,2,9),
 vec4i(-4,-6,-8,-9),vec4i(3,5,7,8), vec4i(-3,-5,-7,-9),vec4i(2,4,6,8));
const rgbTable=array<vec4<i32>,8>(
 vec4i(2,8,-2,-8),vec4i(5,17,-5,-17),vec4i(9,29,-9,-29),vec4i(13,42,-13,-42),
 vec4i(18,60,-18,-60),vec4i(24,80,-24,-80),vec4i(33,106,-33,-106),vec4i(47,183,-47,-183));
const rgbWeight=vec3f(1.,1.2,.9);

fn reverseBytes(x: u32) -> u32 {
 return (x<<24u)|((x&0xff00u)<<8u)|((x>>8u)&0xff00u)|(x>>24u);
}
fn alphaWord(pixels: ptr<function,array<vec4<f32>,16>>) -> vec2<u32> {
 var lo=255;
 var hi=0;
 var sum=0;
 var intermediate=false;
 for(var i=0u;i<16u;i++){
  let a=i32((*pixels)[i].a);
  lo=min(lo,a);hi=max(hi,a);sum+=a;
  intermediate=intermediate||(a>0&&a<255);
 }
 if(lo==hi){return vec2u(u32(lo),0u);}
 var bestCost=2147483647;
 var bestBase=128u;
 var bestTable=0u;
 var bestMult=15u;
 var bestIndices: array<u32,16>;
 if(!intermediate){
  for(var i=0u;i<16u;i++){bestIndices[i]=select(3u,7u,(*pixels)[i].a==255.);}
 }else{
  for(var table=0u;table<16u;table++){
   let negative=alphaTable[table*2u];
   let positive=alphaTable[table*2u+1u];
   let span=positive.w-negative.w;
   let guess=clamp(i32(round(f32(hi-lo)/f32(span))),1,15);
   for(var mult=max(1,guess-1);mult<=min(15,guess+1);mult++){
    let centred=(lo+hi-mult*(positive.w+negative.w))/2;
    for(var variant=0u;variant<2u;variant++){
     let base=clamp(select(centred,sum/16,variant==1u),0,255);
     let minus=clamp(base+negative*mult,vec4i(0),vec4i(255));
     let plus=clamp(base+positive*mult,vec4i(0),vec4i(255));
     var cost=0;
     var indices: array<u32,16>;
     for(var i=0u;i<16u;i++){
      let a=i32((*pixels)[i].a);
      let below=abs(minus-a);
      let above=abs(plus-a);
      var error=256;
      var index=0u;
      for(var j=0u;j<4u;j++){
       if(below[j]<error){error=below[j];index=j;}
       if(above[j]<error){error=above[j];index=j+4u;}
      }
      cost+=error*error;
      indices[i]=index;
     }
     if(cost<bestCost){
      bestCost=cost;bestBase=u32(base);bestTable=table;bestMult=u32(mult);bestIndices=indices;
     }
    }
   }
  }
 }
 var bits=vec4u(0u,(bestBase<<24u)|(bestMult<<20u)|(bestTable<<16u),0u,0u);
 for(var i=0u;i<16u;i++){
  let columnMajor=(i&3u)*4u+(i>>2u);
  putBits(&bits,45u-columnMajor*3u,3u,bestIndices[i]);
 }
 return vec2u(reverseBytes(bits.y),reverseBytes(bits.x));
}

struct RgbFit { cost: f32, head: u32, tail: u32 }
fn overflowTag(channel: u32) -> u32 {
 let base=i32(channel>>3u);
 let delta=i32(channel&3u);
 return select(0xe0u,4u,base+delta<4);
}
fn planar(pixels: ptr<function,array<vec4<f32>,16>>) -> RgbFit {
 var mean=vec3f(0.);
 var dx=vec3f(0.);
 var dy=vec3f(0.);
 for(var i=0u;i<16u;i++){
  let c=(*pixels)[i].rgb;
  mean+=c;
  dx+=c*(f32(i&3u)-1.5);dy+=c*(f32(i>>2u)-1.5);
 }
 dx*=.05;dy*=.05;
 let origin=mean/16.-1.5*(dx+dy);
 let steps=vec3f(63.,127.,63.)/255.;
 let a=vec3u(round(clamp(origin,vec3f(0.),vec3f(255.))*steps));
 let h=vec3u(round(clamp(origin+4.*dx,vec3f(0.),vec3f(255.))*steps));
 let v=vec3u(round(clamp(origin+4.*dy,vec3f(0.),vec3f(255.))*steps));
 let shift=vec3u(2u,1u,2u);
 let expand=vec3u(4u,6u,4u);
 let aa=vec3f((a<<shift)|(a>>expand));
 let hh=vec3f((h<<shift)|(h>>expand));
 let vv=vec3f((v<<shift)|(v>>expand));
 var cost=0.;
 for(var i=0u;i<16u;i++){
  let decoded=clamp(floor(aa+((hh-aa)*f32(i&3u)+(vv-aa)*f32(i>>2u))*.25+.5),vec3f(0.),vec3f(255.));
  let e=(decoded-(*pixels)[i].rgb)*rgbWeight;
  cost+=dot(e,e);
 }
 var red=(a.r<<1u)|(a.g>>6u);
 var green=((a.g&63u)<<1u)|(a.b>>5u);
 var blue=(a.b&24u)|((a.b>>1u)&3u);
 // Three reserved high bits and bit 2 force the blue differential
 // to overflow. Red and green must remain valid.
 let rd=i32(red&3u)-i32(red&4u);
 let gd=i32(green&3u)-i32(green&4u);
 if(i32(red>>3u)+rd<0){red|=128u;}
 if(i32(green>>3u)+gd<0){green|=128u;}
 blue|=overflowTag(blue);
 let byte3=((a.b&1u)<<7u)|((h.r&62u)<<1u)|2u|(h.r&1u);
 return RgbFit(cost,(red<<24u)|(green<<16u)|(blue<<8u)|byte3,
  (h.g<<25u)|(h.b<<19u)|(v.r<<13u)|(v.g<<6u)|v.b);
}

struct SubFit { cost: f32, table: u32, indices: u32, base: vec3<u32> }
fn fitSub(pixels: ptr<function,array<vec4<f32>,16>>, start: u32, flip: bool,
          base: vec3<u32>, differential: bool, refine: bool) -> SubFit {
 var best=SubFit(1e20,0u,0u,base);
 let bitShift=select(4u,3u,differential);
 let step=select(17.,8.2258,differential);
 let maxBase=vec3u(select(15u,31u,differential));
 for(var table=0u;table<8u;table++){
  let mods=rgbTable[table];
  var q=base;
  for(var iteration=0u;iteration<select(1u,2u,refine);iteration++){
   let expanded=vec3f((q<<vec3u(bitShift))|(q>>vec3u(8u-2u*bitShift)));
   var cost=0.;
   var indices=0u;
   var total=vec3f(0.);
   for(var j=0u;j<8u;j++){
    let i=start+select((j&1u)+(j>>1u)*4u,j,flip);
    let p=(*pixels)[i].rgb;
    var lowest=1e20;
    var index=0u;
    for(var k=0u;k<4u;k++){
     let d=(clamp(expanded+f32(mods[k]),vec3f(0.),vec3f(255.))-p)*rgbWeight;
     let e=dot(d,d);
     if(e<lowest){lowest=e;index=k;}
    }
    cost+=lowest;
    total+=p-f32(mods[index]);
    let shift=(i&3u)*4u+(i>>2u);
    indices|=((index&1u)<<shift)|((index>>1u)<<(shift+16u));
   }
   if(cost<best.cost){best=SubFit(cost,table,indices,q);}
   let next=vec3u(clamp(round(total/(8.*step)),vec3f(0.),vec3f(maxBase)));
   if(all(next==q)){break;}
   q=next;
  }
 }
 return best;
}

fn encodeBlock(pixels: ptr<function,array<vec4<f32>,16>>) -> vec4<u32> {
 let alpha=alphaWord(pixels);
 var best=planar(pixels);
 if(best.cost>16.){
  for(var flip=0u;flip<2u;flip++){
   let offset=select(2u,8u,flip==1u);
   var meanA=vec3f(0.);
   var meanB=vec3f(0.);
   for(var j=0u;j<8u;j++){
    let i=select((j&1u)+(j>>1u)*4u,j,flip==1u);
    meanA+=(*pixels)[i].rgb;meanB+=(*pixels)[i+offset].rgb;
   }
   let u=fitSub(pixels,0u,flip==1u,vec3u(round(meanA/(8.*17.))),false,true);
   let v=fitSub(pixels,offset,flip==1u,vec3u(round(meanB/(8.*17.))),false,true);
   if(u.cost+v.cost<best.cost){
    let fields=(u.base<<vec3u(4u))|v.base;
    best=RgbFit(u.cost+v.cost,(fields.r<<24u)|(fields.g<<16u)|(fields.b<<8u)|(u.table<<5u)|(v.table<<2u)|flip,
     u.indices|v.indices);
   }
   let a=vec3u(round(meanA*(31./(255.*8.))));
   let b=vec3u(round(meanB*(31./(255.*8.))));
   let delta=vec3i(b)-vec3i(a);
   if(all(delta>=vec3i(-4))&&all(delta<=vec3i(3))){
    let p=fitSub(pixels,0u,flip==1u,a,true,false);
    let q=fitSub(pixels,offset,flip==1u,b,true,false);
    if(p.cost+q.cost<best.cost){
     let fields=(a<<vec3u(3u))|(vec3u(delta)&vec3u(7u));
     best=RgbFit(p.cost+q.cost,(fields.r<<24u)|(fields.g<<16u)|(fields.b<<8u)|(p.table<<5u)|(q.table<<2u)|2u|flip,
      p.indices|q.indices);
    }
   }
  }
 }
 return vec4u(alpha,reverseBytes(best.head),reverseBytes(best.tail));
}
`;
