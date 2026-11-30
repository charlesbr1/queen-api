import path from 'node:path';
import {fileRecord,readJson,canonical,within} from '../photo-pipeline/lib/files.mjs';
const need=(ok,message)=>{if(!ok)throw new Error(message);};

/** Replacing a lip photograph need not replace the acquired dental datum.
 * An optional reference retains the exact original calibration and measured
 * row. It supplies coordinates only; its photograph never becomes a tile. */
export async function resolveNativeUpperAttachment({attachment,frontRows,reference,authorRoot}){
 const native=attachment.kind==='native-incisal-position-v1';
 const current=native?frontRows.find(r=>r.rgb.sha256===attachment.sourceSha256):null;
 if(reference===undefined)return {row:current,records:[]};
 need(native&&reference&&Object.keys(reference).sort().join(',')==='calibration,measurement','Explicit native upper attachment reference required');
 const records=[];
 async function checked(record,json=false){
  need(record&&typeof record.path==='string'&&!path.isAbsolute(record.path),'Relative attachment reference required');
  const file=path.resolve(authorRoot,record.path);need(within(authorRoot,file),'Upper attachment reference escaped authoring bundle');
  const actual=await fileRecord(file,{expected:record});records.push(actual);
  return json?(await readJson(file,{expected:actual})).value:actual;
 }
 const prior=await checked(reference.calibration,true),measured=await checked(reference.measurement,true);
 need(canonical(prior.upperAttachmentObservation)===canonical(attachment),'Retained upper attachment calibration changed');
 need(Array.isArray(measured.rows)&&measured.rows.length===9,'Original measured frontal grid required');
 const neutral=measured.rows.filter(r=>r.reference),currentNeutral=frontRows.filter(r=>r.reference);
 need(neutral.length===1&&currentNeutral.length===1&&neutral[0].rgb.sha256===currentNeutral[0].rgb.sha256,'Upper attachment reference belongs to another base');
 const matches=measured.rows.filter(r=>r.id===attachment.id&&r.rgb.sha256===attachment.sourceSha256);
 need(matches.length===1&&!matches[0].reference,'Unique original upper attachment observation required');
 const row=matches[0];
 need(attachment.edge?.rgb?.sha256===row.rgb.sha256&&canonical(attachment.edge.sourceFrame)===canonical(attachment.frame)&&attachment.edge.medianIncisalYInSourceMouthFrame===attachment.upperIncisalY,'Upper attachment edge differs from retained calibration');
 await checked(row.rgb);
 return {row,records};
}
