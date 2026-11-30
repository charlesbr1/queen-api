import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {validateAssistedPhoto,validateAssistedExpression,validateAssistedRoot} from '../lib/assisted-imagegen.mjs';

async function fixture(t){
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-assisted-')));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const write=async(name,value)=>{
  const p=path.join(dir,name),bytes=Buffer.from(typeof value==='string'?value:JSON.stringify(value));
  await fs.writeFile(p,bytes);return {path:p,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 };
 const source=await write('original','original'),root=await write('guide','guide'),image=await write('image','native'),rgb=await write('rgb','normalized'),prompt=await write('prompt','mouth open');
 const prep=await write('preparation',{schema:'queen.head.photo-preparation.v1',inputs:{input:source},outputs:{neutralGrayGuide:root}});
 const request={backend:'built-in image_gen',sourcePhotoSha256:source.sha256,source:root,promptSha256:prompt.sha256,expression:{jawOpen:1,mouthWidth:0}};
 const evidence={id:'mouth',request:await write('request',request),prompt,
  output:await write('output',{schema:'queen.assistant-imagegen-output.v1',backend:'built-in image_gen',image}),
  normalization:await write('normalization',{schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',creativeRetouch:false,source:image,output:rgb})};
 const frame={id:'jaw',anchor:0,channel:'jawOpen',amount:1,rgb,evidence};
 const receipt={schema:'queen.assisted-expression-generation.v1',status:'complete',autonomousGenerationClaim:false,sourcePhoto:source,rootPhoto:root,photoPreparation:prep,frame};
 return {write,source,root,request,evidence,receipt,node:{rgb,generationId:'mouth'},track:{id:'jaw',anchor:0,channel:'jawOpen',amount:1},head:[{source:root,rgb:root}]};
}

test('explicit assisted expression reaches the consumer, with no native claim',async t=>{
 const f=await fixture(t);
 assert.equal(await validateAssistedExpression(f.receipt,f.node,f.track,f.head),true);
 for(const changes of [{status:'running'},{autonomousGenerationClaim:true},{schema:'queen.face.expression-generation.v1'}])
  await assert.rejects(validateAssistedExpression({...f.receipt,...changes},f.node,f.track,f.head));
 for(const changes of [{anchor:1},{channel:'blink'},{amount:.5},{id:'another'}])
  await assert.rejects(validateAssistedExpression(f.receipt,f.node,{...f.track,...changes},f.head));
});

test('approved derived base requires complete consent and exact composition',async t=>{
 const f=await fixture(t),base=await f.write('approved-base','corrected pixels');
 const composition=await f.write('composition',{schema:'queen.assisted-local-base-composition.v1',source:f.source,output:base});
 const preparation=await f.write('base-preparation',{schema:'queen.head.photo-preparation.v1',inputs:{input:base},outputs:{neutralGrayGuide:f.root}});
 const approval={schema:'queen.assisted-base-approval.v1',original:f.source,approvedBase:base,composition,baseApproved:true,posesAuthorized:true,fullPortraitConfirmationPending:false,fullPortraitUserReply:'Portrait complet validé'};
 const wrapped=async changes=>f.write('approved-preparation',{schema:'queen.assisted-approved-base-preparation.v1',originalSource:f.source,baseApproval:await f.write('approval',{...approval,...changes}),preparation,neutralGrayGuide:f.root});
 await validateAssistedRoot(f.source,f.root,await wrapped({}));
 for(const change of [{posesAuthorized:false},{fullPortraitConfirmationPending:true},{fullPortraitUserReply:''},{approvedBase:f.source},{original:f.root}])
  await assert.rejects(validateAssistedRoot(f.source,f.root,await wrapped(change)));
 await assert.rejects(validateAssistedRoot(f.source,f.root,preparation),/preparation differs/);
});

test('changed prompt and rebinding to another original are refused',async t=>{
 const f=await fixture(t);
 await fs.writeFile(f.evidence.prompt.path,'different prompt');
 await assert.rejects(validateAssistedPhoto(f.evidence,f.source.sha256,f.root.sha256),/changed/);
 const g=await fixture(t);
 g.evidence.request=await g.write('request',{...g.request,sourcePhotoSha256:'0'.repeat(64)});
 await assert.rejects(validateAssistedPhoto(g.evidence,g.source.sha256,g.root.sha256),/request required/);
});

test('parent source and normalized image must remain bound',async t=>{
 const f=await fixture(t),parent=structuredClone(f.evidence);
 const parentOutput=JSON.parse(await fs.readFile(parent.output.path,'utf8'));
 const child={...f.evidence,id:'child',request:await f.write('child-request',{...f.request,source:parentOutput.image,parentImageId:'mouth',parentImageEvidence:parent})};
 await validateAssistedPhoto(child,f.source.sha256,f.root.sha256);
 child.request=await f.write('child-request',{...f.request,parentImageId:'mouth',parentImageEvidence:parent});
 await assert.rejects(validateAssistedPhoto(child,f.source.sha256,f.root.sha256),/parent differs/);
 await assert.rejects(validateAssistedExpression(f.receipt,{...f.node,rgb:f.root},f.track,f.head),/frame differs/);
});

test('supporting anatomy images bind the same approved lineage and exact tool order',async t=>{
 const f=await fixture(t),support=structuredClone(f.evidence);
 const output=JSON.parse(await fs.readFile(support.output.path,'utf8'));
 const request={...f.request,referenceImages:[{role:'oral-anatomy',evidence:support}],referencedImagePaths:[f.root.path,output.image.path]};
 const child={...f.evidence,id:'referenced',request:await f.write('referenced-request',request)};
 await validateAssistedPhoto(child,f.source.sha256,f.root.sha256);
 for(const patch of [{referencedImagePaths:[output.image.path,f.root.path]},{referenceImages:[{role:'unbound',evidence:support}]},{referenceImages:Array(4).fill({role:'oral-anatomy',evidence:support})}]){
  child.request=await f.write('referenced-request',{...request,...patch});
  await assert.rejects(validateAssistedPhoto(child,f.source.sha256,f.root.sha256));
 }
 const foreign=await fixture(t);
 foreign.evidence.request=await foreign.write('request',{...foreign.request,sourcePhotoSha256:'f'.repeat(64)});
 child.request=await f.write('referenced-request',{...request,referenceImages:[{role:'oral-anatomy',evidence:foreign.evidence}]});
 await assert.rejects(validateAssistedPhoto(child,f.source.sha256,f.root.sha256));
});
