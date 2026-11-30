import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {validateMediaRegions} from '../../../../packages/queen-client/src/head/nodal2d/media-regions.mjs';

/** Describe every stored image in native pixel coordinates, without renderer changes. */
export function describeAuthoringMedia(doc, decoded) {
  const rows=[];
  for(const [group,entries] of Object.entries(doc.images)) {
    for(const [index,ref] of (Array.isArray(entries)?entries:[entries]).entries()) {
      const chunk=typeof ref==='number'?ref:ref.image;
      const virtualSize=group==='mouth'||group==='commissural'?[256,256]:group==='oral'?ref.size.slice():decoded.manifest.size.slice();
      const sourceSize=typeof ref==='number'?virtualSize.slice():ref.size.slice();
      const regions=ref?.regions?validateMediaRegions(sourceSize,ref.regions,virtualSize).regions:null;
      if(!regions&&sourceSize.some((v,i)=>v!==virtualSize[i]))throw Error('Non-regional media dimensions differ from virtual chart');
      const observation=group==='oral'?decoded.manifest.mouthBank.preparedMaterials.observations[index]:undefined;
      rows.push({group,index,chunk,sourceSize,virtualSize,regions,
        ...(group==='mouth'&&index===decoded.manifest.mouthBank.labialAttachment?.textureId?{role:'labial-attachment'}:{}),
        ...(observation?{observation:{id:observation.id,role:observation.role,textureBounds:observation.texture.bounds}}:{})});
    }
  }
  return rows;
}

/** Batch materialization keeps Python startup and image decode bounded. */
export async function materializeAuthoringMedia(images,{python,requestFile,mouthReference}={}) {
  if(!python||!requestFile)throw Error('Regional authoring requires --python and a request file');
  const request={images,...(mouthReference?{mouthReference}:{})};
  await fs.writeFile(requestFile,JSON.stringify(request,null,2)+'\n',{flag:'wx'});
  const {stdout}=await promisify(execFile)(python,[path.join(import.meta.dirname,'materialize_media.py'),requestFile],{maxBuffer:4*1024*1024});
  return JSON.parse(stdout);
}
