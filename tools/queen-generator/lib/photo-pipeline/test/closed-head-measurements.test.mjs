import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {png} from './fixture-stage.mjs';
import {fileRecord, freshJson, readJson} from '../lib/files.mjs';
import {prepareClosedHeadMeasurements} from '../lib/closed-head-measurements.mjs';

const modelSha256='64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';
async function setup(t) {
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'closed-head-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const raw=path.join(root,'visionRaw');await fs.mkdir(raw);
  const source=path.join(root,'source.png');await fs.writeFile(source,png(768));
  const rgb=await fileRecord(source);
  const document=(id,hash)=>({schema:'queen.native-pose.measurements.v1',modelSha256,
    mediapipeVersion:'0.10.21',sourceRgbEdited:false,
    rows:[{id,imageSha256:hash,faces:1,landmarks:Array.from({length:478},()=>[.5,.5,0])}]});
  const nodes=[{pointId:0,rgb}];
  for(let i=1;i<=4;i++) {
    const file=path.join(raw,i+'.pose.json');await freshJson(file,document('cached-'+i,rgb.sha256));
    nodes.push({pointId:i,rgb,nativePoseMeasurement:await fileRecord(file)});
  }
  const bank=path.join(root,'bank.json');await freshJson(bank,{nodes});
  let measurements=0;
  const ctx={runtime:{recipe:{nativePosePolicy:{}},sources:{poseMeasure:'fixture',eyelidModel:'fixture-model'}},
    stagePaths:{visionRaw:raw},run:async command=>{
      assert.equal(command.executable,'pythonEyelids');measurements++;
      const {value}=await readJson(command.args[2]),input=value.images[0];
      assert.equal(input.id,'native-neutral');
      await freshJson(command.args[6],document(input.id,input.rgb.sha256));
    }};
  return {root,bank,nodes,ctx,measurements:()=>measurements};
}

test('closed-head preparation reuses four exact cached measurements and measures only resized neutral',async t=>{
  const f=await setup(t),result=await prepareClosedHeadMeasurements(f.ctx,f.bank,path.join(f.root,'measurements'));
  const {value}=await readJson(result.path);
  assert.equal(f.measurements(),1);
  assert.equal(value.sourceBankSha256,(await fileRecord(f.bank)).sha256);
  assert.equal(value.rows.length,5);
  for(let i=1;i<5;i++)assert.deepEqual(value.rows[i].measurement,f.nodes[i].nativePoseMeasurement);
});

test('changed cached document is rejected before derived controls exist',async t=>{
  const f=await setup(t);await fs.appendFile(f.nodes[1].nativePoseMeasurement.path,' ');
  await assert.rejects(prepareClosedHeadMeasurements(f.ctx,f.bank,path.join(f.root,'measurements')),
    e=>e.code==='HASH_MISMATCH');
});

test('a hash-valid cached measurement from the 1024px parent is refused',async t=>{
  const f=await setup(t),file=f.nodes[1].nativePoseMeasurement.path,{value}=await readJson(file);
  value.rows[0].imageSha256='0'.repeat(64);await fs.writeFile(file,JSON.stringify(value));
  f.nodes[1].nativePoseMeasurement=await fileRecord(file);await fs.writeFile(f.bank,JSON.stringify({nodes:f.nodes}));
  await assert.rejects(prepareClosedHeadMeasurements(f.ctx,f.bank,path.join(f.root,'measurements')),
    e=>e.code==='CONTRACT'&&e.message.includes('binding'));
});
