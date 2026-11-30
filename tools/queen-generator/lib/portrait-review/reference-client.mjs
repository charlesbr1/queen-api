import fs from 'node:fs/promises';
import path from 'node:path';
import {constants} from 'node:fs';
import {fileRecord,readJson,noLinks,within} from '../photo-pipeline/lib/files.mjs';

/** Current-build reviews must bind the source-built bundle and its complete
 * declared module graph. A convenient dist file is not evidence of freshness.
 * Historical reviews continue to use their explicit frozen reader descriptor. */
export async function currentSourceClient({referenceRoot,sourceBinding,clientPath}) {
 if(!referenceRoot||!sourceBinding)throw Error('Current source reader requires an explicit bundle/module binding');
 const root=path.resolve(referenceRoot),loaded=await readJson(path.resolve(sourceBinding)),v=loaded.value;
 if(!within(root,loaded.record.path)||v.kind!=='queen.frozen-public-reader.v1'||!Array.isArray(v.modules)||!v.modules.length)
  throw Error('Current source reader requires a frozen bundle and module graph');
 const check=async r=>{if(!r||!path.isAbsolute(r.path??'')||!within(root,r.path))throw Error('Source reader module escaped the project');return fileRecord(r.path,{expected:r});};
 let client=await check(v.reader);const seen=new Set();
 if(clientPath)client=await check({...client,path:path.resolve(clientPath)});
 for(const module of v.modules){if(seen.has(module.path))throw Error('Duplicate source reader module');seen.add(module.path);await check(module);}
 for(const required of ['packages/queen-client/src/index.ts','packages/queen-client/src/head/stable-appearance/observed-head-build-identity.mjs'])
  if(!seen.has(path.join(root,required)))throw Error('Current source reader lacks its public entry or build identity');
 return {client,sourceBinding:loaded.record,modules:v.modules,currentSource:true};
}

/** Snapshot a verified reader before rendering, so concurrent builds cannot
 * replace the client midway through a reference/candidate comparison. The optional
 * standalone speech bundle also pins articulation to that validated reader. */
export async function bindReferenceClient({referenceRoot,descriptor,outputDir,currentSource=false,sourceBinding}) {
 let source,descriptorRecord,speechSource,sourceProof;
 if(currentSource||sourceBinding){
  if(descriptor)throw Error('Choose a current source binding or a historical reader descriptor');
  sourceProof=await currentSourceClient({referenceRoot,sourceBinding});source=sourceProof.client;
 } else if(descriptor){
  const loaded=await readJson(descriptor);descriptorRecord=loaded.record;
  if(loaded.value.schema!=='queen.reference-client.v1'||!path.isAbsolute(loaded.value.client?.path??'')||
     !/^[a-f0-9]{64}$/.test(loaded.value.client.sha256)||!Number.isSafeInteger(loaded.value.client.bytes)||loaded.value.client.bytes<1)
   throw Error('A hash-bound reference client descriptor is required');
  source=await fileRecord(loaded.value.client.path,{expected:loaded.value.client});
  if(loaded.value.speech !== undefined){
   const speech=loaded.value.speech;
   if(!path.isAbsolute(speech?.path??'')||!/^[a-f0-9]{64}$/.test(speech.sha256)||
      !Number.isSafeInteger(speech.bytes)||speech.bytes<1)throw Error('A hash-bound reference speech descriptor is required');
   speechSource=await fileRecord(speech.path,{expected:speech});
  }
 } else source=await fileRecord(path.join(referenceRoot,'packages/queen-client/dist/index.js'));
 const folder=path.join(outputDir,'reference-client');await noLinks(folder,{missing:true});await fs.mkdir(folder);
 const file=path.join(folder,'index.js');await fs.copyFile(source.path,file,constants.COPYFILE_EXCL);
 const client=await fileRecord(file,{expected:{sha256:source.sha256,bytes:source.bytes}});
 let speech;
 if(speechSource){
  const file=path.join(folder,'speech.js');await fs.copyFile(speechSource.path,file,constants.COPYFILE_EXCL);
  speech=await fileRecord(file,{expected:speechSource});
 }
 return {client,source,...(descriptorRecord?{descriptor:descriptorRecord}:{}),...(speech?{speech,speechSource}:{}),...(sourceProof?{sourceBinding:sourceProof.sourceBinding,modules:sourceProof.modules,currentSource:true}:{})};
}
