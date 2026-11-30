import path from 'node:path';
import {fileRecord,readJson,within} from '../photo-pipeline/lib/files.mjs';

/** Keep the historical audio/text corpus immutable while admitting separately
 * bound alignment corrections and diagnostic supplements. A selected retry
 * states its smaller scope explicitly; it never replaces the full22 proof. */
export async function loadReviewPhrases(root,{catalogue,ids}={}){
 root=path.resolve(root);
 const historical=await readJson(path.join(root,'content/queen/diction/catalogue.json'));
 const original=historical.value.phrases.filter(p=>p.id.startsWith('diction-'));
 if(original.length!==22||new Set(original.map(p=>p.id)).size!==22)throw Error('The complete historical22 corpus is required');
 const source=catalogue?await readJson(path.resolve(catalogue)):historical,rows=source.value.phrases;
 if(!Array.isArray(rows)||rows.length<22||rows.length>64||new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Complete, unique and bounded review corpus required');
 const byId=new Map(rows.map(r=>[r.id,r]));
 for(const prior of original){const next=byId.get(prior.id);if(!next||next.transcript!==prior.transcript||next.audio?.sha256!==prior.audio.sha256||next.audio?.bytes!==prior.audio.bytes||next.pcm16kFrames!==prior.pcm16kFrames)throw Error('Historical audio or transcript changed: '+prior.id);}
 const chosen=ids===undefined?original.map(r=>r.id):ids.split(',');
 if(!chosen.length||new Set(chosen).size!==chosen.length||chosen.some(id=>!byId.has(id)))throw Error('Unknown or duplicate review phrase');
 const phrases=chosen.map(id=>byId.get(id)),files=[];
 for(const row of phrases){
  if(!/^(diction|supplement)-[a-z0-9-]+$/.test(row.id)||typeof row.transcript!=='string'||!row.transcript.trim()||!Number.isSafeInteger(row.pcm16kFrames)||row.pcm16kFrames<=0)throw Error('Invalid review phrase');
  for(const kind of ['audio','alignment']){
   const r=row[kind],file=typeof r?.file==='string'?path.resolve(root,r.file):'';
   if(!file||!within(root,file)||typeof r.url!=='string'||!/^\/[a-zA-Z0-9_.\/-]+$/.test(r.url)||r.url.split('/').includes('..'))throw Error('Bound local phrase resource required');
   files.push({url:r.url,...await fileRecord(file,{expected:r})});
  }
 }
 if(new Set(files.map(r=>r.url)).size!==files.length)throw Error('Review resources share a URL');
 return{phrases,files,binding:{historical:historical.record,catalogue:source.record,historicalAudioAndTextPreserved:true,requestedPhraseIds:chosen,derivedAlignmentIds:phrases.filter(r=>original.some(p=>p.id===r.id&&p.alignment.sha256!==r.alignment.sha256)).map(r=>r.id),supplementIds:phrases.filter(r=>!original.some(p=>p.id===r.id)).map(r=>r.id)}};
}
