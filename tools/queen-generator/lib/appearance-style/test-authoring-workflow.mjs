import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {parseQueenContainerV2,decodeQueenContainerChunkV2} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {decodePortraitStyle} from '../../../../packages/queen-client/src/appearance/portrait-style.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {main as exportStyle} from './cli.mjs';
import {main as exportBundle} from './bundle.mjs';

const python=process.env.QUEEN_STYLE_TEST_PYTHON,run=promisify(execFile);
test('a portrait-only mouth style still checks every source atlas in legacy Solenne',
 {skip:!python&&'Set QUEEN_STYLE_TEST_PYTHON to a Python with numpy and Pillow'},async()=>{
 const root=path.resolve(import.meta.dirname,'../../../..'),work=await fs.mkdtemp(path.join(tmpdir(),'queen-style-labial-preflight-'));
 try{
  const base=path.join(root,'artifacts/solenne-makeup-20261105/fixtures/solenne-before-repair.queen');
  const bytes=await fs.readFile(path.join(root,'content/queen/styles/solenne/solenne-makeup-native-v3-q90.draft.makeup'));
  const pack=parseQueenContainerV2(bytes),style=await decodePortraitStyle(bytes),portrait=style.patches.find(p=>p.group==='portrait');
  assert.ok(portrait);const {image,...patch}=portrait;
  const manifest={...style.manifest,version:1,baseSha256:'a03aa7a4fc178a1b4c8730286f8444bdbcc95d735720e779a269785d8d98a962',patches:[{...patch,chunk:1}]};
  const partial=encodeContainer([{kind:pack.chunks[0].kind,codec:pack.chunks[0].codec,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(manifest))},
   {kind:pack.chunks[portrait.chunk].kind,codec:pack.chunks[portrait.chunk].codec,alignment:16,logicalBytes:image}]);
  const file=path.join(work,'portrait-only.draft.makeup');await fs.writeFile(file,partial);
  // All listed patch bindings are valid on the original portrait. The error
  // comes from an unedited lip atlas elsewhere in the base, not this patch.
  await exportStyle(['--base',base,'--check',file]);
  await assert.rejects(exportStyle(['--base',base,'--check',file,'--python',python]),/Labial source has internal alpha gaps: mouth-/);
 }finally{await fs.rm(work,{recursive:true,force:true});}
});
test('inventory → independent edits → review → Q90 export preserves shared material roles',
 {skip:!python&&'Set QUEEN_STYLE_TEST_PYTHON to a Python with numpy and Pillow'},async t=>{
 const root=path.resolve(import.meta.dirname,'../../../..'),work=await fs.mkdtemp(path.join(tmpdir(),'queen-style-workflow-'));
 const cli=(name,args)=>run(process.execPath,[path.join(import.meta.dirname,name+'.mjs'),...args],{cwd:root});
 try{
  // Two valid face roles with exactly the same photograph exercise the shared
  // PNG export path. The committed source archive remains byte-for-byte intact.
  const source=await fs.readFile(path.join(root,'artifacts/vesper-portrait-release-20261105/fixtures/vesper-79a8e026f3a164d5f420678c4497b296a2b11ad7bb82a272c107a1e12568f7f3.queen'));
  const c=parseQueenContainerV2(source),doc=JSON.parse(new TextDecoder().decode(await decodeQueenContainerChunkV2(c.chunks[0])));
  const image=await decodeQueenContainerChunkV2(c.chunks[doc.images.face[0]]);
  doc.portrait.faceAppearance.views[1].imageSha256=createHash('sha256').update(image).digest('hex');
  const chunks=[];
  for(const ch of c.chunks)chunks.push({kind:ch.kind,codec:ch.codec,alignment:ch.alignment,
   logicalBytes:ch.id===0?new TextEncoder().encode(JSON.stringify(doc)):ch.id===doc.images.face[1]?image:await decodeQueenContainerChunkV2(ch)});
  const fixture=encodeContainer(chunks),decoded=await decodeRuntimePortrait(fixture),base=path.join(work,'base.queen');await fs.writeFile(base,fixture);
  const inventory=path.join(work,'inventory'),edited=path.join(work,'edited'),review=path.join(work,'review'),out=path.join(work,'eyes.draft.makeup');
  await cli('author',['--base',base,'--out',inventory,'--python',python]);
  const data=JSON.parse(await fs.readFile(path.join(inventory,'inventory.json'))),faces=data.images.filter(i=>i.group==='face');
  assert.equal(faces[0].file,faces[1].file);assert.equal(faces[1].sharedExportFrom.group,'face');
  await fs.mkdir(edited);
  await run(python,['-c',`import sys,json,numpy as np
from pathlib import Path
from PIL import Image
root,out=map(Path,sys.argv[1:3]);frame=json.loads(sys.argv[3]);inv=json.loads((root/'inventory.json').read_text())
cx,cy,fx,fy=frame;r=(fx*fx+fy*fy)**.5
for item in inv['images']:
 if item['group']!='face':continue
 a=np.array(Image.open(root/item['file']).convert('RGBA'));y,x=np.mgrid[:a.shape[0],:a.shape[1]]
 ys,xs=np.nonzero((a[:,:,3]>0)&(abs(x-cx)<r*1.15)&(abs(y-cy)<r*.9));assert len(ys)>0
 y,x=int(ys[0]),int(xs[0]);a[y,x,item['index']]=(int(a[y,x,item['index']])+31)%256
 Image.fromarray(a).save(out/('face-'+str(item['index'])+'.png'))
`,inventory,edited,JSON.stringify(Array.from(decoded.rig.plan.routes.get('0:blink').features[0].frames[0]))]);
  await cli('author',['--inventory',path.join(inventory,'inventory.json'),'--edited',edited,'--reference',path.join(inventory,faces[0].file),
   '--category','eyes','--id','shared-eyes','--name','Shared roles','--out',review,'--python',python]);
  await cli('cli',['--base',base,'--edits',path.join(review,'edits.json'),'--review',path.join(review,'review.json'),
   '--draft','--out',out,'--python',python]);
  const style=await decodePortraitStyle(await fs.readFile(out)),report=JSON.parse(await fs.readFile(out+'.json'));
  assert.deepEqual(style.patches.map(p=>[p.group,p.index]),[['face',0],['face',1]]);assert.equal(report.encoding,'webp90');
  assert.notDeepEqual(style.patches[0].image,style.patches[1].image);
  const checked=JSON.parse((await cli('cli',['--base',base,'--check',out,'--python',python])).stdout);
  assert.equal(checked.pixelValidation,true);assert.deepEqual(Uint8Array.from(await fs.readFile(base)),fixture);
  // Revoking approval while the encoder is running must not publish an
  // approved style carrying the hash of the newly unapproved review.
  const reviewPath=path.join(review,'review.json'),approval=JSON.parse(await fs.readFile(reviewPath));
  approval.approved=true;for(const key of Object.keys(approval.qa))approval.qa[key]=true;
  approval.compression={encoding:'webp90',patchPayloadSha256:report.patchPayloadSha256};
  await fs.writeFile(reviewPath,JSON.stringify(approval));
  const wrapper=path.join(work,'review-changing-python'),approvedOut=path.join(work,'approved.makeup');
  await fs.writeFile(wrapper,`#!${python}\nimport json,subprocess,sys\nfrom pathlib import Path\nr=subprocess.run([${JSON.stringify(python)},*sys.argv[1:]])\nif r.returncode==0 and Path(sys.argv[1]).name=='extract_patches.py':\n p=Path(${JSON.stringify(reviewPath)});review=json.loads(p.read_text());review['approved']=False;p.write_text(json.dumps(review))\nsys.exit(r.returncode)\n`);
  await fs.chmod(wrapper,0o700);
  await assert.rejects(cli('cli',['--base',base,'--edits',path.join(review,'edits.json'),'--review',reviewPath,
   '--out',approvedOut,'--python',wrapper]),/Review changed during export/);
  await assert.rejects(fs.access(approvedOut),{code:'ENOENT'});
  const stableReviewBytes=Buffer.from(JSON.stringify(approval));await fs.writeFile(reviewPath,stableReviewBytes);
  const stableOut=path.join(work,'reviewed.makeup');
  await cli('cli',['--base',base,'--edits',path.join(review,'edits.json'),'--review',reviewPath,'--out',stableOut,'--python',python]);
  const approved=await decodePortraitStyle(await fs.readFile(stableOut));
  assert.equal(approved.manifest.reviewState,'approved');
  assert.equal(approved.manifest.provenance.reviewSha256,createHash('sha256').update(stableReviewBytes).digest('hex'));
  for(const [i,patch]of approved.patches.entries())assert.deepEqual(patch.image,style.patches[i].image);
  async function duringVerification(target,mutate,operation,reached=()=>existsSync(target+'.work/patches.json')){
   const digest=crypto.subtle.digest;let changed=false;
   crypto.subtle.digest=async function(...args){
    if(!changed&&reached()){changed=true;await mutate();}
    return digest.apply(this,args);
   };
   try{await operation();assert.equal(changed,true);}finally{crypto.subtle.digest=digest;}
  }
  await t.test('a pre-existing export report is preserved without creating a style',async()=>{
   const collision=path.join(work,'report-collision.draft.makeup'),marker='Existing report must survive\n';
   await fs.writeFile(collision+'.json',marker);
   await assert.rejects(cli('cli',['--base',base,'--edits',path.join(review,'edits.json'),'--review',reviewPath,
    '--out',collision,'--draft','--python',python]),/Output exists/);
   assert.equal(await fs.readFile(collision+'.json','utf8'),marker);
   await assert.rejects(fs.access(collision),{code:'ENOENT'});
  });
  await t.test('a bundle report collision leaves no partially published pack',async()=>{
   const collision=path.join(work,'bundle-collision.draft.makeup'),marker='Existing bundle report\n';
   await fs.writeFile(collision+'.json',marker);
   await assert.rejects(cli('bundle',['--input',out,'--out',collision]),/Output exists/);
   assert.equal(await fs.readFile(collision+'.json','utf8'),marker);
   await assert.rejects(fs.access(collision),{code:'ENOENT'});
  });
  await t.test('approval revoked during final container verification prevents publication',async()=>{
   await fs.writeFile(reviewPath,stableReviewBytes);
   const lateOut=path.join(work,'late-revocation.makeup');
   await duringVerification(lateOut,()=>fs.writeFile(reviewPath,JSON.stringify({...approval,approved:false})),()=>
    assert.rejects(exportStyle(['--base',base,'--edits',path.join(review,'edits.json'),'--review',reviewPath,
     '--out',lateOut,'--python',python]),/Review changed during export/));
   await assert.rejects(fs.access(lateOut),{code:'ENOENT'});
  });
  await t.test('a report created during encoding prevents publication without being overwritten',async()=>{
   await fs.writeFile(reviewPath,stableReviewBytes);
   const collision=path.join(work,'late-report.draft.makeup'),marker='Concurrent report\n';
   await duringVerification(collision,()=>fs.writeFile(collision+'.json',marker),()=>
    assert.rejects(exportStyle(['--base',base,'--edits',path.join(review,'edits.json'),'--review',reviewPath,
     '--out',collision,'--draft','--python',python]),/Output exists|EEXIST/));
   assert.equal(await fs.readFile(collision+'.json','utf8'),marker);
   await assert.rejects(fs.access(collision),{code:'ENOENT'});
  });
  await t.test('a report created while rebundling prevents publication of the pack',async()=>{
   const collision=path.join(work,'late-bundle.draft.makeup'),marker='Concurrent bundle report\n';
   await duringVerification(collision,()=>fs.writeFile(collision+'.json',marker),()=>
    assert.rejects(exportBundle(['--input',out,'--out',collision]),/Output exists|EEXIST/),()=>true);
   assert.equal(await fs.readFile(collision+'.json','utf8'),marker);
   await assert.rejects(fs.access(collision),{code:'ENOENT'});
  });
 }finally{await fs.rm(work,{recursive:true,force:true});}
});
