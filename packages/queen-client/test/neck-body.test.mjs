import test from 'node:test';import assert from 'node:assert/strict';
import {createNeckMesh,deformNeckMesh,createJunctionChart,projectJunctionChart,validateNeckRig}from'../src/body/neck-mesh.mjs';
import {decodeBodyJunction,validateBodyJunction}from'../src/body/body-junction.mjs';
import {encodeContainer}from'../../../tools/queen-generator/lib/nodal2d/container-writer.mjs';
const rig=()=>({kind:'anchored-neck-v1',columns:17,rows:13,profile:[[650,285,497],[720,274,522],[820,256,514]],relief:16});
test('neutral neck is unchanged; upper edge follows surface, lower edge follows body',()=>{
 const m=createNeckMesh(rig());assert.equal(m.reference.length/2,221);assert.equal(m.indices.length/3,384);
 deformNeckMesh(m,p=>p);assert.deepEqual(m.positions,m.reference);
 deformNeckMesh(m,p=>[p[0]+.04,p[1]-.02],{yaw:16,pitch:9,bodyLift:3});
 for(let i=0;i<17;i++){assert.ok(Math.abs(m.positions[2*i]-m.reference[2*i]-30.72)<.0001);assert.ok(Math.abs(m.positions[2*i+1]-m.reference[2*i+1]+15.36)<.0001);const k=12*17+i;assert.equal(m.positions[2*k],m.reference[2*k]);assert.equal(m.positions[2*k+1],m.reference[2*k+1]+3);}
 assert.ok(m.minimumArea>0);
});
test('combined head limits do not fold the junction and bad projections are rejected',()=>{
 for(const yaw of[-16,0,16])for(const pitch of[-9,0,9]){const m=createNeckMesh(rig());deformNeckMesh(m,p=>[p[0]+yaw*.0015,p[1]+pitch*.001],{yaw,pitch});assert.ok(m.minimumArea>.01);}
 assert.throws(()=>deformNeckMesh(createNeckMesh(rig()),()=>[NaN,0]),/anchor/);
 assert.throws(()=>deformNeckMesh(createNeckMesh(rig()),p=>[1-p[0],p[1]]),/folded/);
});
test('neck removal chart is projected on the articulated surface and bounded to native canvas',()=>{
 const c=createJunctionChart([230,650,340,118]);projectJunctionChart(c,p=>[p[0],p[1]+.01]);assert.ok(Math.abs(c.positions[1]-657.68)<.001);
 assert.throws(()=>createJunctionChart([0,700,768,100]),/bounds/);
});
const digest='a'.repeat(64),photo=Buffer.from('UklGRh4AAABXRUJQVlA4TBIAAAAvAQAAEA8wDKM1I/Mf8MiI/gc=','base64');
const manifest=()=>({schema:'queen.body.junction',version:1,id:'test-neck',reviewState:'draft',baseSha256:digest,size:[768,896],rig:rig(),images:Object.fromEntries(['base','neck','front','cut'].map((k,i)=>[k,{chunk:i+1,rect:[230,700,2,1]}])),provenance:{recipeSha256:digest,reviewNote:'Fixture'}});
function pack(d){return encodeContainer([{kind:0,codec:1,alignment:16,logicalBytes:new TextEncoder().encode(JSON.stringify(d))},...Array.from({length:4},()=>({kind:7,codec:0,alignment:16,logicalBytes:photo}))]);}
test('body resources are authenticated and tied to an exact queen before image decode',async()=>{
 const bytes=pack(manifest()),d=await decodeBodyJunction(bytes,{baseSha256:digest});assert.equal(d.manifest.id,'test-neck');assert.equal(Object.keys(d.images).length,4);
 await assert.rejects(decodeBodyJunction(bytes,{baseSha256:'b'.repeat(64)}),/another/);
 const corrupt=bytes.slice();corrupt[corrupt.length-1]^=1;await assert.rejects(decodeBodyJunction(corrupt,{baseSha256:digest}));
});
test('body cannot remove the face or admit a second photographic head',()=>{
 const d=manifest();d.images.cut.rect=[230,500,2,1];assert.throws(()=>validateBodyJunction(d),/preserve face/);
 const e=manifest();e.images.base.rect=[0,0,2,1];assert.throws(()=>validateBodyJunction(e),/photographic face/);
 const f=manifest();f.images.neck.rect=[230,500,2,1];assert.throws(()=>validateBodyJunction(f),/photographic face/);
 const g=manifest();g.rig.profile[0][0]=500;assert.throws(()=>validateBodyJunction(g),/preserve face/);
});
const shoulderRig=()=>({kind:'anchored-neck-shoulders-v2',columns:25,rows:25,profile:[[650,285,497,1],[700,270,522,.94],[760,240,550,.73],[820,170,620,.46],[900,50,720,.16],[970,0,768,0],[1024,0,768,0]],relief:16});
test('wide shoulder surface keeps motion below the collar and fixes the torso base',()=>{
 const m=createNeckMesh(shoulderRig());assert.equal(m.reference.length/2,625);assert.equal(m.indices.length/3,1152);
 deformNeckMesh(m,p=>p);assert.deepEqual(m.positions,m.reference);
 deformNeckMesh(m,p=>[p[0]+.04,p[1]-.02],{bodyLift:3});
 const middle=12,shoulder=16*25+middle,bottom=24*25+middle;
 assert.ok(m.reference[2*shoulder+1]>890&&m.headWeight[shoulder]>.1);
 assert.ok(m.positions[2*shoulder]-m.reference[2*shoulder]>3);
 assert.equal(m.positions[2*bottom],m.reference[2*bottom]);assert.equal(m.positions[2*bottom+1],m.reference[2*bottom+1]+3);
 assert.ok(Math.abs(m.positions[2*middle]-m.reference[2*middle]-30.72)<.001);
 for(const yaw of[-16,0,16])for(const pitch of[-9,0,9]){
  deformNeckMesh(m,p=>[p[0]+yaw*.0015,p[1]+pitch*.001],{yaw,pitch});assert.ok(m.minimumArea>.01);
 }
});
test('shoulder weights must remain bounded, decrease, and connect head to torso',()=>{
 const a=shoulderRig();a.profile[2][3]=.99;assert.throws(()=>validateNeckRig(a),/decrease/);
 const b=shoulderRig();b.profile[0][3]=.9;assert.throws(()=>validateNeckRig(b),/attachment/);
 const c=shoulderRig();c.profile.at(-1)[3]=.1;assert.throws(()=>validateNeckRig(c),/attachment/);
 const d=shoulderRig();d.profile[2][3]=-1;assert.throws(()=>validateNeckRig(d),/weight/);
});
test('v2 photograph covers the entire world-space neck and shoulder chart',()=>{
 const d=manifest();d.version=2;d.size=[768,1024];d.rig=shoulderRig();d.hair=[];
 d.images.neck.rect=[0,640,768,384];assert.equal(validateBodyJunction(d),d);
 d.images.neck.rect=[0,700,768,324];assert.throws(()=>validateBodyJunction(d),/cover shoulder chart/);
 d.images.neck.rect=[50,640,718,384];assert.throws(()=>validateBodyJunction(d),/cover shoulder chart/);
});
test('wide shoulder tips stay on the body while the central neck follows the head',()=>{
 const r=shoulderRig();r.profile=[[650,270,515,1],[700,250,535,.94],[760,145,650,.73],[790,0,768,.60],[850,0,768,.32],[900,0,768,.16],[970,0,768,0],[1024,0,768,0]];
 const m=createNeckMesh(r);deformNeckMesh(m,p=>[p[0]+.04,p[1]-.03],{yaw:16,pitch:-9,bodyLift:2});
 for(const row of[10,14,18,22])for(const col of[0,24]){
  const k=row*25+col;assert.equal(m.headWeight[k],0);assert.equal(m.positions[2*k],m.reference[2*k]);assert.equal(m.positions[2*k+1],m.reference[2*k+1]+2);
 }
 assert.equal(m.headWeight[12],1);assert.ok(m.headWeight[10*25+12]>.4);assert.ok(m.minimumArea>.01);
});
