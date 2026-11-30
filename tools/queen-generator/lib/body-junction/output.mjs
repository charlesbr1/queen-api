import fs from 'node:fs/promises';
import path from 'node:path';

export async function assertFreshOutput(file){
 for(const target of[file,file+'.json']){
  try{await fs.lstat(target);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  const error=new Error('Output already exists: '+target);error.code='EEXIST';throw error;
 }
}
/** Publish the report before the asset becomes visible; hard links preserve
 * exclusive-create semantics even when another author targets the same path. */
export async function writeReviewedAsset(file,bytes,report){
 file=path.resolve(file);await assertFreshOutput(file);
 const work=await fs.mkdtemp(path.join(path.dirname(file),'.queen-body-'));
 try{
  const asset=path.join(work,'asset'),metadata=path.join(work,'report');
  await fs.writeFile(asset,bytes,{flag:'wx'});await fs.writeFile(metadata,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  await fs.link(metadata,file+'.json');
  try{await fs.link(asset,file);}catch(error){await fs.unlink(file+'.json');throw error;}
 }finally{await fs.rm(work,{recursive:true,force:true});}
}
