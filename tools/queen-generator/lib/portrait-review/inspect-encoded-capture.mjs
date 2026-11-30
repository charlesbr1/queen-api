import fs from 'node:fs/promises';import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {fileRecord,readJson,freshJson,within} from '../photo-pipeline/lib/files.mjs';import {validateEncodedDiction} from './encoded-diction.mjs';
import {ENCODED_COLOUR_ENTRIES,inspectEncodedColourMetadata} from './encoded-colour-metadata.mjs';
/** Read a downloaded local review export; never regenerate or transcode it. */
const decodeFrames=(ffprobe,file)=>promisify(execFile)(ffprobe,['-v','error','-select_streams','v:0','-show_streams','-show_frames','-show_entries',ENCODED_COLOUR_ENTRIES,'-of','json',file],{timeout:30000,maxBuffer:16*1024*1024});
export async function inspectEncodedCapture(directory,{ffprobe='/opt/homebrew/bin/ffprobe',probe=decodeFrames}={}){
 const root=path.resolve(directory),manifest=await readJson(path.join(root,'manifest.json')),rows=[],seen=new Set();
 for(const row of manifest.value.records){if(!row.file.startsWith('diction-'))continue;
  const file=path.resolve(root,row.file),reportFile=path.resolve(root,row.reportFile);if(!within(root,file)||!within(root,reportFile))throw Error('Capture path escapes export');
  const clip=await fileRecord(file,{expected:{sha256:row.sha256,bytes:row.bytes}}),report=await readJson(reportFile,{expected:{sha256:row.reportSha256}});
  if(report.value.report.runId!==manifest.value.runId||report.value.report.archiveSha256!==manifest.value.archive.sha256||report.value.report.clientSha256!==manifest.value.client.sha256)throw Error('Encoded clip has different source binding');
  const name=row.file.replace(/\.(webm|mp4)$/,'');if(seen.has(name)||report.value.report.phrase!==name)throw Error('Duplicate or mismatched encoded phrase');seen.add(name);
  let decoded;
  try{
   const result=await probe(ffprobe,file),parsed=JSON.parse(result.stdout),timestamps=parsed.frames.map(f=>Number(f.best_effort_timestamp_time));
   decoded={decoderWarnings:result.stderr,timestamps,colourCheck:inspectEncodedColourMetadata(parsed),check:validateEncodedDiction({timestamps,audioDuration:report.value.report.audioDuration,audioStartOffsetMs:report.value.report.audioStartOffsetMs})};
  }catch(error){
   // Keep every refused recording reviewable. An unreadable container or
   // invalid clock never becomes a pass, nor hides the remaining clips.
   decoded={decoderError:String(error.stderr||error.message).slice(0,8192),timestamps:[],check:{technicalEncodedTimingPassed:false,maximumEncodedGapMs:null,frames:0,coverage:false,diagnosis:{stage:'capture',reason:'encoded-decode-failed',regenerateArchive:false},visualAccepted:false}};
  }
  await fileRecord(file,{expected:clip});await fileRecord(reportFile,{expected:report.record});
  rows.push({clip,report:report.record,...decoded});
 }
 await fileRecord(path.join(root,'manifest.json'),{expected:manifest.record});
 const encoded=rows.length===22&&rows.every(r=>r.check.technicalEncodedTimingPassed),submitted=manifest.value.technicalTimingPassed===true&&manifest.value.staticStateCoverageVerified===true&&manifest.value.complete===true;
 const technicalColourMetadataPassed=rows.length===22&&rows.every(r=>r.colourCheck?.technicalColourMetadataPassed===true);
 const result={schema:'queen.encoded-capture-check.v1',runId:manifest.value.runId,manifest:manifest.record,rows,technicalSubmissionReviewPassed:submitted,technicalEncodedTimingPassed:encoded,technicalColourMetadataPassed,technicalReviewPassed:submitted&&encoded&&technicalColourMetadataPassed,visualAccepted:false};
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){const [directory,output]=process.argv.slice(2);if(!directory||!output)throw Error('Usage: inspect-encoded-capture.mjs EXPORT_DIRECTORY NEW_REPORT');const report=await inspectEncodedCapture(directory);await freshJson(output,report);console.log(JSON.stringify({output,technicalEncodedTimingPassed:report.technicalEncodedTimingPassed,clips:report.rows.length,maximumEncodedGapMs:Math.max(0,...report.rows.map(r=>r.check.maximumEncodedGapMs??0))}));if(!report.technicalReviewPassed)process.exitCode=1;}
