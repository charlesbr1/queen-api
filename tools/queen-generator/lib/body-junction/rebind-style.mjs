import fs from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {parseQueenContainerV2,decodeQueenContainerChunkV2} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {decodePortraitStyle,validateStyleManifest} from '../../../../packages/queen-client/src/appearance/portrait-style.mjs';
import {decodePortraitHair,validateHairManifest} from '../../../../packages/queen-client/src/appearance/portrait-hair.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {bodyHash} from './author.mjs';
import {assertFreshOutput,writeReviewedAsset} from './output.mjs';

async function containerRows(bytes){
 const {chunks}=parseQueenContainerV2(bytes);
 return Promise.all(chunks.map(async row=>({kind:row.kind,codec:row.codec,alignment:16,logicalBytes:await decodeQueenContainerChunkV2(row)})));
}
const readManifest=rows=>JSON.parse(new TextDecoder().decode(rows[0].logicalBytes));
function setManifest(rows,manifest){
 rows[0].logicalBytes=new TextEncoder().encode(JSON.stringify(manifest));
}
async function recoveredHeadHash(queen,previous=false){
 const decoded=await decodeRuntimePortrait(queen);
 if(!decoded.bodyFoundation)throw Error(previous?'Previous .queen has no body foundation':'Expected a .queen with body foundation');
 const rows=await containerRows(queen),doc=readManifest(rows),end=Math.min(...Object.values(doc.body.images).map(p=>p.chunk));
 if(end+Object.keys(doc.body.images).length!==rows.length)throw Error('Foundation must follow the complete unchanged head');
 doc.version=doc.headVersion;delete doc.body;delete doc.headVersion;setManifest(rows,doc);
 return bodyHash(encodeContainer(rows.slice(0,end)));
}

/** Rebind only with an exact recovered head, optionally authenticating a prior
 * foundation archive. Changed head pixels never acquire a new base identity. */
export async function rebindBodyStyle(queen,style,{previousQueen}={}){
 const sourceHash=await recoveredHeadHash(queen),decodedStyle=await decodePortraitStyle(style);
 if(decodedStyle.manifest.baseSha256!==sourceHash){
  if(!previousQueen||decodedStyle.manifest.baseSha256!==bodyHash(previousQueen))throw Error('Style is not bound to the exact recovered head archive');
  if(await recoveredHeadHash(previousQueen,true)!==sourceHash)throw Error('Previous .queen does not contain the exact recovered head archive');
 }
 const out=await containerRows(style),manifest=readManifest(out);
 manifest.baseSha256=bodyHash(queen);validateStyleManifest(manifest);setManifest(out,manifest);
 const bytes=encodeContainer(out);await decodePortraitStyle(bytes);return {bytes,sourceHash,newBaseSha256:manifest.baseSha256};
}

/** Copy an independent haircut onto a foundation that wraps its exact head. */
export async function rebindBodyHair(queen,hair){
 const sourceHash=await recoveredHeadHash(queen),{manifest}=await decodePortraitHair(hair);
 if(manifest.baseSha256!==sourceHash)throw Error('Haircut is not bound to the exact recovered head archive');
 const rows=await containerRows(hair);
 manifest.baseSha256=bodyHash(queen);
 validateHairManifest(manifest);
 setManifest(rows,manifest);
 const bytes=encodeContainer(rows);
 await decodePortraitHair(bytes);
 return bytes;
}
if(process.argv[1]===new URL(import.meta.url).pathname){
 const {values:v}=parseArgs({options:Object.fromEntries(['base','makeup','out','previous-base'].map(k=>[k,{type:'string'}]))});for(const k of['base','makeup','out'])if(!v[k])throw Error('Missing --'+k);
 if(!v.makeup.endsWith('.makeup')||!v.out.endsWith('.makeup'))throw Error('Input and output must be .makeup files');
 await assertFreshOutput(v.out);
 const r=await rebindBodyStyle(await fs.readFile(v.base),await fs.readFile(v.makeup),{previousQueen:v['previous-base']?await fs.readFile(v['previous-base']):undefined});
 await writeReviewedAsset(v.out,r.bytes,{bytes:r.bytes.length,sha256:bodyHash(r.bytes),sourceHeadSha256:r.sourceHash,baseSha256:r.newBaseSha256,exactHeadMatch:true});console.log(JSON.stringify({bytes:r.bytes.length,exactHeadMatch:true}));
}
