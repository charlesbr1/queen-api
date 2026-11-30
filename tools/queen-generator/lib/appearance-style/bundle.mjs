import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import {decodePortraitStyle,validateStyleManifest,STYLE_LIMITS} from '../../../../packages/queen-client/src/appearance/portrait-style.mjs';
import {QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {assertNewStyleFiles} from './output-files.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const need=(v,m)=>{if(!v)throw Error(m);};

/** Merge already-reviewed variants; preserve each status and deduplicate payloads. */
export async function bundlePortraitStyles(inputs,{defaultVariant}={}){
 need(Array.isArray(inputs)&&inputs.length>0,'At least one style is required');
 need(inputs.length<=STYLE_LIMITS.variants,'Too many input styles');
 // A pack is decoded once per variant below. Hold one immutable snapshot of
 // every input so later passes cannot read a different caller-owned buffer.
 inputs=inputs.map(bytes=>{
  need((bytes instanceof ArrayBuffer||ArrayBuffer.isView(bytes))&&bytes.byteLength>0&&bytes.byteLength<=STYLE_LIMITS.bytes,'Invalid style input size');
  return bytes instanceof ArrayBuffer?new Uint8Array(bytes.slice(0)):new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength).slice();
 });
 const chunks=[null],variants=[],payloads=new Map(),ids=new Set();let baseSha256;
 for(const bytes of inputs){
  const first=await decodePortraitStyle(bytes);
  baseSha256??=first.manifest.baseSha256;
  need(first.manifest.baseSha256===baseSha256,'Styles belong to different .queen files');
  for(const item of first.variants){
   need(!ids.has(item.id),'Duplicate variant id: '+item.id);ids.add(item.id);
   const decoded=item.id===first.manifest.id?first:await decodePortraitStyle(bytes,{variant:item.id});
   const {id,name,category,reviewState,provenance}=decoded.manifest,patches=[];
   for(const patch of decoded.patches){
    const key=hash(patch.image);let chunk=payloads.get(key);
    if(chunk===undefined){chunk=chunks.length;payloads.set(key,chunk);chunks.push({kind:K.webp,codec:C.raw,alignment:16,logicalBytes:patch.image});}
    const {image,...binding}=patch;patches.push({...binding,chunk});
   }
   variants.push({id,name,category,reviewState,provenance,patches});
  }
 }
 const manifest=validateStyleManifest({schema:'queen.appearance.makeup',version:2,baseSha256,operation:'replace-rgb-preserve-alpha-v1',defaultVariant:defaultVariant??variants[0].id,variants});
 chunks[0]={kind:K.manifest,codec:C.gzip,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(manifest))};
 const bytes=encodeContainer(chunks);await decodePortraitStyle(bytes);
 return {bytes,manifest,report:{sha256:hash(bytes),bytes:bytes.length,baseSha256,defaultVariant:manifest.defaultVariant,variants:variants.map(v=>({id:v.id,category:v.category,reviewState:v.reviewState,patches:v.patches.length})),imageChunks:chunks.length-1,geometryIncluded:false,fullPortraitsIncluded:false}};
}
export async function main(args){
 const {values:v}=parseArgs({args,strict:true,options:{input:{type:'string',multiple:true},out:{type:'string'},default:{type:'string'},help:{type:'boolean'}}});
 if(v.help){console.log('queen:makeup:bundle --input FIRST.makeup --input SECOND.makeup --out MAKEUPS.makeup [--default VARIANT_ID]\nVariants keep their own review status. Bundles with any draft require .draft.makeup.');return;}
 need(typeof v.out==='string'&&v.out.endsWith('.makeup'),'--out FILE.makeup is required');
 need((v.input??[]).every(f=>f.endsWith('.makeup')),'Inputs must be .makeup files');
 const out=path.resolve(v.out);await assertNewStyleFiles(out);
 const result=await bundlePortraitStyles(await Promise.all((v.input??[]).map(p=>fs.readFile(path.resolve(p)))),{defaultVariant:v.default});
 need(!result.manifest.variants.some(v=>v.reviewState==='draft')||v.out.endsWith('.draft.makeup'),'A bundle containing draft variants must end in .draft.makeup');
 await assertNewStyleFiles(out);
 await fs.writeFile(out,result.bytes,{flag:'wx'});
 await fs.writeFile(out+'.json',JSON.stringify(result.report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(result.report,null,2));
}
if(process.argv[1]===import.meta.filename)main(process.argv.slice(2)).catch(e=>{console.error(e.stack);process.exitCode=1;});
