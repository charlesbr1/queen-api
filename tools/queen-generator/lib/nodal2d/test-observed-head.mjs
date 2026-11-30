import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {compileObservedFan} from './observed-fan.mjs';
import {decodeQueenNodal2D} from './decoder.mjs';
import {compileObservedQueenHead} from './compile-observed-head.mjs';
import {createHash} from 'node:crypto';
import {proceduralQ14,validateManifest,compileHeadMotion,VERSION} from './schema.mjs';
import {validateManifest as validateClientHead} from '../../../../packages/queen-client/src/head/nodal2d/schema.mjs';
import {encodeQueenNodal2D} from './encoder.mjs';
import {encodeContainer} from './container-writer.mjs';
import {QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from './container-v2.mjs';
import {png} from '../photo-pipeline/test/fixture-stage.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t){
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-observed-compile-')));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const write=async(name,bytes)=>{const file=path.join(dir,name);await fs.writeFile(file,bytes);return{path:file,sha256:sha(bytes),bytes:bytes.length};};
 const json=(name,x)=>write(name,JSON.stringify(x));
 const alpha=await write('alpha.png',png(768,255,true));alpha.decodedAlphaSha256='a'.repeat(64);
 const landmarks=await json('landmarks.json',{imageSize:[768,768]});
 const rows=[];
 for(let i=0;i<m.nodes.length;i++)rows.push({pointId:i,textureId:i,label:'software fixture '+i,yaw:m.nodes[i][0],pitch:m.nodes[i][1],rgb:await write('rgb-'+i+'.png',png(768,80+i)),alpha,landmarks});
 const observations=await json('observations.json',{schema:'queen.head.observed-bank.v1',controlUnits:'observation-relative',targetPackUsed:false,grid:[80,80],size:[768,768],nodes:rows,controlTopology:m.fan.patches});
 const neutral=proceduralQ14([80,80]),nodeFields=Float32Array.from(Array.from({length:5},()=>Array.from(neutral,v=>v/16384)).flat());
 // Exact Q14 subpixel variations make a nontrivial observed field while
 // retaining a generous positive area margin and the neutral anchor.
 for(let n=1;n<5;n++)for(let y=1;y<79;y++)for(let x=1;x<79;x++){
  const i=(n*6400+y*80+x)*2;nodeFields[i]+=Math.round(Math.sin(x*7+y*11+n*17)*3)/16384;nodeFields[i+1]+=Math.round(Math.cos(x*13+y*19+n*23)*3)/16384;
 }
 const fields=await write('fields.bin',Buffer.from(nodeFields.buffer));
 const fit=await json('fit.json',{representation:'observed-simplex nodal2D head',postQuantizationGeometryValid:true,targetPackUsed:false,imagePixelsModified:false,sourceSha256:observations.sha256,nodeFieldsSha256:fields.sha256,sourceHashes:rows.map(r=>Object.fromEntries(['rgb','alpha','landmarks'].map(k=>[k,r[k]]))),sources:rows.map(r=>({pointId:r.pointId,pose:[r.yaw,r.pitch],faceLandmarkP95:0,minimumSourceArea:1})),continuousSimplexCertificate:m.fan.patches.map(controlTriangle=>({controlTriangle,triangleDomains:2*79*79,minimumArea:1,flips:0}))});
 const photo=await write('photo.webp',await fs.readFile(new URL('../photo-http/test/fixture-rgba768.webp',import.meta.url)));
 const media=await json('media.json',{status:'complete',observationsSha256:observations.sha256,targetPackUsed:false,anatomyEdited:false,alphaEdited:false,recipe:{quality:85,alphaQuality:100,alphaFilter:'best',size:[768,768]},rows:rows.map(r=>({textureId:r.pointId,file:photo.path,webpSha256:photo.sha256,imageBytes:photo.bytes,originalRgbSha256:r.rgb.sha256,sourceAlphaSha256:alpha.sha256,decodedAlphaSha256:alpha.decodedAlphaSha256,alphaMaxDelta:0,sourceOpaqueRgbMaxDelta:0}))});
 return {dir,nodeFields,photo:await fs.readFile(photo.path),args:{observations:observations.path,fields:fields.path,fitReceipt:fit.path,media:media.path,output:path.join(dir,'head.queen')}};
}
const m={nodes:[[0,0],[-1,0],[0,-1],[1,0],[0,1]],neutralNode:0,fan:{patches:[[0,1,2],[0,2,3],[0,3,4],[0,4,1]],textureIds:[0,1,2,3,4]}};
const storage=()=>({fields:new Int32Array(4),textures:new Int32Array(4),weights:new Float64Array(4)});
function dense(plan,x,y){const s=storage();plan.writeBasisInto(x,y,s);const out=Array(5).fill(0);for(let i=0;i<4;i++)if(s.fields[i]>=0)out[s.fields[i]]=s.weights[i];return out;}
test('observed sources are cardinal; interpolations positive and continuous at fan seams',()=>{
 const plan=compileObservedFan(m);
 for(let i=0;i<5;i++)assert.deepEqual(dense(plan,...m.nodes[i]),Array.from({length:5},(_,j)=>Number(j===i)));
 for(const x of [-.7,0,.7])for(const y of [-.3,0,.3]){const w=dense(plan,x,y);assert.ok(w.every(v=>v>=0));assert.ok(Math.abs(w.reduce((a,b)=>a+b,0)-1)<1e-14);assert.ok(Math.abs(w[3]-w[1]-x)<1e-14);assert.ok(Math.abs(w[4]-w[2]-y)<1e-14);}
 for(const [x,y]of [[0,.4],[.4,0],[0,-.4],[-.4,0]]){const a=dense(plan,x+1e-8,y+1e-8),b=dense(plan,x-1e-8,y-1e-8);assert.ok(a.every((v,i)=>Math.abs(v-b[i])<5e-8));}
});
test('outside coverage and bad topology reject before writing output',()=>{
 const p=compileObservedFan(m),s=storage();s.fields.fill(123);
 for(const xy of [[1,1],[NaN,0],[Infinity,0]])assert.throws(()=>p.writeBasisInto(...xy,s));assert.ok(s.fields.every(v=>v===123));
 const bad=structuredClone(m);bad.fan.patches[2]=[0,4,3];assert.throws(()=>compileObservedFan(bad));
 const snap=compileObservedFan(structuredClone(m));m.nodes[1][0]=-.99;assert.deepEqual(dense(snap,-1,0),[0,1,0,0,0]);m.nodes[1][0]=-1;
});
test('observed compiler preserves native source bytes, numerical fields and normalized controls',async t=>{
 const f=await fixture(t);await compileObservedQueenHead(f.args);
 const decoded=await decodeQueenNodal2D(await fs.readFile(f.args.output));
 assert.equal(decoded.manifest.version,2);assert.equal(decoded.manifest.controls.units,'observation-relative');assert.equal(decoded.media.length,5);assert.equal(VERSION,2);assert.equal(Object.hasOwn(decoded,'originalRoot'),false);
 assert.deepEqual(decoded.nodeFields,f.nodeFields);for(const media of decoded.media)assert.deepEqual(media.image,new Uint8Array(f.photo));
});
test('actual file compiler rejects altered fields and refuses overwrite',async t=>{
 const f=await fixture(t),fields=await fs.readFile(f.args.fields);fields[40]^=1;const altered=path.join(f.dir,'bad.bin');await fs.writeFile(altered,fields);
 await assert.rejects(()=>compileObservedQueenHead({...f.args,fields:altered}),/hash\/length/);
 await assert.rejects(()=>fs.stat(f.args.output),{code:'ENOENT'});
 const result=await compileObservedQueenHead(f.args);assert.equal(result.checks.nodes,5);assert.equal(result.visualAccepted,false);
 const before=await fs.readFile(f.args.output);await assert.rejects(()=>compileObservedQueenHead(f.args),/already exists/);assert.deepEqual(await fs.readFile(f.args.output),before);
});
test('nodal v1 and unsupported versions are rejected without a compatibility route',async t=>{
 const f=await fixture(t);await compileObservedQueenHead(f.args);
 const observed=await decodeQueenNodal2D(await fs.readFile(f.args.output));
 for(const version of [0,1,3,'2']){
  const manifest={...observed.manifest,version};
  for(const validate of [validateManifest,validateClientHead])assert.throws(()=>validate(manifest),/observed nodal2D v2/);
  assert.throws(()=>compileHeadMotion(manifest),/observed nodal2D v2/);
  assert.throws(()=>encodeQueenNodal2D({...observed,manifest}),/observed nodal2D v2/);
  const bytes=encodeContainer([{kind:K.manifest,codec:C.gzip,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(manifest))}]);
  for(const decode of [decodeQueenNodal2D])await assert.rejects(()=>decode(bytes),/observed nodal2D v2/);
 }
 for(const decode of [decodeQueenNodal2D]){
  const actual=await decode(await fs.readFile(f.args.output));assert.deepEqual(actual.nodeFields,observed.nodeFields);
  for(let i=0;i<actual.media.length;i++)assert.deepEqual(actual.media[i].image,observed.media[i].image);
 }
});
