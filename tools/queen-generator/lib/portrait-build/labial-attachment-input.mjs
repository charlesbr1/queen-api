import {fileRecord,readJson,canonical} from '../photo-pipeline/lib/files.mjs';
import {NATIVE_LABIAL_ATTACHMENT} from '../../../../packages/queen-client/src/head/stable-appearance/labial-attachment.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';

const need=(value,message)=>{if(!value)throw Error(message);};

export async function readLabialAttachment(file,rows,referenceRgbSha256){
 const {value,record}=await readJson(file);
 need(value.kind==='reviewed-native-labial-attachment-catalog-v1'&&value.baseRgbSha256===referenceRgbSha256&&
  Array.isArray(value.observations)&&value.observations.length===45&&rows.length===45,'Expected five views of reviewed native labial attachment contours');
 const review=await fileRecord(value.approval.path,{expected:value.approval}),records=[record,review];
 const seen=new Set(),byId=new Map(rows.map(row=>[row.id,row]));
 const observations=await Promise.all(value.observations.map(async item=>{
  const row=byId.get(item.id);
  need(row&&row.rgb.sha256===item.sourceRgbSha256&&!seen.has(item.id),'Unknown or duplicate labial attachment observation');
  seen.add(item.id);
  const [native,panel,trace]=await Promise.all(['native','review','trace'].map(key=>fileRecord(item[key].path,{expected:item[key]})));
  records.push(native,panel,trace);
  return {id:item.id,sourceRgbSha256:row.rgb.sha256,native,review:panel,trace};
 }));
 return {record,records,observations};
}

export async function attachPreparedLabialMaterial(decoded,input,out){
 const {record,value}=await readJson(path.join(out,'labial-attachment.json'));
 need(value.kind==='queen.native-labial-attachment-preparation-v1'&&canonical(value.catalog)===canonical(input.record)&&
  value.exactNativeSourcePreserved===true&&value.observations.length===45,'Invalid labial attachment preparation proof');
 const bank=decoded.manifest.mouthBank,nodes=bank.anchors.flatMap(a=>a.nodes);
 for(const [i,row] of value.observations.entries())need(row.id===nodes[i].id&&row.sourceRgbSha256===nodes[i].sourceRgbSha256&&
  row.alteredRgbPixels>0&&row.alphaChanged===false&&row.oralTextureChanged===false&&row.wetAndOuterContoursChanged===false,
  'Labial attachment changed foreign media or alpha');
 const {texture,sourceRgbSha256,entry,band,sourceBox}=value.attachment;
 need(sourceRgbSha256===bank.referenceRgbSha256&&path.resolve(texture.path)===path.resolve(out,'attachment.webp'),
  'Invalid isolated labial attachment texture lineage');
 const file=await fileRecord(texture.path,{expected:texture}),image=new Uint8Array(await fs.readFile(file.path));
 const textureId=decoded.mouthBank.tiles.length;
 bank.labialAttachment={kind:NATIVE_LABIAL_ATTACHMENT,sourceRgbSha256,entry,band,sourceBox,textureId,
  imageSha256:file.sha256,evidenceSha256:record.sha256};
 decoded.mouthBank.tiles.push({textureId,image});
 return {input:input.record,preparation:record,texture:file};
}
