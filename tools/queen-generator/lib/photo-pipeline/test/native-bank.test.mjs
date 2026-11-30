import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {angularCoverage} from '../lib/angular-coverage.mjs';
import {chooseNativeBank,coverageRetryPlan} from '../lib/native-bank.mjs';
import {NATIVE_POSE_POLICY,measureNativePose} from '../lib/native-pose.mjs';
import {selectNeutralViews,readSelectedNeutralViews} from '../lib/neutral-views.mjs';
import {fileRecord,freshJson,sha} from '../lib/files.mjs';
import {png} from './fixture-stage.mjs';

const ids=[5,10,13,1],control=[[-1,0],[0,-1],[1,0],[0,1]],topology=[[0,1,2],[0,2,3],[0,3,4],[0,4,1]];
const recipe={nativePosePolicy:NATIVE_POSE_POLICY,observedBank:{routes:ids.map((pointId,i)=>({pointId,control:control[i]})),topology}};
const poses=[[-17.375,-6.327],[1.826,-14.033],[28.771,-6.047],[-.352,19.337]];
const request=(pointId)=>({pointId,yaw:control[ids.indexOf(pointId)][0]*22,pitch:control[ids.indexOf(pointId)][1]*14,prompt:'pose '+pointId});
const candidate=(pointId,[yaw,pitch],attempt=0)=>({pointId,attempt,request:request(pointId),quality:{accepted:true},rgb:{sha256:'image-'+pointId+'-'+attempt},pose:{measurement:{path:'pose-'+pointId+'-'+attempt},quality:measureNativePose({faces:1,angles:{yaw,pitch,roll:0}},{faces:1,angles:{yaw:0,pitch:0,roll:0}},request(pointId))}});
test('the real old Alba bank fails coverage despite every individual photo being usable',()=>{
 const attempts=ids.map((id,i)=>candidate(id,poses[i]));
 assert.ok(attempts.every(a=>a.pose.quality.accepted));
 const bank=chooseNativeBank(attempts,recipe);
 assert.equal(bank.coverage.accepted,false);
 assert.ok(bank.coverage.supported.yaw.negative<13.2);
 const retry=coverageRetryPlan(bank,recipe,()=>3);
 assert.equal(retry.pointId,5);assert.ok(retry.scale>1.2);assert.equal(retry.basis.length,4);
 assert.equal(coverageRetryPlan(bank,recipe,()=>0),null);
});
test('selection retains a previous good photo and changes only the view needed to cover 16/9',()=>{
 const attempts=ids.map((id,i)=>candidate(id,poses[i]));
 attempts.push(candidate(5,[-20.953,-4.199],1));
 attempts.push(candidate(5,[-35,4],2));
 const bank=chooseNativeBank(attempts,recipe);
 assert.equal(bank.coverage.accepted,true);
 assert.equal(bank.selected.find(c=>c.pointId===5).rgb.sha256,'image-5-1');
 assert.deepEqual(bank.coverage.requested,{yaw:16,pitch:9});
 for(const sign of [-1,1])assert.ok(bank.coverage.supported.yaw[sign<0?'negative':'positive']>=16);
});
test('missing angular directions are rejected instead of yielding infinite support',()=>{
 const coverage=angularCoverage([[0,0],[1,1],[2,2],[3,3],[4,4]],topology);
 assert.equal(coverage.accepted,false);assert.equal(coverage.deficits.length,4);
});

test('a joint coverage deficit automatically retries its limiting view and verifies the evidence',async t=>{
 const work=fileURLToPath(new URL('../.test-work/',import.meta.url));await fs.mkdir(work,{recursive:true});
 const root=await fs.mkdtemp(path.join(work,'bank-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const raw=path.join(root,'raw'),out=path.join(root,'vision');await fs.mkdir(raw);await fs.mkdir(out);
 const original=path.join(root,'original.png');await fs.writeFile(original,png(1024));
 const source={role:'original-head-photo',path:original,sha256:sha(await fs.readFile(original))};
 const contour=h=>[[0,0],[25,-h],[75,-h],[100,0],[75,h],[25,h]];
 const vision={imageSize:[768,768],regions:{leftEye:contour(14),rightEye:contour(14),innerLips:contour(1)}};
 const rows=[];for(const id of ids){const rgb=path.join(root,'initial-'+id+'.png');await fs.writeFile(rgb,png(768));rows.push({...request(id),rgb,sha256:sha(await fs.readFile(rgb))});await freshJson(path.join(out,id+'.json'),vision);}
 await freshJson(path.join(raw,'manifest.json'),{schema:'queen.head.raw-photo-input.v1',source,frames:rows.map(({pointId})=>request(pointId))});
 let generations=0;
 const ctx={runtime:{recipe:{...recipe,rawRequests:rows.map(({pointId})=>request(pointId)),flux:{fixture:true},neutralViewPolicy:{schema:'queen.head.neutral-view-policy.v1',retries:ids.map(pointId=>({pointId,attempts:[{...request(pointId),prompt:'retry '+pointId}]}))}},sources:{flux:'fixture',poseMeasure:'measure',eyelidModel:'model'}},stagePaths:{rawManifest:raw,visionRaw:out},run:async(command,vars)=>{
  if(command.executable==='vision')return freshJson(command.args[1],vision);
  if(command.executable==='pythonEyelids'){
   const input=JSON.parse(await fs.readFile(command.args[2],'utf8')).images[0];
   const m=/initial-(\d+)\.png$/.exec(input.rgb.path);
   const [yaw,pitch]=input.rgb.path===original?[0,0]:m?poses[ids.indexOf(Number(m[1]))]:[-24,-1];
   return freshJson(command.args[6],{schema:'queen.native-pose.measurements.v1',modelSha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',mediapipeVersion:'0.10.21',sourceRgbEdited:false,rows:[{id:input.id,faces:1,imageSha256:input.rgb.sha256,angles:{yaw,pitch,roll:0}}]});
  }
  generations++;const manifest=JSON.parse(await fs.readFile(vars.manifest,'utf8'));await fs.mkdir(vars.out);
  const rgb=path.join(vars.out,'photo.png');await fs.writeFile(rgb,png(768));
  return freshJson(path.join(vars.out,'receipt.json'),{schema:'queen.head.raw-photo-generation.v1',status:'complete',finishedUtc:'2026-10-07T00:00:00Z',manifestSha256:(await fileRecord(vars.manifest)).sha256,sourceSha256:source.sha256,recipe:ctx.runtime.recipe.flux,rawPhotoOnly:true,posedGuideUsed:false,targetPackUsed:false,frames:[{...manifest.frames[0],rgb,sha256:sha(await fs.readFile(rgb)),sourceSha256:source.sha256}]});
 }};
 await selectNeutralViews(ctx,out,rows,async()=>{});assert.equal(generations,1);
 const selected=await readSelectedNeutralViews(ctx,rows);assert.equal(selected.length,4);
 const file=path.join(out,'neutral-selection.json'),proof=JSON.parse(await fs.readFile(file,'utf8'));
 assert.equal(proof.coverage.accepted,true);assert.equal(proof.attempts.at(-1).coverageRetry.pointId,5);
 proof.attempts.at(-1).coverageRetry.scale+=.1;await fs.writeFile(file,JSON.stringify(proof));
 await assert.rejects(readSelectedNeutralViews(ctx,rows),e=>e.code==='CONTRACT'&&e.message.includes('deficit'));
});
