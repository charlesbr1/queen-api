import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileRecord,readJson,freshJson} from '../lib/files.mjs';
import {bindNativePromptExpansion,prepareNativeCaption,verifyNativeCaption,prepareNativeManifest,verifyNativeManifest,nativeCaptionFramingDiagnostic,NATIVE_CAPTION_GUARD_POLICY} from '../lib/native-prompt-expansion.mjs';
import {executeStage} from '../lib/stages.mjs';
import {rawRequests} from '../lib/manifest.mjs';
import {png} from './fixture-stage.mjs';
import {commandDeadline} from '../lib/process.mjs';
import {failureDiagnostic} from '../../portrait-build/failure-diagnostic.mjs';
import {configureNativeCaptionFixture} from './native-caption-fixture.mjs';
async function setup(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-native-caption-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const ctx={runtime:{},run:()=>assert.fail('Only a caption may run in this fixture')},calls=await configureNativeCaptionFixture(ctx,root),refs=[];
 for(const name of ['pose','source']){const f=path.join(root,name+'.png');await fs.writeFile(f,name);refs.push(await fileRecord(f));}
 return {ctx,calls,refs,root};
}
const request={pointId:5,yaw:-22,pitch:0,prompt:'Turn the head to the left.'};
test('native captions are explicit and reject historic imports before any inference',async()=>{
 assert.equal(await bindNativePromptExpansion({}),null);
 const ctx={runtime:{},run:()=>assert.fail('Legacy recipe must not invoke captions')};
 assert.deepEqual(await prepareNativeCaption(ctx,'/nonexistent',request,[]),{frame:request});
 for(const field of ['rawCache','rawViewCache','nativeAttemptCache','nativeAcquisitionInputs','expressionCache'])await assert.rejects(bindNativePromptExpansion({recipe:{nativePromptInstructionPolicy:'bfl-i2i-native-scene-v1'},[field]:[{}]}),/fresh job/);
 await assert.rejects(bindNativePromptExpansion({recipe:{nativePromptInstructionPolicy:'unknown'}}),/Unknown native caption policy/);
});
test('one caption binds source instruction, effective text, ordered references and a 15 minute deadline',async t=>{
 const f=await setup(t),p=await prepareNativeCaption(f.ctx,f.root,request,f.refs);
 assert.equal(p.frame.prompt,'Photograph: '+request.prompt);assert.deepEqual(f.calls[0].execution,{timeoutMs:900000});
 await verifyNativeCaption(f.ctx,p.proof,request,p.frame,f.refs);
 for(const [r,a,refs]of [[{...request,prompt:'Open the mouth.'},p.frame,f.refs],[request,{...p.frame,prompt:'Invented text'},f.refs],[request,p.frame,[...f.refs].reverse()]])
  await assert.rejects(verifyNativeCaption(f.ctx,p.proof,r,a,refs),e=>e.code==='CONTRACT');
 await assert.rejects(verifyNativeCaption(f.ctx,null,request,p.frame,f.refs),/proof required/);
 await fs.appendFile(f.refs[0].path,'changed');
 await assert.rejects(verifyNativeCaption(f.ctx,p.proof,request,p.frame,f.refs),e=>e.code==='HASH_MISMATCH');
});
test('raw and expression manifest shapes stay native; missing or edited captions cannot be selected',async t=>{
 const f=await setup(t),out=path.join(f.root,'raw');await fs.mkdir(out);
 const original={schema:'queen.head.raw-photo-input.v1',source:f.refs[1],frames:[request]};
 const actual=await prepareNativeManifest(f.ctx,out,original);
 assert.deepEqual(Object.keys(actual),Object.keys(original));assert.deepEqual(Object.keys(actual.frames[0]),Object.keys(request));
 assert.equal((await verifyNativeManifest(f.ctx,out,actual,original.frames)).size,1);
 const exprOut=path.join(f.root,'expression');await fs.mkdir(exprOut);
 const expr={schema:'queen.face.expression-input.v1',rootPhoto:f.refs[1],frames:[{id:'blink-front',input:f.refs[0],expression:{blink:1},prompt:'Both eyes closed.'}]};
 const expanded=await prepareNativeManifest(f.ctx,exprOut,expr);await verifyNativeManifest(f.ctx,exprOut,expanded,expr.frames);
 const sidecar=await readJson(path.join(exprOut,'native-captions.json'));
 const evidence=await readJson(sidecar.value.captions[0].proof.path);
 await fs.appendFile(evidence.value.caption.path,'changed');
 await assert.rejects(verifyNativeManifest(f.ctx,exprOut,expanded,expr.frames),e=>e.code==='HASH_MISMATCH');
});
test('partial native caption stops before a photo and cannot replay the same invocation',async t=>{
 const f=await setup(t);f.ctx.run=async()=>{throw Object.assign(Error('fixture deadline'),{code:'TIMEOUT'});};
 await assert.rejects(prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]),e=>e.code==='TIMEOUT');
 const failure=(await readJson(path.join(f.root,'caption-pose-5','failure.json'))).value;
 assert.equal(failure.error.code,'TIMEOUT');
 await assert.rejects(prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]),e=>e.code==='EEXIST');
 await assert.rejects(fs.access(path.join(f.root,'caption-pose-5','evidence.json')));
});
test('caption receipt must finish with the pinned helper and bounded token count',async t=>{
 for(const invalid of ['incomplete','tokens','helper']){
  const f=await setup(t),prior=f.ctx.run;
  f.ctx.run=async(...args)=>{await prior(...args);const file=path.join(args[1].out,'receipt.json'),r=(await readJson(file)).value;
   if(invalid==='incomplete')r.status='running';if(invalid==='tokens')r.frames[0].generatedTokens=3585;if(invalid==='helper')r.helper.sha256='0'.repeat(64);
   await fs.writeFile(file,JSON.stringify(r));};
  await assert.rejects(prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]),e=>e.code==='CONTRACT');
 }
});
test('a stage deadline cannot lengthen or disable the enclosing command budget',()=>{
 assert.equal(commandDeadline(3600000,{timeoutMs:900000}),900000);
 assert.equal(commandDeadline(100,{timeoutMs:900000}),100);
 assert.equal(commandDeadline(0,{timeoutMs:900000}),900000);
 assert.equal(commandDeadline(100,{}),100);assert.equal(commandDeadline(0,{}),0);
 for(const timeoutMs of [0,-1,NaN,1.5])assert.throws(()=>commandDeadline(100,{timeoutMs}),e=>e.code==='CONFIG');
 assert.throws(()=>commandDeadline(100,{other:10}),e=>e.code==='CONFIG');
});


test('raw and expression preparation stages actually send native captions while preserving source references',async t=>{
 const f=await setup(t),source=path.join(f.root,'source.png');await fs.writeFile(source,png(1024));
 f.ctx.runtime.prepare={guide:'source.png'};f.ctx.runtime.recipe.rawRequests=[request];f.ctx.stagePaths={preparePhoto:f.root};
 const raw=path.join(f.root,'raw-stage');await executeStage('rawManifest',f.ctx,raw);
 const m=(await readJson(path.join(raw,'manifest.json'))).value;assert.equal(m.frames[0].prompt,'Photograph: '+request.prompt);
 assert.equal(m.source.path,source);
 const observed=path.join(f.root,'observed');await fs.mkdir(observed);await freshJson(path.join(observed,'observations.json'),{nodes:[{}]});
 f.ctx.stagePaths.observedPrepare=observed;f.ctx.runtime.recipe.observedBank={routes:[]};
 f.ctx.runtime.recipe.expressionTracks=[{id:'blink',label:'Blink',anchor:0,channel:'blink',prompt:'Eyes closed.'}];
 const expr=path.join(f.root,'expression-stage');await executeStage('expressionManifest',f.ctx,expr);
 const e=(await readJson(path.join(expr,'manifest.json'))).value;
 assert.equal(e.frames[0].prompt,'Photograph: Eyes closed.');assert.equal(e.frames[0].input.path,source);
 assert.equal(f.calls.length,2);
});


test('selected head/gaze wording reaches the caption helper and its verified raw manifest',async t=>{
 const f=await setup(t),source=path.join(f.root,'source.png');await fs.writeFile(source,png(1024));
 f.ctx.runtime.prepare={guide:'source.png'};f.ctx.runtime.recipe.rawRequests=[{pointId:1,yaw:0,pitch:14,prompt:'Original ambiguous chest instruction.'}];
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-separated-v1';f.ctx.stagePaths={preparePhoto:f.root};
 const out=path.join(f.root,'stage');await executeStage('rawManifest',f.ctx,out);
 const manifest=(await readJson(path.join(out,'manifest.json'))).value;
 const original=rawRequests(f.ctx.runtime.recipe);assert.match(manifest.frames[0].prompt,/14 degrees/);
 assert.match(manifest.frames[0].prompt,/pupils directed at the viewer/);assert.doesNotMatch(manifest.frames[0].prompt,/ambiguous chest/);
 await verifyNativeManifest(f.ctx,out,manifest,original);
 assert.equal(f.ctx.runtime.recipe.rawRequests[0].prompt,'Original ambiguous chest instruction.');
});


const contradictory='Show only her head, with no neck, shoulders, clothing, or other body details visible.';
async function guarded(t,captions){
 const f=await setup(t);f.ctx.runtime.recipe.nativeCaptionGuardPolicy=NATIVE_CAPTION_GUARD_POLICY;
 const run=f.ctx.run;let index=0;
 f.ctx.run=async(...args)=>{
  const text=captions[index++];if(text instanceof Error)throw text;
  await run(...args);const file=path.join(args[1].out,'receipt.json'),receipt=(await readJson(file)).value;
  await fs.writeFile(receipt.frames[0].caption.path,text);receipt.frames[0].caption=await fileRecord(receipt.frames[0].caption.path);
  await fs.writeFile(file,JSON.stringify(receipt));
 };
 return f;
}
test('framing diagnosis detects the observed PUP contradiction without rejecting pose edits or prohibitions',()=>{
 assert.deepEqual(nativeCaptionFramingDiagnostic(contradictory).reasons,['head-only-crop','body-region-invisible']);
 for(const caption of ['No visible shoulders.','Her neck is cropped out.','Remove the shoulders from the image.'])assert.equal(nativeCaptionFramingDiagnostic(caption).accepted,false);
 for(const caption of ['Change only the head orientation. Keep the neck and shoulders visible.','Show only the head and shoulders.','Show only the head-and-shoulders portrait.','Show only the head rotation.','Do not remove the shoulders. Never hide the neck.','Preserve the neck with no neck movement.','Remove neck wrinkles.'])assert.equal(nativeCaptionFramingDiagnostic(caption).accepted,true,caption);
});
test('caption framing policy rejects unknown or implicit selection before preparation',async()=>{
 for(const recipe of [{nativeCaptionGuardPolicy:NATIVE_CAPTION_GUARD_POLICY},{nativePromptInstructionPolicy:'bfl-i2i-native-scene-v1',nativeCaptionGuardPolicy:'unknown'}])await assert.rejects(bindNativePromptExpansion({recipe}),e=>e.code==='CONFIG');
});
test('one rejected caption is repaired before any photograph with exact evidence and total caption cost',async t=>{
 const f=await guarded(t,[contradictory,'A photograph of the same person with head bowed, neck and shoulders visible.']);
 const result=await prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]);
 assert.equal(f.calls.length,2);for(const c of f.calls)assert.deepEqual(c.execution,{timeoutMs:900000});
 const second=(await readJson(f.calls[1].command.args[2])).value.frames[0];assert.match(second.prompt,/original crop and the neck and shoulders visible/);assert.ok(second.prompt.endsWith(request.prompt));assert.deepEqual(second.references,[f.refs[1]]);
 assert.equal(result.seconds,2);assert.equal(result.generatedTokens,20);assert.equal(result.frame.pointId,request.pointId);
 const checked=await verifyNativeCaption(f.ctx,result.proof,request,result.frame,[f.refs[1]]);assert.equal(checked.seconds,2);
 const proof=(await readJson(result.proof.path)).value;assert.equal(proof.attempts.length,2);assert.equal(proof.selectedAttempt,2);assert.equal(proof.attempts[0].diagnostic.accepted,false);
 // Rehashing a forged decision must not make its meaning authoritative.
 proof.attempts[0].diagnostic.accepted=true;await fs.writeFile(result.proof.path,JSON.stringify(proof));
 await assert.rejects(verifyNativeCaption(f.ctx,await fileRecord(result.proof.path),request,result.frame,[f.refs[1]]),e=>e.code==='CONTRACT');
 proof.attempts.shift();proof.selectedAttempt=1;await fs.writeFile(result.proof.path,JSON.stringify(proof));
 await assert.rejects(verifyNativeCaption(f.ctx,await fileRecord(result.proof.path),request,result.frame,[f.refs[1]]),e=>e.code==='CONTRACT');
});
test('a valid first caption consumes no extra preparation and guards cannot be relabelled',async t=>{
 const f=await guarded(t,['A portrait with the head turned and the shoulders in the original framing.']);
 const result=await prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]);assert.equal(f.calls.length,1);assert.equal(result.seconds,1);
 delete f.ctx.runtime.recipe.nativeCaptionGuardPolicy;
 await assert.rejects(verifyNativeCaption(f.ctx,result.proof,request,result.frame,[f.refs[1]]),e=>e.code==='CONTRACT');
});
test('two contradictory captions stop with evidence and cannot replay the closed directory',async t=>{
 const f=await guarded(t,[contradictory,contradictory]);
 let refusal;await assert.rejects(prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]),e=>{refusal=e;return e.code==='NATIVE_CAPTION_FRAMING';});assert.equal(f.calls.length,2);
 assert.ok(!refusal.message.includes(f.root));
 const diagnosis=await failureDiagnostic({out:path.join(f.root,'portrait'),nativeRoot:f.root,stage:'native',error:refusal,evidence:{kind:'fresh-photo-only'}});
 assert.equal(diagnosis.nativeCaptionFailure.reason,'framing-contradiction');assert.equal(diagnosis.nativeCaptionFailure.photographsGenerated,0);assert.equal(diagnosis.visualAccepted,false);
 const refusalData=(await readJson(refusal.nativeCaptionFailure.path)).value,captionProof=(await readJson(refusalData.attempts[0].proof.path)).value;
 await fs.appendFile(captionProof.caption.path,'edited');
 const invalid=await failureDiagnostic({out:path.join(f.root,'portrait'),nativeRoot:f.root,stage:'native',error:refusal,evidence:{kind:'fresh-photo-only'}});
 assert.equal(invalid.nativeCaptionFailure,undefined);assert.equal(invalid.evidenceUnavailable[0].kind,'native-caption-framing-refusal');
 const failed=(await readJson(path.join(f.root,'caption-pose-5-framing','qualification.failed.json'))).value;
 assert.equal(failed.status,'failed');assert.equal(failed.attempts.length,2);assert.equal(failed.selectedAttempt,null);assert.ok(failed.attempts.every(a=>!a.diagnostic.accepted));
 await assert.rejects(prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]),e=>e.code==='EEXIST');assert.equal(f.calls.length,2);
});
test('a repair timeout preserves the first refusal without a third attempt',async t=>{
 const f=await guarded(t,[contradictory,Object.assign(Error('fixture caption timeout'),{code:'TIMEOUT'})]);
 await assert.rejects(prepareNativeCaption(f.ctx,f.root,request,[f.refs[1]]),e=>e.code==='TIMEOUT');
 const failure=(await readJson(path.join(f.root,'caption-pose-5-framing','qualification.failed.json'))).value;
 assert.equal(failure.failedAttempt,2);assert.equal(failure.attempts.length,1);assert.equal(failure.error.code,'TIMEOUT');
});
test('guarded raw manifests replay both caption preparations while other expression requests keep their route',async t=>{
 const f=await guarded(t,[contradictory,'Keep the neck and shoulders visible while turning the head.','Photograph with eyes closed.']);
 const rawOut=path.join(f.root,'raw');await fs.mkdir(rawOut);const raw={schema:'queen.head.raw-photo-input.v1',source:f.refs[1],frames:[request]};
 const actual=await prepareNativeManifest(f.ctx,rawOut,raw);await verifyNativeManifest(f.ctx,rawOut,actual,raw.frames);
 const expression={id:'blink-front',input:f.refs[1],expression:{blink:1},prompt:'Close both eyes.'};
 const p=await prepareNativeCaption(f.ctx,f.root,expression,[f.refs[1]]);await verifyNativeCaption(f.ctx,p.proof,expression,p.frame,[f.refs[1]]);
 assert.equal((await readJson(p.proof.path)).value.schema,'queen.native-caption-evidence.v1');assert.equal(f.calls.length,3);
});


for(const policy of ['fixed-native-instructions-v1','fixed-native-instructions-v2'])test('fixed native instructions pass raw and expression stages verbatim without a caption runtime: '+policy,async t=>{
 const f=await setup(t);f.ctx.runtime.recipe.nativePromptInstructionPolicy=policy;
 delete f.ctx.runtime.sources.oralPromptBackend;delete f.ctx.runtime.executables.pythonPrompt;
 f.ctx.run=()=>assert.fail('Fixed preparation must not invoke a model');
 const source=path.join(f.root,'source.png');await fs.writeFile(source,png(1024));
 f.ctx.runtime.prepare={guide:'source.png'};f.ctx.runtime.recipe.rawRequests=[request];
 f.ctx.runtime.recipe.nativePoseInstructionPolicy='head-and-gaze-separated-v1';f.ctx.stagePaths={preparePhoto:f.root};
 const raw=path.join(f.root,'raw-stage');await executeStage('rawManifest',f.ctx,raw);
 const manifest=(await readJson(path.join(raw,'manifest.json'))).value;
 assert.deepEqual(manifest.frames,rawRequests(f.ctx.runtime.recipe));
 assert.equal((await verifyNativeManifest(f.ctx,raw,manifest,manifest.frames)).size,1);
 const sidecar=(await readJson(path.join(raw,'native-captions.json'))).value;
 assert.equal(sidecar.policy,policy);assert.equal(sidecar.captions[0].generatedTokens,0);
 const exprOut=path.join(f.root,'expr');await fs.mkdir(exprOut);
 const expr={schema:'queen.face.expression-input.v1',rootPhoto:f.refs[1],frames:[{id:'blink-front',input:f.refs[0],expression:{blink:1},prompt:'Both eyes closed.'}]};
 const actual=await prepareNativeManifest(f.ctx,exprOut,expr);assert.deepEqual(actual,expr);
 assert.equal((await verifyNativeManifest(f.ctx,exprOut,actual,expr.frames)).size,1);
 assert.equal(f.calls.length,0);
});
test('fixed native proof binds measured retry text, coordinates, reference order and zero model cost',async t=>{
 const f=await setup(t);f.ctx.runtime.recipe.nativePromptInstructionPolicy='fixed-native-instructions-v1';
 f.ctx.runtime.recipe.nativeCaptionGuardPolicy=NATIVE_CAPTION_GUARD_POLICY;
 const retry={...request,prompt:'Turn the head 40 degrees toward frame-left. Keep the neck and shoulders visible.'};
 const prepared=await prepareNativeCaption(f.ctx,f.root,retry,f.refs);
 assert.deepEqual(prepared.frame,retry);assert.equal(prepared.seconds,0);assert.equal(prepared.generatedTokens,0);assert.equal(f.calls.length,0);
 await verifyNativeCaption(f.ctx,prepared.proof,retry,prepared.frame,f.refs);
 for(const [original,actual,refs]of [[{...retry,prompt:'Other instruction'},retry,f.refs],[retry,{...retry,yaw:-16},f.refs],[retry,retry,[...f.refs].reverse()]])
  await assert.rejects(verifyNativeCaption(f.ctx,prepared.proof,original,actual,refs),e=>e.code==='CONTRACT');
 const proof=(await readJson(prepared.proof.path)).value;proof.generatedTokens=10;await fs.writeFile(prepared.proof.path,JSON.stringify(proof));
 await assert.rejects(verifyNativeCaption(f.ctx,await fileRecord(prepared.proof.path),retry,retry,f.refs),e=>e.code==='CONTRACT');
 await assert.rejects(prepareNativeCaption(f.ctx,f.root,retry,f.refs),e=>e.code==='EEXIST');
 await fs.appendFile(f.refs[0].path,'changed');
 await assert.rejects(verifyNativeCaption(f.ctx,prepared.proof,retry,retry,f.refs),e=>e.code==='HASH_MISMATCH');
});
test('fixed instructions keep framing refusals and cannot bless old native caches',async t=>{
 const f=await setup(t);f.ctx.runtime.recipe.nativePromptInstructionPolicy='fixed-native-instructions-v1';f.ctx.runtime.recipe.nativeCaptionGuardPolicy=NATIVE_CAPTION_GUARD_POLICY;
 await assert.rejects(prepareNativeCaption(f.ctx,f.root,{...request,prompt:contradictory},f.refs),e=>e.code==='NATIVE_CAPTION_FRAMING');
 assert.equal(f.calls.length,0);
 for(const field of ['rawCache','rawViewCache','nativeAttemptCache','nativeAcquisitionInputs','expressionCache'])
  await assert.rejects(bindNativePromptExpansion({...f.ctx.runtime,[field]:[{}]}),/fresh job/);
 await assert.rejects(bindNativePromptExpansion({recipe:{nativePromptInstructionPolicy:'fixed-native-instructions-v1',flux:{model:'flux2'}}}),/require FLUX 3/);
});


test('authored expression prompts preserve all six routes and leave historical text unchanged',async()=>{
 const {expressionRequests}=await import('../lib/expression-stages.mjs');
 const recipe={expressionComposition:'portrait-v1-features',observedBank:{routes:[{},{},{},{}]},expressionTracks:[
  ...Array.from({length:5},(_,anchor)=>({id:'mouth-'+anchor,label:'Mouth',anchor,channel:'jawOpen',amount:1,prompt:'Legacy mouth wording.'})),
  {id:'blink',label:'Blink',anchor:0,channel:'blink',amount:1,prompt:'Legacy blink wording.'}]};
 const before=structuredClone(recipe);assert.deepEqual(expressionRequests(recipe),before.expressionTracks);
 const fixed=expressionRequests({...recipe,nativePromptInstructionPolicy:'fixed-native-instructions-v1'});
 assert.deepEqual(fixed.map(({prompt,...r})=>r),before.expressionTracks.map(({prompt,...r})=>r));
 assert.deepEqual(recipe,before);assert.ok(fixed.every((r,i)=>r.prompt!==recipe.expressionTracks[i].prompt));
});
