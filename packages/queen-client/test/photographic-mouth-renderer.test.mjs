import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {MouthBankRenderer,mouthBankFragmentSource,photographicMouthFrame,ORIGINAL_MOUTH_BANK_FRAGMENT_SOURCE as legacy,SEO_MOUTH_BANK_FRAGMENT_SOURCE as seo,PHOTOGRAPHIC_MOUTH_BANK_FRAGMENT_SOURCE as photo} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {photographicOralSourcePoint} from '../src/head/stable-appearance/photographic-oral-material.mjs';
import {compactShader} from '../src/head/stable-appearance/compact-shader.mjs';

const hash='a'.repeat(64);
const close=(actual,expected)=>actual.forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-12,`${actual} != ${expected}`));
function fixture(){
 const observations=[],anchors=Array.from({length:5},(_,anchor)=>({index:anchor,nodes:Array.from({length:9},(_,node)=>{
  const tile=anchor*9+node,width=[-1,0,1][Math.floor(node/3)],opening=[0,.5,1][node%3];
  if(opening>0)observations.push({tile,sourceRgbSha256:hash,generationSha256:hash,evidenceSha256:hash,pose:[0,0,width,opening],supportBounds:[-.55,-.2,.55,.35],registration:{upper:[0,-.12,-.02],lower:[0,.1+.08*opening,.2+.08*opening]},visibility:{upperTeeth:true,lowerTeeth:true,tongue:true,palate:false}});
  return {width,opening};
 })}));
 return {version:2,anchors,preparedMaterials:{kind:'photographic-oral-material-v1',baseRgbSha256:hash,evidenceSha256:hash,observations}};
}

test('both historical shader strings remain byte-identical and dispatch stays explicit',()=>{
 const sha=source=>createHash('sha256').update(source).digest('hex');
 // Exact retained common run06 shader bodies from the 2026-10-28 handoff.
 // Their strings were independently replayed against that frozen reader.
 assert.equal(sha(legacy),'e5e13a791ab9b691f7d939ffe86c8eecc78b1c4aca2691d3345875d3ab897a4e');
 assert.equal(sha(seo),'424c3c09d1a826b0d43ed52b8e52a1984437ffd706925176b7f2b78f5d85e80b');
 assert.equal(mouthBankFragmentSource({}),legacy);
 assert.equal(mouthBankFragmentSource({preparedMaterials:{kind:'prepared-oral-material-v2'}}),legacy);
 assert.equal(mouthBankFragmentSource(fixture()),photo);
});

test('photographic shader preserves the measured lip material and bypasses oral reconstruction',()=>{
 const from=' float xInfluence=1.-smoothstep(.5,.72,abs(p.x));';
 const lip=legacy.slice(legacy.indexOf(from),legacy.indexOf(' float depth=p.y-live.x;'));
 assert.ok(photo.includes(lip));
 assert.ok(!photo.includes('tongueMaterial('));assert.ok(!photo.includes('palateMaterial('));
 const start=photo.indexOf(' vec4 oral=headOralMaterial',photo.indexOf('void main()'));
 const end=photo.indexOf('\n if(labialAttachmentEnabled){\n  // A photographed metal piece',start);
 const composition=photo.slice(start,end);
 assert.ok(composition.includes('combined=oral*oralCoverage+combined*(1.-interior)'));
 assert.ok(!composition.includes('combined*(1.-oral.a*oralCoverage)'));
 for(const forbidden of ['oralFallback','oralContactColor','illuminateOralVoid','oralRgb'])assert.ok(!composition.includes(forbidden),forbidden);
 assert.ok(photo.includes('if(!photographicOralObserved(samplePoint,photographicBounds))return vec4(0.)'));
});

test('every acquired open node maps to its own whole photographic interior',()=>{
 const bank=fixture();
 for(const observation of bank.preparedMaterials.observations){
  const frame=photographicMouthFrame(bank,[{layer:observation.tile,weight:1}]);
  assert.equal(frame.observation,observation);assert.equal(frame.candidateCount,1);
  for(const point of [[-.4,-.1],[0,0],[.4,.3]])close(photographicOralSourcePoint(point,frame.projection),point);
 }
 assert.equal(photographicMouthFrame(bank,[{layer:3,weight:1}]),null);
});

test('the full smoothed 27-node neighbourhood is reduced after open observations are found',()=>{
 const bank=fixture(),nodes=Array.from({length:27},(_,layer)=>({layer,weight:1/27}));
 const frame=photographicMouthFrame(bank,nodes);
 assert.equal(frame.candidateCount,18);assert.equal(frame.observation.tile,1);assert.equal(frame.selection,'dominant');
 close(frame.target.lower,[0,.16]);
});

test('common targets use only real measured rows and preserve the selected tooth geometry',()=>{
 const bank=fixture(),a=bank.preparedMaterials.observations.find(o=>o.tile===4),b=bank.preparedMaterials.observations.find(o=>o.tile===5);
 a.registration.upper=[.01,-.12,-.02];b.registration.upper=[.03,-.14,-.04];
 b.registration.lower=null; // Lower teeth are visible, but this gate did not yield a band.
 const frame=photographicMouthFrame(bank,[{layer:4,weight:.6},{layer:5,weight:.4}]);
 assert.equal(frame.observation,a);close(frame.target.upper,[.01,-.02]);close(frame.target.lower,[0,a.registration.lower[1]]);
 assert.deepEqual(frame.targetCohort,{registration:'paired',candidateCount:1});
 const point=[.3,-.08],shift=frame.projection.upperShift;
 close(photographicOralSourcePoint(point.map((v,i)=>v+shift[i]),frame.projection),point);
 const selectedThin=photographicMouthFrame(bank,[{layer:4,weight:.4},{layer:5,weight:.6}]);
 assert.equal(selectedThin.target.lower,null);assert.equal(selectedThin.observation.visibility.lowerTeeth,true);
});

test('missing open observations, nonfinite weights and invalid node counts fail',()=>{
 const bank=fixture();bank.preparedMaterials.observations=bank.preparedMaterials.observations.filter(o=>o.tile!==4);
 assert.throws(()=>photographicMouthFrame(bank,[{layer:4,weight:1}]),/Missing open/);
 assert.throws(()=>photographicMouthFrame(bank,[{layer:5,weight:NaN}]),/Invalid photographic/);
 assert.throws(()=>photographicMouthFrame(bank,[{layer:5,weight:.5},{layer:5,weight:.5}]),/Invalid photographic/);
 assert.throws(()=>photographicMouthFrame(bank,Array.from({length:28},(_,layer)=>({layer,weight:1/28}))),/node limit/);
});

test('renderer uploads the selected whole observation and clears it at rest',()=>{
 const bank=fixture(),inner=[[-.5,0],[-.35,-.05],[0,-.08],[.35,-.05],[.5,0],[.35,.08],[0,.1],[-.35,.08]],frame=[384,384,100,0];
 const outer=Array.from({length:20},(_,i)=>[-.55*Math.cos(i*Math.PI/10),-.17*Math.sin(i*Math.PI/10)]);
 for(const anchor of bank.anchors){anchor.reference={frame,inner8:inner,outer20:outer};anchor.oralFallbackRgb=[0,0,0];}
 bank.oralOrigin=-.25;bank.upperLipLift={kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:[-1,0,1],valuesIOD:[[0,0,0],[0,0,0],[0,0,0]]};
 const uniforms=new Map(),sources=[],gl={BLEND_COLOR:1,MAX_ARRAY_TEXTURE_LAYERS:2,NO_ERROR:0,
  getParameter:key=>key===1?[0,0,0,0]:256,getProgramParameter:()=>true,getUniformLocation:(_program,key)=>key,getError:()=>0,
  shaderSource:(_shader,source)=>sources.push(source),getProgramInfoLog:()=>'',getShaderInfoLog:()=>'',drawArrays:()=>{},
 };
 for(const name of ['createProgram','createShader','createVertexArray','createBuffer','createTexture'])gl[name]=()=>({});
 for(const name of ['useProgram','compileShader','attachShader','linkProgram','deleteShader','deleteProgram','deleteTexture','deleteVertexArray','deleteBuffer','bindVertexArray','bindBuffer','bufferData','enableVertexAttribArray','vertexAttribPointer','activeTexture','bindTexture','texParameteri','texStorage3D','texSubImage3D','blendColor','blendFunc'])gl[name]=()=>{};
 for(const name of ['uniform1i','uniform1f','uniform2f','uniform3f','uniform1iv','uniform1fv','uniform2fv','uniform3fv','uniform4fv'])gl[name]=(key,...args)=>uniforms.set(key,args.map(value=>ArrayBuffer.isView(value)||Array.isArray(value)?Array.from(value):value));
 const pixels=Array.from({length:45},()=>new Uint8Array(256*256*4)),head={projectReferencePoint:point=>point,projectHeadPoint:point=>point};
 const renderer=new MouthBankRenderer(gl,bank,pixels,head),controls={speechWidth:0,speechOpening:.5,speechJaw:.5,mouthWidth:0,mouthCorner:0,mouthStretch:0,mouthCornerLeft:0,mouthCornerRight:0};
 const args={target:frame,rest:Float32Array.from(inner.flat()),live:Float32Array.from(inner.flat()),controls,fields:[0],weights:[1],count:1,restTexture:{},noseFloor:-.42,iod:100};
 renderer.draw(args);
 assert.ok(sources.includes(compactShader(photo)));assert.deepEqual(uniforms.get('oralNodeCount'),[1]);assert.equal(uniforms.get('oralLayers[0]')[0][0],4);
 close(uniforms.get('photographicShifts')[0],[0,0,0,0]);assert.equal(renderer.diagnostics.sampling.photographic.tile,4);
 assert.equal(renderer.diagnostics.sampling.tongue,null);
 renderer.draw({...args,controls:{...controls,speechOpening:0,speechJaw:0}});
 assert.deepEqual(uniforms.get('oralNodeCount'),[0]);assert.equal(renderer.diagnostics.sampling.photographic,null);
 renderer.dispose();assert.equal(renderer.gpuTextureBytes,0);
});
