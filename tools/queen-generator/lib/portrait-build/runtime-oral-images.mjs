import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileRecord} from '../photo-pipeline/lib/files.mjs';
import {validatePhotographicOralScene} from '../../../../packages/queen-client/src/head/stable-appearance/photographic-oral-scene.mjs';
import {validateMediaRegions} from '../../../../packages/queen-client/src/head/nodal2d/media-regions.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');

/** Native acquired crops remain independent of the expression atlas. The
 * discarded bottom half of each lip tile is not a source of oral pixels. */
export async function prepareRuntimeOralSceneImages(preparation,{directory,runPython,lipOutputs,attachmentTextureId,commissural,mode='lossless'}){
 if(!['lossless','webp90'].includes(mode))throw Error('Unknown final photo policy');
 const scene=structuredClone(validatePhotographicOralScene(preparation.scene));
 const evidence=await fileRecord(preparation.evidence.path,{expected:preparation.evidence});
 const proof=JSON.parse(await fs.readFile(evidence.path,'utf8'));
 await fileRecord(proof.sceneFile.path,{expected:proof.sceneFile});
 if(JSON.stringify(JSON.parse(await fs.readFile(proof.sceneFile.path,'utf8')))!==JSON.stringify(scene))throw Error('Oral scene differs from native preparation evidence');
 if(!Array.isArray(preparation.materials)||preparation.materials.length!==scene.observations.length)throw Error('Native oral material count mismatch');
 await fs.mkdir(directory);
 const rows=[];
 for(const [i,material]of preparation.materials.entries()){
  const t=scene.observations[i].texture;
  if(material.imageRef!==i||material.size?.length!==2||material.size[0]!==t.width||material.size[1]!==t.height)throw Error('Native oral material dimensions mismatch');
  const png=await fileRecord(material.png.path,{expected:material.png}),rgba=await fileRecord(material.rgba.path,{expected:material.rgba});
  rows.push({key:'oral-'+i,role:'oral-scene',source:png.path,sourceSha256:png.sha256,premultiplied:rgba.path,premultipliedSha256:rgba.sha256,size:material.size,output:path.join(directory,'oral-'+i+'.webp')});
 }
 for(const row of lipOutputs){
  const i=Number(row.key.slice('mouth-'.length));
  if(i===attachmentTextureId)continue;
  if(!/^mouth-\d+$/.test(row.key)||!(row.bytes instanceof Uint8Array))throw Error('Invalid lip tile source');
  rows.push({key:row.key,role:'lip-region',source:row.output,sourceSha256:hash(row.bytes),size:[256,256],output:path.join(directory,row.key+'.webp')});
 }
 if(commissural)for(const [i,input]of commissural.images.entries()){
  const sourceSha256=hash(input.image);
  if(sourceSha256!==commissural.descriptor.textures[i]?.imageSha256||JSON.stringify(input.size)!=='[256,256]')throw Error('Commissural source binding changed');
  const source=path.join(directory,`commissural-${i}.source.webp`);
  await fs.writeFile(source,input.image,{flag:'wx'});
  rows.push({key:'commissural-'+i,role:'commissural',source,sourceSha256,size:input.size,output:path.join(directory,`commissural-${i}.webp`)});
 }
 const request=path.join(directory,'request.json'),report=path.join(directory,'report.json');
 await fs.writeFile(request,JSON.stringify({mode,rows,report}),{flag:'wx'});
 await runPython(path.join(import.meta.dirname,'python/encode_oral_scene_images.py'),[request]);
 const result=JSON.parse(await fs.readFile(report,'utf8'));
 if(result.rows?.length!==rows.length)throw Error('Incomplete oral image delivery proof');
 const oral=[],lips={},commissuralImages=[];
 for(const [i,r]of result.rows.entries()){
  const input=rows[i],image=new Uint8Array(await fs.readFile(input.output));
  const lossless=r.encoding==='lossless-webp'&&r.premultipliedPixelsExact===true&&r.visibleRgbRMSE===0;
  const compressed=mode==='webp90'&&r.encoding==='webp90';
  if(r.key!==input.key||r.role!==input.role||r.sourceSha256!==input.sourceSha256||r.encodedSha256!==hash(image)||r.bytes!==image.length||r.alphaExact!==true||r.resampled!==false||!Number.isFinite(r.visibleRgbRMSE)||r.visibleRgbRMSE<0||r.visibleRgbRMSE>255||
   !(lossless||compressed))throw Error('Oral image delivery differs from the final photo policy');
  if(input.role==='oral-scene'){
   if(r.premultipliedSha256!==input.premultipliedSha256||r.size?.length!==2||r.size.some((n,j)=>n!==input.size[j]))throw Error('Oral texture support changed');
   oral.push({image,size:r.size});
  }else if(input.role==='commissural'){
   if(JSON.stringify(r.size)!=='[256,256]')throw Error('Unexpected commissural size');
   commissuralImages.push({image,size:r.size});
  }else{
   if(r.size?.[0]!==256||r.size?.[1]!==128)throw Error('Unexpected lip crop');
   lips[r.key]={image,...validateMediaRegions(r.size,[{source:[0,0,256,128],destination:[0,0]}],[256,256])};
  }
 }
 return {oral,oralMaterial:scene,...lips,...(commissural?{commissural:commissuralImages}:{}),oralSceneReport:await fileRecord(report),oralSceneEvidence:evidence};
}
