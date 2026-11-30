import path from 'node:path';
import {readJson,fileRecord,verifyTree,fingerprint,noLinks,within} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';

/** Read-only reuse of a completed native intermediate, not a resumed old build.
 * Every stage is checked against its original inventory. The current compiler
 * then prepares this subject's v4 geometry and photographs into the current v5.
 */
export async function completedNative({nativeJob,photo}) {
  const root=path.resolve(nativeJob);await noLinks(root);
  const source=await fileRecord(photo),journal=path.join(root,'head-job.json');
  const {value:e}=await readJson(journal);
  const s=e.state;
  requireThat(e.sha256===fingerprint(s)&&s.schema==='queen.head.job.v1'&&s.destination===root&&
    s.status==='diagnostic'&&s.input.sha256===source.sha256&&s.completed.at(-1)?.stage==='compileStable',
    'CACHE_CORRUPT','A complete native intermediate for this exact photograph is required');
  requireThat(/^input\.(png|jpg|jpeg|webp)$/.test(s.input.file),'CACHE_CORRUPT','Invalid staged source');
  await fileRecord(path.join(root,s.input.file),{expected:s.input});
  const names=new Set();
  for(const stage of s.completed){
    requireThat(!names.has(stage.stage)&&/^stages\/[a-zA-Z]+\/[a-f0-9-]{36}$/.test(stage.attempt),
      'CACHE_CORRUPT','Invalid native stage inventory');
    names.add(stage.stage);
    const dir=path.join(root,stage.attempt);requireThat(within(root,dir),'CACHE_CORRUPT','Native stage escaped job');
    await verifyTree(dir,stage.files,{packOutput:true});
  }
  const output=path.join(root,s.completed.at(-1).attempt,'output/head.queen');
  await fileRecord(output,{packOutput:true,expected:{sha256:s.outputSha256}});
  const expressions=s.completed.find(stage=>stage.stage==='expressionManifest');
  requireThat(expressions,'CACHE_CORRUPT','Native expression lineage is missing');
  const {value:manifest}=await readJson(path.join(root,expressions.attempt,'output/manifest.json'));
  await fileRecord(manifest.rootPhoto.path,{expected:manifest.rootPhoto});
  return {schema:'queen.head.result.v1',status:'diagnostic',diagnostic:true,headOnly:false,
    productionAccepted:false,visualAccepted:false,fullExpressionsValidated:false,publicIntegration:false,
    fingerprint:s.fingerprint,completedStages:[...names],nextStage:null,output,outputSha256:s.outputSha256,journal,
    observationRootPhoto:manifest.rootPhoto};
}
