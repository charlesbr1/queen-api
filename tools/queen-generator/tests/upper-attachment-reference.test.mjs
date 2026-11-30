import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileRecord} from '../lib/photo-pipeline/lib/files.mjs';
import {resolveNativeUpperAttachment} from '../lib/portrait-build/upper-attachment-reference.mjs';

test('a replaced lip tile retains its independently bound acquired dental datum',async()=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'queen-upper-reference-'));
 const write=async(name,data)=>{const p=path.join(root,name);await fs.writeFile(p,typeof data==='string'?data:JSON.stringify(data));return {...await fileRecord(p),path:name};};
 try{
  const rgb=await write('original.png','immutable native image'),base={id:'closed',reference:true,rgb:{sha256:'a'.repeat(64)}},row={id:'small',reference:false,rgb,landmarks:[[.3,.4],[.7,.4]]};
  const frame=[100,100,40,0],attachment={kind:'native-incisal-position-v1',id:'small',sourceSha256:rgb.sha256,frame,upperIncisalY:.04,edge:{rgb,sourceFrame:frame,medianIncisalYInSourceMouthFrame:.04}};
  const rows=[base,row,...Array.from({length:7},(_,i)=>({id:'other-'+i,reference:false,rgb:{sha256:String(i).repeat(64)}}))];
  const measurement=await write('measured.json',{rows}),calibration=await write('calibration.json',{upperAttachmentObservation:attachment}),reference={measurement,calibration};
  const frontRows=structuredClone(rows);frontRows[1].rgb={sha256:'b'.repeat(64)};
  const args={attachment,frontRows,reference,authorRoot:root};
  assert.equal((await resolveNativeUpperAttachment({...args,reference:undefined})).row,undefined);
  const result=await resolveNativeUpperAttachment(args);assert.deepEqual(result.row,row);assert.equal(result.records.length,3);
  assert.deepEqual((await resolveNativeUpperAttachment({...args,frontRows:rows,reference:undefined})).row,row,'legacy bank selection stays exact');
  await assert.rejects(resolveNativeUpperAttachment({...args,attachment:{...attachment,upperIncisalY:.06}}),/calibration changed/);
  await assert.rejects(resolveNativeUpperAttachment({...args,frontRows:[{...base,rgb:{sha256:'c'.repeat(64)}},...frontRows.slice(1)]}),/another base/);
  await assert.rejects(resolveNativeUpperAttachment({...args,reference:{...reference,measurement:{...measurement,path:'../escaped.json'}}}),/escaped/);
  await fs.appendFile(path.join(root,rgb.path),'changed');await assert.rejects(resolveNativeUpperAttachment(args),/changed|hash|bytes|size|mismatch/i);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
