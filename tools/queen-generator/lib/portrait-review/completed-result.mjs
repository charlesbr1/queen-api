import path from 'node:path';
import {readJson,fileRecord,within} from '../photo-pipeline/lib/files.mjs';
import {checkSubject} from '../portrait-build/generate.mjs';

/** Evaluation is a new read-only run; it cannot relaunch or resume generation. */
export function reviewMode(options){
 const evaluate=options['evaluate-result'],build=options['evaluate-build'],reference=options['review-only'];
 if([evaluate,build,reference].filter(Boolean).length>1)throw Error('Choose one evaluation mode');
 if(evaluate||build||reference){
  if(options.manifest||options.photo||options.subject)throw Error('Evaluation cannot include generation inputs');
  return evaluate?'candidate-evaluation':build?'component-build-evaluation':'reference-evaluation';
 }
 if(!options.manifest||!options.photo||!options.subject)throw Error('Complete fresh generation inputs required');
 return 'fresh-photo-only';
}

export async function completedPortraitResult(file){
 const root=path.dirname(path.resolve(file));
 const {value:result,record}=await readJson(file,{limit:16*1024*1024});
 const {value:status,record:statusRecord}=await readJson(path.join(root,'status.json'));
 const {value:identity,record:identityRecord}=await readJson(path.join(root,'identity.json'));
 if(result.schema!=='queen.head.result.v1'||result.headOnly!==false||!(/^[a-f0-9]{64}$/.test(result.outputSha256??''))||result.autonomyEvidence?.compiled!==true||
    !['fresh-photo-only','cached-observations','resumed-job'].includes(result.autonomyEvidence.kind)||
    status.status!=='complete'||status.outputSha256!==result.outputSha256||
    identity.schema!=='queen.current-portrait-job.v1'||typeof result.output!=='string'||
    !within(root,result.output)||typeof result.executionJournal!=='string'||!within(root,result.executionJournal))
  throw Error('A completed, bound portrait result is required for evaluation');
 checkSubject(identity.subject);
 const {value:execution,record:executionRecord}=await readJson(result.executionJournal,{limit:16*1024*1024});
 if(execution.schema!=='queen.portrait-execution.v1'||execution.status!=='complete'||
    execution.outputSha256!==result.outputSha256||execution.evidence?.kind!==result.autonomyEvidence.kind)
  throw Error('Completed generation execution differs from the portrait result');
 const archive=await fileRecord(result.output,{expected:{sha256:result.outputSha256},packOutput:true});
 return {subject:identity.subject,archive,originKind:result.autonomyEvidence.kind,
  proofs:{result:record,status:statusRecord,identity:identityRecord,execution:executionRecord},
  generationStarted:false,generationResumed:false,visualAccepted:false};
}

/** A build receipt proves compilation only, never a fresh generation journey.
 * This lets cached component experiments enter the same V1 render checks
 * without inventing a public generation result or execution envelope. */
export async function completedPortraitBuild(file){
 const root=path.dirname(path.resolve(file));
 const {value:build,record}=await readJson(file,{limit:16*1024*1024});
 if(build.schema!=='queen.current-portrait-build.v1'||build.status!=='complete'||
    build.acceptedArchiveUsedAsInput!==false||!['queen.portrait.runtime.v3','queen.portrait.runtime.v4','queen.portrait.runtime.v5','queen.portrait.runtime.v6','queen.portrait.runtime.v7'].includes(build.format)||
    typeof build.output?.path!=='string'||!within(root,build.output.path)||
    !/^[a-f0-9]{64}$/.test(build.output.sha256??''))
  throw Error('A complete, bound component build without an accepted archive input is required');
 const inputs={};
 for(const key of ['originalPhoto','measuredNativeArchive','authoringInput','frontalCrop','nativeMatting']){
  const input=build[key];
  if(typeof input?.path!=='string'||!(/^[a-f0-9]{64}$/.test(input.sha256??''))||
     !Number.isSafeInteger(input.bytes)||input.bytes<=0)
   throw Error('Missing bound component build input: '+key);
  inputs[key]=await fileRecord(input.path,{expected:input,packOutput:key==='measuredNativeArchive'});
 }
 const {value:authoring}=await readJson(inputs.authoringInput.path,{expected:inputs.authoringInput});
 if(authoring.schema!=='queen.portrait-authoring-inputs.v2'||
    authoring.sourcePhotoSha256!==inputs.originalPhoto.sha256)
  throw Error('Component authoring belongs to another source photograph');
 checkSubject(authoring.subject);
 if(path.basename(build.output.path)!==authoring.subject+'.queen')throw Error('Component archive subject differs');
 const archive=await fileRecord(build.output.path,{expected:build.output,packOutput:true});
 return {subject:authoring.subject,archive,originKind:'component-build',
  proofs:{build:record,inputs},generationStarted:false,generationResumed:false,
  freshOriginalOnly:false,fullAutonomyDemonstrated:false,visualAccepted:false};
}
