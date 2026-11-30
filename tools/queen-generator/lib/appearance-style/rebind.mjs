import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseArgs,promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {tmpdir} from 'node:os';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {decodePortraitStyle,validateStyleManifest,assertStyleBaseSupport} from '../../../../packages/queen-client/src/appearance/portrait-style.mjs';
import {parseQueenContainerV2,decodeQueenContainerChunkV2} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {describeAuthoringMedia} from './authoring-media.mjs';
import {assertNewStyleFiles} from './output-files.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
/** Retain pigments only if every painted source image is byte-identical.
 * A changed base returns to draft for visual review; changed pixels need repainting. */
export async function rebindPortraitMakeup(queen,makeup){
 const decoded=await decodeRuntimePortrait(queen),style=await decodePortraitStyle(makeup),baseHash=hash(queen);
 assertStyleBaseSupport(decoded,style.variants.map(v=>v.category));
 const qc=parseQueenContainerV2(queen),doc=JSON.parse(new TextDecoder().decode(await decodeQueenContainerChunkV2(qc.chunks[0]))),media=describeAuthoringMedia(doc,decoded);
 let bindings=0;const checked=new Map();
 for(const variant of style.variants){const v=await decodePortraitStyle(makeup,{variant:variant.id});for(const patch of v.patches){
  const key=patch.group+':'+patch.index;if(!checked.has(key)){const source=media.find(m=>m.group===patch.group&&m.index===patch.index);if(!source)throw Error('Painted material missing: '+key);checked.set(key,hash(await decodeQueenContainerChunkV2(qc.chunks[source.chunk])));}
  if(checked.get(key)!==patch.baseImageSha256)throw Error('Painted source changed; repaint and review '+key+' before rebinding makeup');bindings++;
 }}
 const c=parseQueenContainerV2(makeup),rows=await Promise.all(c.chunks.map(async ch=>({kind:ch.kind,codec:ch.codec,alignment:ch.alignment,logicalBytes:await decodeQueenContainerChunkV2(ch)}))),m=JSON.parse(new TextDecoder().decode(rows[0].logicalBytes)),changed=m.baseSha256!==baseHash;
 m.baseSha256=baseHash;if(changed)for(const v of m.version===2?m.variants:[m])v.reviewState='draft';validateStyleManifest(m);rows[0].logicalBytes=new TextEncoder().encode(JSON.stringify(m));const bytes=encodeContainer(rows),out=await decodePortraitStyle(bytes);
 return{bytes,report:{schema:'queen.makeup.rebind-report.v1',sha256:hash(bytes),bytes:bytes.length,baseSha256:baseHash,previousBaseSha256:style.manifest.baseSha256,sourceMakeupSha256:hash(makeup),paintedImagesExact:true,patchPayloadsExact:true,bindings,variants:out.variants,defaultVariant:out.defaultVariant,requiresVisualReview:out.variants.some(v=>v.reviewState==='draft')}};
}
export async function main(args){
 const{values:v}=parseArgs({args,options:Object.fromEntries(['base','makeup','out','python'].map(k=>[k,{type:'string'}]))});for(const k of['base','makeup','out'])if(!v[k])throw Error('Use --base CURRENT.queen --makeup PREVIOUS.makeup --out NEW.draft.makeup');
 if(!v.makeup.endsWith('.makeup')||!v.out.endsWith('.makeup'))throw Error('Input and output must be .makeup files');await assertNewStyleFiles(v.out);
 const result=await rebindPortraitMakeup(await fs.readFile(v.base),await fs.readFile(v.makeup));if(result.report.requiresVisualReview&&!v.out.endsWith('.draft.makeup'))throw Error('Refreshed makeup requires .draft.makeup');if(result.report.variants.some(x=>x.category==='mouth')&&!v.python)throw Error('--python is required to verify whole labial coverage before publishing refreshed mouth makeup');
 if(v.python){const work=await fs.mkdtemp(path.join(tmpdir(),'queen-makeup-rebind-'));try{const file=path.join(work,'check.draft.makeup');await fs.writeFile(file,result.bytes);await promisify(execFile)(process.execPath,[path.join(import.meta.dirname,'cli.mjs'),'--base',path.resolve(v.base),'--check',file,'--python',path.resolve(v.python)],{maxBuffer:1024*1024});result.report.pixelValidation=true;}finally{await fs.rm(work,{recursive:true,force:true});}}
 await assertNewStyleFiles(v.out);
 await fs.writeFile(v.out,result.bytes,{flag:'wx'});await fs.writeFile(v.out+'.json',JSON.stringify(result.report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result.report));
}
if(process.argv[1]===path.resolve(import.meta.filename))await main(process.argv.slice(2));
