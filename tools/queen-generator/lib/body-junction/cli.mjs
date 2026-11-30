import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {bodyHash,prepareBodyRecipe,preparedFoundation,appendBodyFoundation,encodeGarment} from './author.mjs';
import {assertFreshOutput,writeReviewedAsset} from './output.mjs';
export async function main(args){
 const {positionals,values:v}=parseArgs({args,allowPositionals:true,options:Object.fromEntries(['base','recipe','out','python'].map(k=>[k,{type:'string'}]))});
 const command=positionals[0];if(positionals.length!==1||!['inventory','foundation','garment'].includes(command))throw Error('Expected inventory, foundation or garment');
 if(command==='inventory'){
  for(const name of['base','out'])if(!v[name])throw Error('Missing --'+name);
  const base=await fs.readFile(v.base),d=await decodeRuntimePortrait(base);await fs.mkdir(v.out,{recursive:false});
  const files={portrait:'portrait.webp',hairSupport:'hair-support.rg8',rim:'hair-rim.u8'};
  await fs.writeFile(path.join(v.out,files.portrait),d.media[0].image,{flag:'wx'});await fs.writeFile(path.join(v.out,files.hairSupport),d.hairVolume.fiber.pixels,{flag:'wx'});await fs.writeFile(path.join(v.out,files.rim),d.hairVolume.rim.pixels,{flag:'wx'});
  for(const[i,p]of d.hairVolume.media.entries())await fs.writeFile(path.join(v.out,'hair-volume-'+i+'.webp'),p.image,{flag:'wx'});
  const inventory={schema:'queen.body.inventory.v1',baseSha256:bodyHash(base),portraitRgbSha256:d.manifest.sources[0].rgbSha256,size:d.manifest.size,landmarks:d.manifest.motionRig.landmarks,files,bodyFoundation:d.bodyFoundation?.manifest??null,nativeReplacementMinimumY:640};
  await fs.writeFile(path.join(v.out,'inventory.json'),JSON.stringify(inventory,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({baseSha256:inventory.baseSha256,portraitRgbSha256:inventory.portraitRgbSha256}));return;
 }
 for(const name of['base','recipe','out','python'])if(!v[name])throw Error('Missing --'+name);
 if(!v.out.endsWith(command==='foundation'?'.queen':'.draft.body'))throw Error('Expected .queen or .draft.body output');
 await assertFreshOutput(v.out);
 const base=await fs.readFile(v.base),d=await decodeRuntimePortrait(base),p=await prepareBodyRecipe(v.recipe,{python:v.python,baseSha256:bodyHash(base),portraitRgbSha256:d.manifest.sources[0].rgbSha256});
 if(p.recipe.schema!==(command==='foundation'?'queen.body.foundation.recipe.v1':'queen.body.garment.recipe.v1'))throw Error('Wrong body recipe role');
 const bytes=command==='foundation'?await appendBodyFoundation(base,preparedFoundation(p)):await encodeGarment(base,p);
 const report={schema:'queen.body.authoring-report.v1',command,file:path.basename(v.out),bytes:bytes.length,sha256:bodyHash(bytes),sourceQueenSha256:bodyHash(base),recipeSha256:p.recipeSha256,encoding:p.encoding,reviewState:'draft'};
 await writeReviewedAsset(v.out,bytes,report);console.log(JSON.stringify(report));
}
if(process.argv[1]===new URL(import.meta.url).pathname)await main(process.argv.slice(2));
