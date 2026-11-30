import assert from 'node:assert/strict';

const headName='headAt_u0028_vf2_u003b_f1_u003b';
const nativeHeadName='nativeHeadAt_u0028_vf2_u003b_f1_u003b';
const functions=/^fn (\w+)\([^\n]*\) [^\n]*\{\n[\s\S]*?^\}\n?/gm;
const head=/^fn headAt_\w+\([^\n]*\) -> vec4<f32> \{\n[\s\S]*?^\}/m;
const entry=/@fragment\s+fn main\(@location\(0\) uv: vec2<f32>, @builtin\(position\) gl_FragCoord: vec4<f32>, @location\(1\) photoGain: f32\) -> @location\(0\) vec4<f32> \{\n[\s\S]*?^\}/m;

function replace(code,pattern,replacement){
 assert.match(code,pattern);
 return code.replace(pattern,()=>replacement);
}

function reachableFunctions(code){
 const definitions=new Map([...code.matchAll(functions)].map(([definition,name])=>[name,definition]));
 const reachable=new Set(),pending=['main'];
 while(pending.length){
  const name=pending.pop();
  if(reachable.has(name)||!definitions.has(name))continue;
  reachable.add(name);
  for(const [,callee] of definitions.get(name).matchAll(/\b(\w+)\s*\(/g))pending.push(callee);
 }
 return code.replace(functions,(definition,name)=>reachable.has(name)?definition:'');
}

// Naga emits function pointers for GLSL inputs. Keep only the read-only
// parameters whose calls pass function locals.
function passInputsByValue(source){
 const definition=/^fn (\w+)\((.*)\)([^\n]*) \{\n([\s\S]*?)^\}/gm;
 const converted=new Map();
 for(const [,name,args,,body] of source.matchAll(definition)){
  const parameters=[...args.matchAll(/(\w+): ptr<function, (\w+(?:<\w+>)?)>/g)];
  if(!parameters.length||parameters.map(p=>p[0]).join(', ')!==args)continue;
  let next=body,readOnly=true;
  for(const [,parameter] of parameters){
   const read=new RegExp('\\(\\*'+parameter+'\\)','g');
   const use=new RegExp('\\b'+parameter+'\\b');
   const write=new RegExp('\\(\\*'+parameter+'\\)(?:(?:\\[[^\\n;]+?\\])|(?:\\.\\w+))*\\s*(?:[+*/%&|^-]?=(?!=)|\\+\\+|--)');
   if(write.test(body)||use.test(body.replace(read,''))){readOnly=false;break;}
   next=next.replace(read,parameter);
  }
  if(!readOnly)continue;
  const calls=new RegExp('\\b'+name+'\\(('+parameters.map(()=> '\\(&\\w+\\)').join(', ')+')\\)','g');
  if([...source.matchAll(calls)].length!==[...source.matchAll(new RegExp('\\b'+name+'\\(','g'))].length-1)continue;
  converted.set(name,{args:parameters.map(([,parameter,type])=>parameter+': '+type).join(', '),body:next,calls});
 }
 source=source.replace(definition,(_all,name,args,result,body)=>{
  const transform=converted.get(name);
  return 'fn '+name+'('+(transform?.args??args)+')'+result+' {\n'+(transform?.body??body)+'}';
 });
 for(const [name,{calls}] of converted){
  source=source.replace(calls,(_,args)=>name+'('+args.replace(/\(&([\w]+)\)/g,'$1')+')');
 }
 return source;
}

function factorNeckSamples(code){
 const pattern=/^fn extendUpperNeck_.*\n[\s\S]*?^\}/m;
 const original=code.match(pattern)?.[0];
 assert.ok(original);
 const donor=original.match(/    let \w+ = donorX;\n    let \w+ = donorY;\n    param_212 = .*?\n    donor_6 = \w+;\n/s);
 const reference=original.match(/        let (\w+) = unnamed.u_neckContactCleanRim;\n        if \(\1 != 0u\) \{\n            .*?\n        nearby = \w+;\n/s);
 assert.ok(donor?.[0].includes(nativeHeadName)&&reference?.[0].includes(nativeHeadName));
 const loop=`
    let needReference = unnamed.u_neckContactFeather != 0u && unnamed.u_neckContactFollowPhoto == 0u;
    if needReference {
        if unnamed.u_neckContactCleanRim != 0u {
            reference_1 = vec2f(unnamed.u_neckSkinContact.x -
                side_15 * (unnamed.u_neckSkinContact.w + 8f), (*pixel_13).y + 26f);
        } else {
            reference_1 = (*pixel_13) + vec2f(-side_15 * 12f, 8f);
        }
    }
    let count = 1u + u32(needReference);
    for (var tap = 0u; tap < count; tap++) {
        var point = select(vec2f(donorX, donorY), reference_1, tap != 0u);
        var coverage: f32;
        let color = ${nativeHeadName}(&point, &coverage);
        if tap == 0u { donor_6 = color; }
        else { nearby = color; }
    }
`;
 return code.replace(original,original.replace(reference[0],'').replace(donor[0],loop));
}

export function splitNeckFragment(code,{extendedBody=false}={}){
 if(!code.includes('fn '+nativeHeadName))return {fragment:code};
 const reader=`@group(0) @binding(21) var neckColor: texture_2d<f32>;
fn ${headName}(pixel: ptr<function, vec2<f32>>, garmentVisibility: ptr<function, f32>) -> vec4<f32> {
    let xy=vec2<i32>(gl_FragCoord_1.xy);
    let color=textureLoad(neckColor,xy,0);
    *garmentVisibility=color.a;
    return color;
}`;
 const prepass=`@fragment
fn main(@location(0) uv: vec2<f32>, @builtin(position) gl_FragCoord: vec4<f32>, @location(1) photoGain: f32) -> @location(0) vec4<f32> {
    uv_6 = uv;
    gl_FragCoord_1 = gl_FragCoord;
    photoGain_1 = photoGain;
    var pixel = uv * unnamed.u_bodySize;
    if ${extendedBody?'unnamed.u_mode == 7i || ':''}unnamed.u_mode == 8i {
        pixel = vec2<f32>(gl_FragCoord.x * unnamed.u_portraitPixelScale,
            unnamed.u_bodySize.y - gl_FragCoord.y * unnamed.u_portraitPixelScale);
    }
    var visibility: f32;
    let color = ${headName}(&pixel,&visibility);
    if unnamed.u_mode == 6i { return vec4<f32>(0f,0f,0f,visibility); }
    return color;
}`;
 return {
  fragment:reachableFunctions(replace(code,head,reader)),
  neckFragment:passInputsByValue(reachableFunctions(replace(extendedBody?code:factorNeckSamples(code),entry,prepass))),
  ...(extendedBody?{neckShirtFacing:true}:{}),
 };
}
