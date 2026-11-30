import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePhotographicOralMaterial,photographicOralSourcePoint} from '../src/head/stable-appearance/photographic-oral-material.mjs';
import {validatePreparedOralMaterial} from '../src/head/stable-appearance/prepared-oral-material.mjs';
import {MOUTH_BANK_LAYOUT_V2,validateMouthBank} from '../src/head/stable-appearance/mouth-bank-schema.mjs';
import {MouthBankRenderer,photographicMouthFrame,mouthBankFragmentSource,PHOTOGRAPHIC_MOUTH_BANK_FRAGMENT_SOURCE} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {selectSupportedPhotographicFrame} from '../src/head/stable-appearance/photographic-oral-coverage.mjs';
const base='a'.repeat(64),source='b'.repeat(64),evidence='c'.repeat(64),extra='d'.repeat(64);
function loop(count,width,height){const n=count/2,points=[];for(let i=0;i<=n;i++)points.push([-width/2+width*i/n,i===0||i===n?0:-height*Math.sin(Math.PI*i/n)]);for(let i=n-1;i>0;i--)points.push([-width/2+width*i/n,height*Math.sin(Math.PI*i/n)]);return points;}
function fixture(){
 const nodes=Array.from({length:9},(_,i)=>({id:'node-'+i,width:[-1,0,1][Math.floor(i/3)],opening:[0,.5,1][i%3],imageSha256:evidence,sourceRgbSha256:i===3?base:source}));
 const observations=nodes.flatMap((node,tile)=>node.opening?[{tile,sourceRgbSha256:source,generationSha256:evidence,evidenceSha256:evidence,pose:[0,0,node.width,node.opening],supportBounds:[-.55,-.2,.55,.3],registration:{upper:[0,-.12,-.02],lower:[0,.12,.18]},visibility:{upperTeeth:true,lowerTeeth:true,tongue:true,palate:false}}]:[]);
 const bank={...MOUTH_BANK_LAYOUT_V2,referenceRgbSha256:base,evidenceSha256:evidence,anchors:[{index:0,referenceRgbSha256:base,evidenceSha256:evidence,reference:{frame:[384,384,100,0],inner8:loop(8,1,.04),inner20:loop(20,1,.04),outer20:loop(20,1.2,.12)},oralFallbackRgb:[.1,.05,.03],oralPartition:{splitY:.02,lowerY:.2},nodes}],preparedMaterials:{kind:'photographic-oral-material-v1',baseRgbSha256:base,evidenceSha256:evidence,observations}};
 const v1=structuredClone(bank);
 bank.preparedMaterials.kind='photographic-oral-material-v2';
 bank.preparedMaterials.observations.push({...structuredClone(observations.find(o=>o.tile===5)),tile:3,sourceRgbSha256:extra});
 bank.preparedMaterials.articulators={kind:'photographic-oral-articulators-v1',observations:[{tile:3,parentTile:5,control:'tongueTip',target:.65,gesture:'apical-contact'}]};
 const pixels=nodes.map(()=>{const p=new Uint8Array(256*256*4);p.fill(255);return p;});
 const selection=[{layer:3,weight:.2},{layer:4,weight:.5},{layer:5,weight:.3}];
 return {bank,v1,pixels,selection,sources:[{rgbSha256:base}]};
}

test('v2 binds a complete extra photo to a closed storage half while preserving the closed lip source',()=>{
 const {bank,sources}=fixture();
 assert.equal(validatePhotographicOralMaterial(bank.preparedMaterials),bank.preparedMaterials);
 assert.equal(validatePreparedOralMaterial(bank.preparedMaterials),bank.preparedMaterials);
 assert.equal(validateMouthBank(bank,sources).tiles,9);
 assert.equal(bank.anchors[0].nodes[3].sourceRgbSha256,base);
 assert.equal(bank.preparedMaterials.observations.at(-1).sourceRgbSha256,extra);
 assert.equal(mouthBankFragmentSource(bank),PHOTOGRAPHIC_MOUTH_BANK_FRAGMENT_SOURCE);
});

test('v1 cannot silently accept the v2 articulator sidecar',()=>{
 const {bank,v1}=fixture();
 assert.equal(validatePhotographicOralMaterial(v1.preparedMaterials),v1.preparedMaterials);
 bank.preparedMaterials.kind='photographic-oral-material-v1';
 assert.throws(()=>validatePhotographicOralMaterial(bank.preparedMaterials),/Unknown or missing/);
});

test('extra observations reject missing lineage, wrong slots, hidden tongues and nonfinite commands',()=>{
 const mutations=[
  m=>{delete m.articulators;},m=>{m.articulators.kind='loose';},m=>{m.articulators.observations=[];},
  m=>{m.articulators.observations[0].target=NaN;},m=>{m.articulators.observations[0].target=0;},m=>{m.articulators.observations[0].target=1.1;},
  m=>{m.articulators.observations[0].control='proceduralTongue';},m=>{m.articulators.observations[0].gesture='palate-fill';},
  m=>{m.articulators.observations[0].parentTile=3;},m=>{m.articulators.observations[0].parentTile=14;},
  m=>{m.articulators.observations[0].tile=4;},m=>{m.articulators.observations.push({...m.articulators.observations[0]});},
  m=>{m.observations.at(-1).pose[3]=.5;},m=>{m.observations.at(-1).sourceRgbSha256=source;},m=>{m.observations.at(-1).visibility.tongue=false;},
  m=>{m.observations.pop();},m=>{m.observations=m.observations.filter(o=>o.tile!==5);},
  m=>{m.observations.push({...structuredClone(m.observations.at(-1)),tile:6});},
 ];
 for(const mutate of mutations){const {bank}=fixture();mutate(bank.preparedMaterials);assert.throws(()=>validatePhotographicOralMaterial(bank.preparedMaterials));}
});

test('tongueTip zero preserves every selected normal observation and diagnostic exactly',()=>{
 const {bank,v1,pixels,selection}=fixture(),points=[[0,0],[0,.2]];
 const legacy=selectSupportedPhotographicFrame(v1,photographicMouthFrame(v1,selection),selection,pixels,points);
 for(const command of [0,undefined])assert.deepEqual(selectSupportedPhotographicFrame(bank,photographicMouthFrame(bank,selection),selection,pixels,points,command),legacy);
 // The active closed lip node is storage only, never a baseline oral source.
 assert.ok(legacy.supportSelection.candidates.every(c=>c.tile!==3));
 assert.equal(photographicMouthFrame(bank,[{layer:3,weight:1}]),null);
});

test('pilot control selects one whole rigid photograph without interpolating dental colors',()=>{
 const {bank,pixels,selection}=fixture(),frame=photographicMouthFrame(bank,selection),points=[[0,0],[0,.2]];
 for(const [command,expected]of [[.3,4],[.4,3],[.65,3],[1,3]]){
  const result=selectSupportedPhotographicFrame(bank,frame,selection,pixels,points,command);
  assert.equal(result.observation.tile,expected);
  assert.equal(result.supportSelection.articulation.selection,'nearest-acquired-command');
  assert.equal(result.supportSelection.articulation.temporalContinuityProven,false);
  assert.equal(result.supportSelection.qualityPassed,false);
  for(const point of [[0,-.08],[0,.05],[0,.15]])assert.deepEqual(photographicOralSourcePoint(point,result.projection),point);
 }
 for(const command of [NaN,Infinity,-.1,1.1])assert.throws(()=>selectSupportedPhotographicFrame(bank,frame,selection,pixels,points,command),/Finite photographic tongue/);
});

test('an acquired wider opening may be occluded at a smaller pose without inventing a tongue',()=>{
 const {bank,pixels}=fixture(),nodes=[{layer:3,weight:.2},{layer:4,weight:.8}];
 const result=selectSupportedPhotographicFrame(bank,photographicMouthFrame(bank,nodes),nodes,pixels,[[0,0]],.65);
 assert.equal(result.observation.tile,3);assert.equal(result.supportSelection.candidates.find(c=>c.tile===3).weight,0);
 pixels[3].fill(0);
 const unsupported=selectSupportedPhotographicFrame(bank,photographicMouthFrame(bank,nodes),nodes,pixels,[[0,0]],.65);
 assert.equal(unsupported.observation.tile,4);assert.equal(unsupported.supportSelection.articulation.selectedTarget,0);
});

test('two acquired openings of one tongue command retain their explicit parents and deterministic ties',()=>{
 const {bank,pixels}=fixture(),material=bank.preparedMaterials,parent=material.observations.find(o=>o.tile===4);
 material.observations.push({...structuredClone(parent),tile:0,sourceRgbSha256:'e'.repeat(64)});
 material.articulators.observations.push({tile:0,parentTile:4,control:'tongueTip',target:.65,gesture:'apical-contact'});
 assert.equal(validatePhotographicOralMaterial(material),material);
 for(const [nodes,expected]of [[[{layer:4,weight:.8},{layer:5,weight:.2}],0],[[{layer:5,weight:1}],3]]){
  const result=selectSupportedPhotographicFrame(bank,photographicMouthFrame(bank,nodes),nodes,pixels,[[0,0]],.65);
  assert.equal(result.observation.tile,expected);
 }
});

test('an acquired same-angle tongue can be occluded by other lip widths, never transferred to another angle',()=>{
 const {bank,pixels}=fixture();
 for(const tile of [1,7]){
  const nodes=[{layer:tile,weight:1}],result=selectSupportedPhotographicFrame(bank,photographicMouthFrame(bank,nodes),nodes,pixels,[[0,0]],.65);
  assert.equal(result.observation.tile,3);assert.equal(result.supportSelection.articulation.selectedTarget,.65);
 }
 const nodes=[{layer:4,weight:1}],frame=photographicMouthFrame(bank,nodes);frame.observation={...frame.observation,pose:[1,0,0,.5]};
 assert.throws(()=>selectSupportedPhotographicFrame(bank,frame,nodes,pixels,[[0,0]],.65),/no acquired opening/);
});

test('renderer connects speechTongueTip to the explicit v2 photo while preserving legacy shader bodies',()=>{
 const {bank,pixels}=fixture(),ref=bank.anchors[0].reference;
 bank.upperLipLift={kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:[-1,0,1],valuesIOD:[[0,0,0],[0,0,0],[0,0,0]]};
 const uniforms=new Map(),gl={BLEND_COLOR:1,MAX_ARRAY_TEXTURE_LAYERS:2,NO_ERROR:0,getParameter:key=>key===1?[0,0,0,0]:256,getProgramParameter:()=>true,getUniformLocation:(_p,key)=>key,getError:()=>0,getProgramInfoLog:()=>'',getShaderInfoLog:()=>'',drawArrays:()=>{}};
 for(const name of ['createProgram','createShader','createVertexArray','createBuffer','createTexture'])gl[name]=()=>({});
 for(const name of ['shaderSource','useProgram','compileShader','attachShader','linkProgram','deleteShader','deleteProgram','deleteTexture','deleteVertexArray','deleteBuffer','bindVertexArray','bindBuffer','bufferData','enableVertexAttribArray','vertexAttribPointer','activeTexture','bindTexture','texParameteri','texStorage3D','texSubImage3D','blendColor','blendFunc'])gl[name]=()=>{};
 for(const name of ['uniform1i','uniform1f','uniform2f','uniform3f','uniform1iv','uniform1fv','uniform2fv','uniform3fv','uniform4fv'])gl[name]=(key,...args)=>uniforms.set(key,args.map(v=>ArrayBuffer.isView(v)||Array.isArray(v)?Array.from(v):v));
 const renderer=new MouthBankRenderer(gl,bank,pixels,{projectReferencePoint:p=>p,projectHeadPoint:p=>p});
 const controls={speechWidth:0,speechOpening:1,speechJaw:1,speechTongueTip:.65,mouthWidth:0,mouthCorner:0,mouthStretch:0,mouthCornerLeft:0,mouthCornerRight:0};
 const args={target:ref.frame,rest:Float32Array.from(ref.inner8.flat()),live:Float32Array.from(ref.inner8.flat()),controls,fields:[0],weights:[1],count:1,restTexture:{},noseFloor:-.42,iod:100};
 renderer.draw(args);assert.equal(uniforms.get('oralLayers[0]')[0][0],3);assert.equal(renderer.diagnostics.sampling.tongue,null);
 renderer.draw({...args,controls:{...controls,speechTongueTip:0}});assert.equal(uniforms.get('oralLayers[0]')[0][0],5);
 renderer.dispose();
});
