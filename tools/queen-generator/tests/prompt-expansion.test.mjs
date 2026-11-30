import test from 'node:test';
import assert from 'node:assert/strict';
import {bindOralPromptExpansion,oralPromptTimeouts,validOralPromptTimeouts} from '../lib/portrait-authoring/prompt-expansion.mjs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
test('caption expansion is explicit and fails incomplete selection before inference', async () => {
  assert.equal(await bindOralPromptExpansion({}), null);
  for (const runtime of [{sources:{oralPromptBackend:'/missing'}}, {executables:{pythonPrompt:'/missing'}},
    {recipe:{oralPromptInstructionPolicy:'parted-lips-material-v1'}},
    {recipe:{oralPromptInstructionPolicy:'parted-lips-short-speech-v1'}},
    {recipe:{oralPromptInstructionPolicy:'parted-lips-short-speech-v2'}},
    {recipe:{oralPromptInstructionPolicy:'parted-lips-short-speech-v3'}},
    {recipe:{oralPromptInstructionPolicy:'parted-lips-short-speech-v4'}},
    {recipe:{oralPromptInstructionPolicy:'parted-lips-short-speech-v5'}},
    {sources:{oralPromptBackend:'/missing'},executables:{pythonPrompt:'/missing'},recipe:{flux:{model:'flux2'}}}]) {
    await assert.rejects(bindOralPromptExpansion(runtime), /Oral caption expansion requires/);
  }
});
test('caption provenance, bounded feedback and model ownership', () => {
  const result=spawnSync('python3',[path.join(import.meta.dirname,'prompt-expansion.test.py')], {
    encoding:'utf8',timeout:60000,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});

test('unknown instruction policies fail before backend access', async () => {
  await assert.rejects(bindOralPromptExpansion({sources:{oralPromptBackend:'/missing'},
    executables:{pythonPrompt:'/missing'}, recipe:{flux:{model:'black-forest-labs/flux-3-image-klein'},
    oralPromptInstructionPolicy:'unknown'}}), /Unknown oral prompt instruction policy/);
});

 test('separate material acquisition cannot inherit a tooth-exposure caption policy',async()=>{
 await assert.rejects(bindOralPromptExpansion({sources:{oralPromptBackend:'/missing'},executables:{pythonPrompt:'/missing'},recipe:{flux:{model:'black-forest-labs/flux-3-image-klein'},oralStrategy:'separate-oral-materials-v1',oralPromptInstructionPolicy:'parted-lips-short-speech-v4'}}),/requires natural lip pose captions/);
});

test('explicit zero aggregate deadline propagates to children while historical receipts remain valid',()=>{
 assert.deepEqual(oralPromptTimeouts({}),{captionTimeoutSeconds:900,photographTimeoutSeconds:1800});
 const unrestricted=oralPromptTimeouts({oralObservationTimeoutMs:0});
 assert.deepEqual(unrestricted,{deadlinePolicy:'attempt-bounded-v1',captionTimeoutSeconds:null,photographTimeoutSeconds:null});
 assert.equal(validOralPromptTimeouts(unrestricted),true);
 for(const value of [{captionTimeoutSeconds:null,photographTimeoutSeconds:null},{deadlinePolicy:'unknown',captionTimeoutSeconds:900,photographTimeoutSeconds:1800},{...unrestricted,captionTimeoutSeconds:0},{...unrestricted,photographTimeoutSeconds:1800}])assert.equal(validOralPromptTimeouts(value),false);
});


test('fixed oral prompts are explicit, separate-pose-only and preserve photo child deadlines',async()=>{
 const recipe={oralPromptInstructionPolicy:'fixed-natural-lip-pose-v1',oralStrategy:'separate-oral-materials-v1',flux:{model:'black-forest-labs/flux-3-image-klein'}};
 const fixed=await bindOralPromptExpansion({recipe});
 assert.deepEqual(fixed,{schema:'queen.oral-fixed-prompts.v1',instructionPolicy:recipe.oralPromptInstructionPolicy,...oralPromptTimeouts(recipe)});
 assert.deepEqual(await bindOralPromptExpansion({recipe:{...recipe,oralObservationTimeoutMs:0}}),{...fixed,...oralPromptTimeouts({oralObservationTimeoutMs:0})});
 for(const runtime of [{recipe,sources:{oralPromptBackend:'/missing'}},{recipe,executables:{pythonPrompt:'/missing'}},{recipe:{...recipe,oralStrategy:undefined}},{recipe:{...recipe,flux:{model:'flux2'}}}])
  await assert.rejects(bindOralPromptExpansion(runtime),/Fixed oral prompts require/);
});


test('authored oral templates cover forty poses without changing coordinates or legacy templates',async()=>{
 const {fixedOralPrompt}=await import('../lib/portrait-authoring/fixed-prompts.mjs');
 const {readFile}=await import('node:fs/promises');
 const legacy=JSON.parse(await readFile(new URL('../lib/portrait-authoring/natural-lip-requests.json',import.meta.url)));
 const before=structuredClone(legacy);let count=0;
 for(const [angle,rows]of Object.entries(legacy.grids))for(const row of rows){
  const next={...row,prompt:fixedOralPrompt(angle,row.expression)};
  assert.deepEqual({...next,prompt:''},{...row,prompt:''});
  assert.ok(next.prompt.length>0&&next.prompt.length<4096);
  assert.notEqual(next.prompt,row.prompt);count++;
 }
 assert.equal(count,40);assert.deepEqual(legacy,before);
 for(const [angle,expression]of [['front',{jawOpen:0,mouthWidth:0}],['other',{jawOpen:1,mouthWidth:0}],['left',{jawOpen:.7,mouthWidth:0}]])
  assert.throws(()=>fixedOralPrompt(angle,expression),e=>e.code==='CONFIG');
});
