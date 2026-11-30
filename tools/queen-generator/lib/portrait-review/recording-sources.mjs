import path from 'node:path';
import {readJson,fileRecord,noLinks,within} from '../photo-pipeline/lib/files.mjs';
/** Bind existing encoded media to its closed render review before consultation. */
export async function recordingSources(directory) {
 const input=path.resolve(directory);await noLinks(input);
 const run=await readJson(path.join(input,'run.json'),{limit:16*1024*1024});
 if(run.value.schema!=='queen.autonomy-review-run.v1'||run.value.finished!==true)throw Error('A closed review is required; this viewer cannot complete it');
 const clips=[];
 for(const [kind,rows]of [['motion',run.value.motionVideos??[]],['diction',run.value.videos??[]]])for(const row of rows){
  const task=run.value.tasks.find(t=>t.key===row.key);if(!task||!within(input,row.file))throw Error('Recording outside its review');
  const media=await fileRecord(row.file,{expected:{sha256:row.sha256},limit:8*1024*1024}),report=await readJson(row.file+'.json',{limit:16*1024*1024}),r=report.value;
  if((kind==='diction'&&r.phrase!==row.phrase)||r.runId!==run.value.runId||r.archiveSha256!==task.sha256||r.clientSha256!==(task.clientSha256??run.value.client.sha256)||r.media?.sha256!==media.sha256||r.media?.bytes!==media.bytes||r.media?.file!==media.path)throw Error('Recording provenance differs');
  clips.push({kind,key:row.key,...(kind==='diction'?{phrase:row.phrase}:{}),source:'/media/'+clips.length,label:task.subject+' · '+task.kind+' · '+(kind==='motion'?'transitions rapides':row.phrase),media,report:report.record});
 }
 if(!clips.length)throw Error('No bound recording in this review');
 return {run,clips};
}
