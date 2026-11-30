import path from 'node:path';
import {fileRecord,readJson,freshJson,within} from '../photo-pipeline/lib/files.mjs';

export const ENCODED_COLOUR_ENTRIES='frame=best_effort_timestamp_time,pix_fmt,color_range,color_space,color_transfer,color_primaries:stream=index,codec_type,codec_name,pix_fmt,color_range,color_space,color_transfer,color_primaries';
const fields=['pix_fmt','color_range','color_space','color_transfer','color_primaries'];
const known=value=>typeof value==='string'&&value.length>0&&!['unknown','unspecified','reserved'].includes(value);
const metadata=value=>Object.fromEntries(fields.map(key=>[key,known(value?.[key])?value[key]:null]));

/** Coherent declarations are a prerequisite, not a proof of RGB appearance.
 * In particular a contradictory VP8 container must not be silently converted
 * with whichever matrix happens to minimize error against a still image. */
export function inspectEncodedColourMetadata(decoded){
 const streams=Array.isArray(decoded?.streams)?decoded.streams:[],frames=Array.isArray(decoded?.frames)?decoded.frames:[],stream=streams.length===1?streams[0]:null;
 const declared=metadata(stream),contradictions=[],missing=[],groups=new Map();
 if(!stream)missing.push({scope:'stream',reason:'one-declared-video-stream-required'});
 for(const key of fields)if(!declared[key])missing.push({scope:'stream',field:key});
 if(!frames.length)missing.push({scope:'frames',reason:'decoded-frame-metadata-required'});
 for(const [index,frame]of frames.entries()){
  const actual=metadata(frame),key=JSON.stringify(actual),group=groups.get(key)??{metadata:actual,frames:0};group.frames++;groups.set(key,group);
  const absent=fields.filter(k=>!actual[k]);if(absent.length)missing.push({scope:'frame',index,ptsSeconds:Number(frame.best_effort_timestamp_time),fields:absent});
  const different=fields.filter(k=>declared[k]&&actual[k]&&declared[k]!==actual[k]);
  if(different.length)contradictions.push({index,ptsSeconds:Number(frame.best_effort_timestamp_time),differentFields:different,stream:declared,frame:actual});
 }
 const passed=missing.length===0&&contradictions.length===0;
 return{technicalColourMetadataPassed:passed,encodedFrames:frames.length,codec:stream?.codec_name??null,streamMetadata:declared,frameColourCounts:[...groups.values()],contradictoryFrames:contradictions,missingDeclarations:missing,diagnosis:passed?null:{stage:'capture-colour',reason:contradictions.length?'stream-frame-colour-contradiction':'colour-metadata-unresolved',regenerateArchive:false,repairMediaByTranscoding:false},decoderMatrixSelected:false,sourcePixelsChanged:false,colourAppearanceAccepted:false,visualAccepted:false,limitation:'This checks source container/frame declarations. It neither certifies compositor colour nor chooses an alternative conversion by image similarity.'};
}

/** Reuse already bound native ffprobe output without decoding/copying media.
 * Useful for preserving an historical refusal beside its unchanged PTS check. */
export async function inspectBoundColourMetadataReport(root,inputFile){
 root=path.resolve(root);const source=await readJson(path.resolve(inputFile));if(source.value.schema!=='queen.bound-encoded-frame-colour-metadata.v1'||!Array.isArray(source.value.clips)||!source.value.clips.length)throw Error('Bound source frame metadata report required');
 const check=async record=>{if(!record||!within(root,record.path))throw Error('Colour evidence escaped declared project');return fileRecord(record.path,{expected:record});};
 await check(source.record);for(const record of source.value.sources??[])await check(record);if(source.value.tool)await check(source.value.tool);
 const clips=[];for(const c of source.value.clips){await check(c.media);await check(c.rawFrameAndStreamMetadata);const raw=await readJson(c.rawFrameAndStreamMetadata.path,{expected:c.rawFrameAndStreamMetadata,limit:16*1024*1024});clips.push({id:c.id,media:c.media,rawFrameAndStreamMetadata:raw.record,check:inspectEncodedColourMetadata(raw.value)});}
 return{schema:'queen.bound-encoded-colour-check.v1',sourceMetadataReport:source.record,tool:await fileRecord(import.meta.filename),clips,technicalColourMetadataPassed:clips.every(c=>c.check.technicalColourMetadataPassed),sourceModified:false,mediaTranscoded:false,framesRetimed:false,decoderMatrixSelected:false,visualAccepted:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){const[root,input,output]=process.argv.slice(2);if(!root||!input||!output)throw Error('Usage: encoded-colour-metadata.mjs PROJECT_ROOT BOUND_FRAME_REPORT NEW_CHECK');if(!within(path.resolve(root),path.resolve(output)))throw Error('Colour check output escaped project');const r=await inspectBoundColourMetadataReport(root,input);await freshJson(output,r);console.log(JSON.stringify({output,clips:r.clips.length,consistent:r.clips.filter(c=>c.check.technicalColourMetadataPassed).length,refused:r.clips.filter(c=>!c.check.technicalColourMetadataPassed).map(c=>({id:c.id,reason:c.check.diagnosis.reason,frames:c.check.contradictoryFrames.length})),technicalColourMetadataPassed:r.technicalColourMetadataPassed}));if(!r.technicalColourMetadataPassed)process.exitCode=1;}
