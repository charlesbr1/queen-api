import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {fixedHeadPrompt,fixedExpressionPrompt,fixedOralPrompt} from '../lib/portrait-authoring/fixed-prompts.mjs';
import {rawRequests} from '../lib/photo-pipeline/lib/manifest.mjs';
import {portraitNativeRuntime} from '../lib/portrait-build/native-profile.mjs';
import {bindNativePromptExpansion} from '../lib/photo-pipeline/lib/native-prompt-expansion.mjs';
import {bindOralPromptExpansion,validFixedOralPromptConfig} from '../lib/portrait-authoring/prompt-expansion.mjs';
import {NATIVE_POSE_POLICY} from '../lib/photo-pipeline/lib/native-pose.mjs';
const bank=JSON.parse(await fs.readFile(new URL('../lib/portrait-authoring/fixed-prompts-v2.json',import.meta.url)));
const example=JSON.parse(await fs.readFile(new URL('../config/manifest.example.json',import.meta.url)));
const nativePolicy='fixed-native-instructions-v2',oralPolicy='fixed-natural-lip-pose-v2';
test('all fifty candidate instructions reach their existing coordinates verbatim',()=>{
 const recipe={...example.runtime.recipe,nativePromptInstructionPolicy:nativePolicy,oralPromptInstructionPolicy:oralPolicy,
  nativePoseInstructionPolicy:'head-and-gaze-cardinal-retry-v1',nativeCaptionGuardPolicy:'preserve-head-framing-v1',nativePosePolicy:NATIVE_POSE_POLICY,
  flux:{...example.runtime.recipe.flux,model:'black-forest-labs/flux-3-image-klein'}};
 const before=structuredClone(recipe),head=rawRequests(recipe),selected=portraitNativeRuntime({recipe});
 assert.equal(head.length,4);assert.equal(selected.recipe.expressionTracks.length,6);let count=0;
 for(const row of bank.prompts){
  let prompt;
  if(row.kind==='head')prompt=head.find(r=>r.pointId===Number(row.role)).prompt;
  else if(row.kind==='expression')prompt=selected.recipe.expressionTracks.find(r=>r.id===row.role).prompt;
  else prompt=fixedOralPrompt(row.angle,row.expression,oralPolicy);
  assert.equal(prompt,row.prompt,row.kind+':'+row.role);count++;
 }
 assert.equal(count,50);assert.deepEqual(recipe,before);assert.deepEqual(recipe.nativePosePolicy,NATIVE_POSE_POLICY);
 assert.equal(bank.status,'experimental-unqualified');
});
test('the candidate is opt-in and cannot silently alter earlier fixed wording',()=>{
 assert.equal(fixedHeadPrompt({yaw:-22,pitch:0}),fixedHeadPrompt({yaw:-22,pitch:0},'fixed-native-instructions-v1'));
 assert.notEqual(fixedHeadPrompt({yaw:-22,pitch:0}),fixedHeadPrompt({yaw:-22,pitch:0},nativePolicy));
 for(const run of [()=>fixedHeadPrompt({yaw:-22,pitch:0},'future'),()=>fixedExpressionPrompt({channel:'jawOpen',anchor:0},'future'),()=>fixedOralPrompt('front',{jawOpen:1,mouthWidth:0},'future')])assert.throws(run,e=>e.code==='CONFIG');
});
test('both native and oral candidate policies select zero-caption preparation without PUP',async()=>{
 const recipe={nativePromptInstructionPolicy:nativePolicy,oralPromptInstructionPolicy:oralPolicy,oralStrategy:'separate-oral-materials-v1',flux:{model:'black-forest-labs/flux-3-image-klein'}};
 assert.equal((await bindNativePromptExpansion({recipe})).schema,'queen.native-fixed-prompts.v1');
 const config=await bindOralPromptExpansion({recipe});assert.equal(config.instructionPolicy,oralPolicy);assert.ok(validFixedOralPromptConfig(config));
 for(const extra of [{sources:{oralPromptBackend:'/no-pup'}},{executables:{pythonPrompt:'/no-pup'}}])await assert.rejects(bindOralPromptExpansion({recipe,...extra}),/without a PUP/);
 await assert.rejects(bindNativePromptExpansion({recipe,rawViewCache:[{}]}),/fresh job/);
 assert.equal(validFixedOralPromptConfig({...config,instructionPolicy:'unknown'}),false);
});
