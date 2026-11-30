/** Shared input and output layout for 16-byte GPU color blocks. */
export const colorBlockShader = `
struct ImageSize { width: u32, height: u32, layers: u32, blockPitch: u32 }
@group(0) @binding(0) var<storage, read> input: array<u32>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4<u32>>;
@group(0) @binding(2) var<uniform> size: ImageSize;

fn putBits(block: ptr<function, vec4<u32>>, offset: u32, width: u32, value: u32) {
 let word=offset>>5u;
 let shift=offset&31u;
 (*block)[word] |= value<<shift;
 if(shift+width>32u) { (*block)[word+1u] |= value>>(32u-shift); }
}

@compute @workgroup_size(8,4,1)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
 let bw=(size.width+3u)/4u;
 let bh=(size.height+3u)/4u;
 if(id.x>=bw||id.y>=bh||id.z>=size.layers){return;}
 var pixels: array<vec4<f32>,16>;
 for(var i=0u;i<16u;i++){
  let x=min(size.width-1u,id.x*4u+(i&3u));
  let y=min(size.height-1u,id.y*4u+(i>>2u));
  let word=input[(id.z*size.height+y)*size.width+x];
  pixels[i]=vec4<f32>(vec4<u32>(word,word>>8u,word>>16u,word>>24u)&vec4<u32>(255u));
 }
 output[(id.z*bh+id.y)*size.blockPitch+id.x]=encodeBlock(&pixels);
}
`;
