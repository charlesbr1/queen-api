import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';
import {validateNativeExpression,validateNativeAcquiredPhoto} from '../lib/native-expression-generation.mjs';

async function fixture(t){
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-native-expression-')));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const write=async(name,v)=>{const b=Buffer.from(typeof v==='string'?v:JSON.stringify(v)),p=path.join(dir,name);await fs.writeFile(p,b);return{path:p,sha256:createHash('sha256').update(b).digest('hex'),bytes:b.length};};
 const original=await write('original.jpg','native'),guide=await write('guide.png','guide'),reference=await write('reference.png','reference');
 const approval=await write('approval.json',{status:'user_approved',original:original.path,sha256:original.sha256,nativeBytesUnmodified:true,approvedAt:'2026-10-01T00:00:00Z',width:1024,height:1024});
 const preparation=await write('preparation.json',{schema:'queen.head.photo-preparation.v1',inputs:{input:original},outputs:{neutralGrayGuide:guide},gatePass:true,sourceRgbUnchanged:true,targetPackUsed:false,generationRun:false});
 const wrapper=await write('wrapper.json',{schema:'queen.native-approved-base-preparation.v1',originalSource:original,baseApproval:approval,preparation,neutralGrayGuide:guide});
 const norm=(src,dst)=>({schema:'queen.assisted-photo-normalization.v1',operation:'square-lanczos-to-768-v1',originalPreserved:true,creativeRetouch:false,source:src,output:dst});
 const base={original,approved:original,approval,preparation:wrapper,reference,referenceNormalization:await write('reference-normal.json',norm(guide,reference))};
 const photo=async(id,refs,expression,parents)=>{
  const native=await write(id+'.png','native-'+id),normalized=await write(id+'768.png','normalized-'+id),prompt=await write(id+'.txt','expression '+id);
  const request=await write(id+'-request.json',{schema:'queen.imagegen-native-acquisition-request.v1',mode:'builtin-imagegen-only',backend:'built-in image_gen',source:original,sourcePhotoSha256:original.sha256,approvedBaseSha256:original.sha256,baseApproval:approval,photoPreparation:wrapper,promptSha256:prompt.sha256,prompt,references:refs,...(expression?{expression}:{}),...(parents?{parentAcquisitions:parents}:{})});
  const generation=await write(id+'-output.json',{schema:'queen.imagegen-native-acquisition-output.v1',backend:'built-in image_gen',nativeBytesUnmodified:true,nativeSquareOutput:true,preservedNativeCopy:native,originalBuiltInOutput:{...native,path:'/absent/ephemeral-tool-cache.png'},request,prompt,referencedInputs:refs});
  return{native,normalized,normalization:await write(id+'-normal.json',norm(native,normalized)),generation,request,prompt};
 };
 const source=await photo('jaw',[original,guide],{jawOpen:1,mouthWidth:0}),frame={id:'front-neutral-open',anchor:0,channel:'jawOpen',amount:1,rgb:source.normalized},anchor={source:guide,rgb:reference};
 const review=async(f,s,a)=>write('review.json',{kind:'native-expression-role-review-v1',decision:'accepted-as-native-expression-source',anatomyReviewed:true,productionAccepted:false,requestOutputAssociation:'agent-recorded',id:f.id,anchor:f.anchor,channel:f.channel,amount:f.amount,sourcePhotoSha256:original.sha256,referenceSha256:reference.sha256,anchorRgbSha256:a.rgb.sha256,nativeSha256:s.native.sha256,normalizedSha256:s.normalized.sha256,requestSha256:s.request.sha256,promptSha256:s.prompt.sha256,generationSha256:s.generation.sha256});
 const receipt={schema:'queen.native-expression-generation.v1',status:'complete',autonomousGenerationClaim:false,base,frame,source,review:await review(frame,source,anchor)};
 return{write,photo,review,base,guide,source,frame,anchor,receipt,consumer:{...frame,generationId:frame.id}};
}
test('native approved source and real acquisition receipt reach the expression consumer without legacy relabelling',async t=>{
 const f=await fixture(t);assert.equal(await validateNativeExpression(f.receipt,f.consumer,f.anchor,f.guide.sha256),true);
 for(const patch of [{channel:'blink'},{anchor:1},{amount:.5},{generationId:'wrong'}])await assert.rejects(validateNativeExpression(f.receipt,{...f.consumer,...patch},f.anchor,f.guide.sha256));
 await assert.rejects(validateNativeExpression({...f.receipt,schema:'queen.face.expression-generation.v1'},f.consumer,f.anchor,f.guide.sha256));
});
test('angular jaw requires the exact acquired head anchor in the actual tool references',async t=>{
 const f=await fixture(t),head=await f.photo('head',[f.base.original,f.guide]),anchor={source:f.guide,rgb:head.normalized,nativeImageGenEvidence:head};
 const source=await f.photo('angular',[f.base.original,head.native],{jawOpen:1,mouthWidth:0}),frame={...f.frame,id:'left-neutral-open',anchor:1,rgb:source.normalized};
 const receipt={...f.receipt,source,frame,review:await f.review(frame,source,anchor)};
 assert.equal(await validateNativeExpression(receipt,{...frame,generationId:frame.id},anchor,f.guide.sha256),true);
 const unbound=await f.photo('unbound',[f.base.original,f.guide],{jawOpen:1,mouthWidth:0});
 await assert.rejects(validateNativeExpression({...receipt,source:unbound,frame:{...frame,rgb:unbound.normalized}},{...frame,rgb:unbound.normalized,generationId:frame.id},anchor,f.guide.sha256),/not referenced/);
});
test('foreign references, changed bytes and unsigned-role claims cannot be substituted',async t=>{
 const f=await fixture(t),foreign=await f.write('foreign.png','another subject'),source=await f.photo('foreign-source',[f.base.original,foreign],{jawOpen:1,mouthWidth:0});
 await assert.rejects(validateNativeAcquiredPhoto(source,{base:f.base,guide:f.guide,allowedReferences:[]}),/foreign native reference/);
 const r=JSON.parse(await fs.readFile(f.receipt.review.path));f.receipt.review=await f.write('review.json',{...r,requestOutputAssociation:'tool-signed'});
 await assert.rejects(validateNativeExpression(f.receipt,f.consumer,f.anchor,f.guide.sha256),/source-role review/);
 await fs.writeFile(f.source.native.path,'different pixels');await assert.rejects(validateNativeExpression(f.receipt,f.consumer,f.anchor,f.guide.sha256));
});
test('frontal blink has an explicit blink request and stays independent of a jaw photograph',async t=>{
 const f=await fixture(t),source=await f.photo('blink',[f.base.original,f.guide],{blink:1}),frame={...f.frame,id:'front-blink',channel:'blink',rgb:source.normalized};
 const receipt={...f.receipt,source,frame,review:await f.review(frame,source,f.anchor)};
 assert.equal(await validateNativeExpression(receipt,{...frame,generationId:frame.id},f.anchor,f.guide.sha256),true);
 await assert.rejects(validateNativeExpression({...receipt,source:f.source,frame:{...frame,rgb:f.source.normalized}},{...frame,rgb:f.source.normalized,generationId:frame.id},f.anchor,f.guide.sha256),/expression differs/);
});
test('retaken anchors distinguish actual image inputs from prior-attempt evidence and bound ancestry',async t=>{
 const f=await fixture(t);let parent=await f.photo('head-original',[f.base.original,f.guide]);
 const retake=await f.photo('retake',[f.base.original,parent.native],undefined,[parent.generation]);
 await validateNativeAcquiredPhoto(retake,{base:f.base,guide:f.guide});
 const unused=await f.photo('unused',[f.base.original,f.guide],undefined,[parent.generation]);
 const contextual=await validateNativeAcquiredPhoto(unused,{base:f.base,guide:f.guide});assert.equal(contextual.parentRelations[0].usedAsToolReference,false);
 for(let i=0;i<8;i++)parent=await f.photo('retake-'+i,[f.base.original,parent.native],undefined,[parent.generation]);
 await assert.rejects(validateNativeAcquiredPhoto(parent,{base:f.base,guide:f.guide}),/too deep/);
});
