import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify,isDeepStrictEqual} from 'node:util';
import {recordingSources} from './recording-sources.mjs';
import {validateEncodedDiction} from './encoded-diction.mjs';
import {ENCODED_COLOUR_ENTRIES,inspectEncodedColourMetadata} from './encoded-colour-metadata.mjs';
import {portraitReviewPlan} from './plan.mjs';
import {motionSamples} from './motion-video.mjs';
import {fileRecord,readJson,freshJson,within} from '../photo-pipeline/lib/files.mjs';

/** New captures declare whether audio recording was actually requested. An
 * absent declaration retains the historical22 requirement, never an inference
 * from an accidentally empty videos array. */
export function recordingReviewExpectation(run,plan){
 const request=run.recordingRequest;
 if(request===undefined)return{explicit:false,diction:true,motion:(run.motionVideos??[]).length>0,phraseIds:run.captureScope==='diction-only'?run.requestedPhraseIds:null,motionIds:null};
 if(!request||Object.keys(request).sort().join(',')!=='diction,motion'||typeof request.diction!=='boolean'||typeof request.motion!=='boolean'||!request.diction&&!request.motion)
  throw Error('Explicit recording request differs');
 if(!['complete-review','diction-only'].includes(run.captureScope))throw Error('Explicit recording scope differs');
 if(run.captureScope==='diction-only'&&(!request.diction||request.motion))throw Error('Diction-only recording request contradicts its scope');
 if(!Array.isArray(plan?.phrases)||!plan.phrases.length||new Set(plan.phrases).size!==plan.phrases.length||
    !isDeepStrictEqual(plan,portraitReviewPlan(plan.phrases.map(id=>({id})))))throw Error('Declared recording plan differs from the common review plan');
 if(!isDeepStrictEqual(run.requestedPhraseIds,plan.phrases))throw Error('Requested phrases differ from the declared plan');
 if(run.captureScope!=='diction-only'&&plan.phrases.length!==22)throw Error('Complete static review requires its historical22 phrase plan');
 return{explicit:true,...request,phraseIds:request.diction?plan.phrases:[],motionIds:request.motion?motionSamples(plan).map(s=>s.id):[]};
}

/** Inspect the original HTTP capture, without a ZIP export, media copy or
 * transcode. Source submission decisions and encoded PTS stay separate. */
const probeFrames=(ffprobe,file)=>promisify(execFile)(ffprobe,['-v','error','-select_streams','v:0','-show_streams','-show_frames','-show_entries',ENCODED_COLOUR_ENTRIES,'-of','json',file],{timeout:30000,maxBuffer:16*1024*1024});
export async function inspectRecordedReview(directory,{ffprobe='/opt/homebrew/bin/ffprobe',probe=probeFrames}={}){
 const {run,clips}=await recordingSources(directory),decoder=await fileRecord(ffprobe,{executable:true}),rows=[];
 let declaredPlan;
 if(run.value.recordingRequest!==undefined){
  const record=run.value.reviewPlan;if(!record||!within(path.resolve(directory),record.path))throw Error('Bound recording plan required inside its review');
  declaredPlan=await readJson(record.path,{expected:record,limit:16*1024*1024});
 }
 const expectation=recordingReviewExpectation(run.value,declaredPlan?.value);
 for(const clip of clips){
  const report=await readJson(clip.report.path,{expected:clip.report,limit:16*1024*1024});
  let decoded;
  try{
   const result=await probe(ffprobe,clip.media.path),parsed=JSON.parse(result.stdout);
   const timestamps=parsed.frames.map(f=>Number(f.best_effort_timestamp_time)),colourCheck=inspectEncodedColourMetadata(parsed);
   if(clip.kind==='diction')decoded={timestamps,decoderWarnings:result.stderr,colourCheck,check:validateEncodedDiction({timestamps,audioDuration:report.value.audioDuration,audioStartOffsetMs:report.value.audioStartOffsetMs})};
   else {
    const declaredIds=report.value.frames?.map(f=>f.id),expectedCommands=declaredPlan?motionSamples(declaredPlan.value):null;
    const commandDeclarationVerified=expectation.motionIds===null||isDeepStrictEqual(declaredIds,expectation.motionIds)&&report.value.frames.every((f,i)=>isDeepStrictEqual(f.controls,expectedCommands[i].controls));
    decoded={timestamps,decoderWarnings:result.stderr,colourCheck,check:{encodedFrames:timestamps.length,coverage:timestamps[0]<=.1&&timestamps.at(-1)*1000>=report.value.frames.at(-1).elapsedMs,commandDeclarationVerified,commandIdentityVerified:false,visualAccepted:false}};
   }
  }catch(error){decoded={timestamps:[],decoderError:String(error.stderr||error.message).slice(0,8192),check:{technicalEncodedTimingPassed:false,coverage:false,visualAccepted:false}};}
  await fileRecord(clip.media.path,{expected:clip.media});await fileRecord(clip.report.path,{expected:clip.report});
  rows.push({clip,...decoded});
 }
 await fileRecord(run.record.path,{expected:run.record});await fileRecord(decoder.path,{expected:decoder,executable:true});
 const diction=rows.filter(r=>r.clip.kind==='diction'),motion=rows.filter(r=>r.clip.kind==='motion'),expectedIds=expectation.phraseIds;
 const complete=expectation.explicit?diction.length===(expectation.diction?expectedIds.length*run.value.tasks.length:0)&&run.value.tasks.every(task=>{
  const actual=diction.filter(r=>r.clip.key===task.key).map(r=>r.clip.phrase);return actual.length===expectedIds.length&&new Set(actual).size===actual.length&&expectedIds.every(id=>actual.includes(id));
 }):expectedIds?Array.isArray(expectedIds)&&expectedIds.length>0&&new Set(expectedIds).size===expectedIds.length&&diction.length===expectedIds.length&&expectedIds.every(id=>diction.some(r=>r.clip.phrase===id)):diction.length===22;
 const motionComplete=expectation.explicit?(expectation.motion?motion.length===run.value.tasks.length&&run.value.tasks.every(task=>motion.filter(r=>r.clip.key===task.key).length===1):motion.length===0):true;
 const technicalRecordingScopePassed=complete&&motionComplete;
 const technicalEncodedDictionTimingPassed=expectation.diction?complete&&diction.every(r=>r.check.technicalEncodedTimingPassed===true):null;
 const technicalEncodedMotionCoveragePassed=expectation.motion?motionComplete&&motion.length>0&&motion.every(r=>r.check.coverage===true&&r.check.commandDeclarationVerified!==false):null;
 const technicalEncodedTimingPassed=technicalRecordingScopePassed&&technicalEncodedDictionTimingPassed!==false&&technicalEncodedMotionCoveragePassed!==false;
 const technicalSubmissionReviewPassed=run.value.results.length>0&&run.value.results.every(r=>r.technicalReviewPassed===true);
 const technicalColourMetadataPassed=rows.length>0&&rows.every(r=>r.colourCheck?.technicalColourMetadataPassed===true);
 if(declaredPlan)await fileRecord(declaredPlan.record.path,{expected:declaredPlan.record});
 return{schema:'queen.encoded-recorded-review-check.v1',createdAt:new Date().toISOString(),captureScope:run.value.captureScope??'complete-review',sourceReview:run.record,...(declaredPlan?{declaredPlan:declaredPlan.record}:{}),recordingExpectation:expectation,decoder,rows,technicalRecordingScopePassed,technicalEncodedDictionTimingPassed,technicalEncodedMotionCoveragePassed,technicalEncodedTimingPassed,technicalColourMetadataPassed,technicalSubmissionReviewPassed,technicalReviewPassed:technicalEncodedTimingPassed&&technicalSubmissionReviewPassed&&technicalColourMetadataPassed,sourceModified:false,mediaTranscoded:false,visualAccepted:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
 const[directory,output]=process.argv.slice(2);if(!directory||!output)throw Error('Usage: inspect-recorded-review.mjs CLOSED_REVIEW NEW_REPORT');
 const report=await inspectRecordedReview(directory);await freshJson(output,report);
 console.log(JSON.stringify({output,clips:report.rows.length,technicalEncodedTimingPassed:report.technicalEncodedTimingPassed,technicalColourMetadataPassed:report.technicalColourMetadataPassed,technicalReviewPassed:report.technicalReviewPassed,maximumDictionEncodedGapMs:Math.max(0,...report.rows.filter(r=>r.clip.kind==='diction').map(r=>r.check.maximumEncodedGapMs??0))}));if(!report.technicalReviewPassed)process.exitCode=1;
}
