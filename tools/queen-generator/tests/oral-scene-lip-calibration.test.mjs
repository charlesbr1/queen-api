import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareOralSceneLipPixels} from '../lib/portrait-build/runtime-images.mjs';
import {calibrateLipColors} from '../lib/portrait-build/lip-color.mjs';

const hash='a'.repeat(64);
function fixture(){
 const nodes=Array.from({length:9},(_,i)=>({width:[-1,0,1][Math.floor(i/3)],opening:[0,.5,1][i%3]}));
 const bank={version:2,referenceRgbSha256:hash,anchors:Array.from({length:5},()=>({nodes:structuredClone(nodes)}))};
 const scene={kind:'photographic-oral-scene-v1',baseRgbSha256:hash,
  coordinateFrame:{kind:'canthi-registered-mouth-chart-v1',evidenceSha256:hash},
  observations:[{id:'photograph',sourceRgbSha256:hash,generationSha256:hash,evidenceSha256:hash,
   texture:{imageRef:0,width:8,height:8,bounds:[-.5,-.5,.5,.5],coordinateConvention:'outer-texel-edges',premultiplied:true},
   upperEdgePoints:[[-.2,0],[-.1,0],[0,0],[.1,0],[.2,0]],registration:{upper:[0,0],lower:[0,.2]},
   partition:{upper:[[-.5,0],[.5,0]],lower:[[-.5,.2],[.5,.2]],evidenceSha256:hash}}],
  views:[{pose:[0,0],canonicalObservation:'photograph',upperAttachment:[0,0],upperAttachmentEvidenceSha256:hash,
   lowerAttachmentSamples:[{opening:.5,point:[0,.1],evidenceSha256:hash},{opening:1,point:[0,.2],evidenceSha256:hash}],
   tissueTrack:{control:'tongueTip',samples:[{command:0,observation:'photograph'},{command:1,observation:'apical'}]}}]};
 scene.observations.push({...structuredClone(scene.observations[0]),id:'apical',texture:{...scene.observations[0].texture,imageRef:1}});
 const pixels=Array.from({length:45},(_,layer)=>{
  const p=new Uint8Array(256*256*4);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
   const k=(y*256+x)*4,alpha=x<4||x>251?64:y<128?255:(x+y+layer)%256;
   p[k+3]=alpha;
   for(let c=0;c<3;c++)p[k+c]=Math.min(alpha,(y<128?[112,72,64][c]+layer+(x+y)%3:(x*(c+2)+y+layer)%256));
  }
  return p;
 });
 return {bank,scene,pixels};
}

test('independent scenes retain exactly the previous lip-only calibration on all 45 atlas tiles',()=>{
 const {bank,scene,pixels}=fixture(),before=pixels.map(p=>p.slice()),sceneBefore=structuredClone(scene);
 const expected=calibrateLipColors(bank,pixels),actual=prepareOralSceneLipPixels(bank,pixels,scene);
 assert.deepEqual(actual.banks,expected.banks);
 assert.deepEqual(actual.diagnostics.lipColor,expected.diagnostics);
 assert.equal(actual.material,scene);assert.deepEqual(scene,sceneBefore);
 assert.deepEqual(pixels,before,'inputs are immutable');
 assert.equal(actual.banks[3],pixels[3],'neutral frontal reference is byte-identical');
 assert.notDeepEqual(actual.banks[0].subarray(0,128*256*4),before[0].subarray(0,128*256*4));
 for(let layer=0;layer<45;layer++){
  assert.deepEqual(actual.banks[layer].subarray(128*256*4),before[layer].subarray(128*256*4),'unused oral half stays exact');
  for(let i=3;i<actual.banks[layer].length;i+=4)assert.equal(actual.banks[layer][i],before[layer][i]);
 }
 assert.equal(actual.diagnostics.independentOralPixels,true);
 assert.equal(actual.diagnostics.lipPixelsReconstructed,false);
 assert.equal(actual.diagnostics.lipAlphaChangedChannels,0);
 assert.equal(actual.diagnostics.neutralLipChangedChannels,0);
});

test('scene lip calibration does not require or create historical dental reconstruction fields',()=>{
 const {bank,scene,pixels}=fixture();
 assert.equal(bank.mandibularPlane,undefined);assert.equal(bank.upperDentalRegistration,undefined);
 const actual=prepareOralSceneLipPixels(bank,pixels,scene);
 assert.equal(actual.bank,undefined);assert.equal(actual.material,scene);
 assert.equal(bank.mandibularPlane,undefined);assert.equal(bank.upperDentalRegistration,undefined);
});

test('scene lip preparation rejects foreign provenance, truncated banks and unsupported colour measurements',()=>{
 const {bank,scene,pixels}=fixture();
 assert.throws(()=>prepareOralSceneLipPixels({...bank,referenceRgbSha256:'b'.repeat(64)},pixels,scene),/differs/);
 assert.throws(()=>prepareOralSceneLipPixels(bank,pixels.slice(1),scene),/Invalid oral scene lip pixels/);
 assert.throws(()=>prepareOralSceneLipPixels(bank,[new Uint8Array(10),...pixels.slice(1)],scene),/Invalid oral scene lip pixels/);
 assert.throws(()=>prepareOralSceneLipPixels(bank,pixels.map(p=>new Uint8Array(p.length)),scene),/missing upper photographed lip band/);
});

test('a legacy vertical alpha cut cannot be encoded despite sufficient colour samples',()=>{
 const {bank,scene,pixels}=fixture();
 for(let y=0;y<64;y++)pixels[11][(y*256+110)*4+3]=0;
 assert.throws(()=>prepareOralSceneLipPixels(bank,pixels,scene),/mouth-11: internal alpha gaps in upper lip columns 110/);
});
