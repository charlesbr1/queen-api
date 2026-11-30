import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareMouthMaterials} from '../lib/portrait-build/prepare-mouth-materials.mjs';
import {verifyLosslessOralImages,verifyMinimumPhotoWatermark,PHOTO_WATERMARK_PAYLOAD} from '../lib/portrait-build/runtime-images.mjs';
import {MOUTH_BANK_LAYOUT_V2,validateMouthBank} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-schema.mjs';
import {validatePreparedOralMaterial} from '../../../packages/queen-client/src/head/stable-appearance/prepared-oral-material.mjs';

const base='a'.repeat(64),source='b'.repeat(64),evidence='c'.repeat(64),image='d'.repeat(64);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function loop(count,width,height){const n=count/2,points=[];for(let i=0;i<=n;i++)points.push([-width/2+width*i/n,i===0||i===n?0:-height*Math.sin(Math.PI*i/n)]);for(let i=n-1;i>0;i--)points.push([-width/2+width*i/n,height*Math.sin(Math.PI*i/n)]);return points;}
function fixture(){
 const nodes=Array.from({length:9},(_,i)=>({id:'node-'+i,width:[-1,0,1][Math.floor(i/3)],opening:[0,.5,1][i%3],imageSha256:image,sourceRgbSha256:i===3?base:source}));
 const observations=nodes.flatMap((node,tile)=>node.opening?[{tile,sourceRgbSha256:source,generationSha256:evidence,evidenceSha256:evidence,pose:[0,0,node.width,node.opening],supportBounds:[-.55,-.2,.55,.3],registration:{upper:[0,-.12,-.02],lower:[0,.12,.18]},visibility:{upperTeeth:true,lowerTeeth:true,tongue:true,palate:false}}]:[]);
 const bank={...MOUTH_BANK_LAYOUT_V2,referenceRgbSha256:base,evidenceSha256:evidence,anchors:[{index:0,referenceRgbSha256:base,evidenceSha256:evidence,reference:{frame:[384,384,100,0],inner8:loop(8,1,.04),inner20:loop(20,1,.04),outer20:loop(20,1.2,.12)},oralFallbackRgb:[.1,.05,.03],oralPartition:{splitY:.02,lowerY:.2},nodes}],mandibularPlane:{kind:'shared-native-mandible-v1',splitY:.02,lowerY:.2},upperDentalRegistration:{kind:'shared-upper-incisal-v1',sourceY:[0],targetY:[0]},preparedMaterials:{kind:'photographic-oral-material-v1',baseRgbSha256:base,evidenceSha256:evidence,observations}};
 const pixels=nodes.map((_,layer)=>{
  const bytes=new Uint8Array(256*256*4);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
   const k=(y*256+x)*4,alpha=y<128?255:(x*13+y*7+layer)%256;
   bytes[k+3]=alpha;
   for(let c=0;c<3;c++)bytes[k+c]=y<128?[100,70,60][c]+layer:Math.min(alpha,(x*(c+1)+y*3+layer)%256);
  }
  return bytes;
 });
 return {bank,pixels,sources:[{rgbSha256:base}]};
}

test('preparation preserves every oral RGBA channel while retaining lip-only calibration',()=>{
 const {bank,pixels}=fixture(),before=pixels.map(row=>row.slice()),result=prepareMouthMaterials(bank,pixels,{});
 assert.equal(result.material,bank.preparedMaterials);assert.equal(result.diagnostics.oralChangedChannels,0);
 assert.equal(result.diagnostics.syntheticTissue,false);assert.equal(result.diagnostics.reconstructedEnamel,false);
 for(let i=0;i<pixels.length;i++){
  assert.deepEqual(result.banks[i].subarray(128*256*4),before[i].subarray(128*256*4));
  assert.deepEqual(pixels[i],before[i]);
 }
 assert.notDeepEqual(result.banks[0].subarray(0,128*256*4),before[0].subarray(0,128*256*4));
});

test('preparation refuses reconstructed/substituted options and mismatched base provenance',()=>{
 const {bank,pixels}=fixture();
 for(const key of ['oralDonor','posteriorDonor','upperDentalSymmetry','upperDentalTerminals','visibleDentalContact','dentalReconstruction'])assert.throws(()=>prepareMouthMaterials(bank,pixels,{[key]:{}}),/forbid reconstructed/);
 const invalid=structuredClone(bank);invalid.preparedMaterials.baseRgbSha256=image;
 assert.throws(()=>prepareMouthMaterials(invalid,pixels,{}),/base differs/);
});

test('v2 articulation keeps every acquired oral channel, including the closed-slot extra',()=>{
 const {bank,pixels,sources}=fixture(),before=pixels.map(row=>row.slice()),material=bank.preparedMaterials;
 material.kind='photographic-oral-material-v2';
 material.observations.push({...structuredClone(material.observations.find(o=>o.tile===5)),tile:3,sourceRgbSha256:image});
 material.articulators={kind:'photographic-oral-articulators-v1',observations:[{tile:3,parentTile:5,control:'tongueTip',target:.65,gesture:'apical-contact'}]};
 assert.equal(validateMouthBank(bank,sources).tiles,9);
 const prepared=prepareMouthMaterials(bank,pixels,{});
 assert.equal(prepared.material,material);assert.equal(prepared.diagnostics.observationCount,7);
 for(let i=0;i<pixels.length;i++)assert.deepEqual(prepared.banks[i].subarray(128*256*4),before[i].subarray(128*256*4));
 assert.throws(()=>prepareMouthMaterials(bank,pixels,{oralDonor:{}}),/forbid reconstructed/);
});

test('new descriptor binds each open tile to its exact source and width/opening',()=>{
 const {bank,sources}=fixture();
 assert.equal(validatePreparedOralMaterial(bank.preparedMaterials),bank.preparedMaterials);
 assert.equal(validateMouthBank(bank,sources).tiles,9);
 const mutations=[
  b=>{b.preparedMaterials.baseRgbSha256=image;},b=>{b.preparedMaterials.observations.pop();},
  b=>{b.preparedMaterials.observations[0].tile=0;},b=>{b.preparedMaterials.observations[0].sourceRgbSha256=image;},
  b=>{b.preparedMaterials.observations[0].pose[2]=0;},b=>{b.preparedMaterials.observations[0].pose[3]=1;},
  b=>{b.preparedMaterials.observations[0].pose[0]=1;},b=>{b.preparedMaterials.observations[0].pose[1]=-1;},
  b=>{b.anchors[0].nodes[8].mandibularSourceRgbSha256=image;},
 ];
 for(const mutate of mutations){const copy=structuredClone(bank);mutate(copy);assert.throws(()=>validateMouthBank(copy,sources));}
 // Visible thin crowns survive a failed measurement without a fabricated band.
 bank.preparedMaterials.observations[0].registration.lower=null;
 assert.equal(validateMouthBank(bank,sources).tiles,9);
 const legacy={kind:'prepared-oral-material-v1',tongueTone:[120,65,60]};assert.equal(validatePreparedOralMaterial(legacy),legacy);
});

test('lossless oral receipt is tied to exact payload, zero visible error and exact alpha',()=>{
 const bytes=new Uint8Array([1,2,3]),row={key:'mouth-4',role:'oral-photo',bytes};
 const receipt={key:row.key,role:row.role,encodedSha256:sha(bytes),visibleRgbRMSE:0,alphaExact:true,selected:'lossless'};
 assert.doesNotThrow(()=>verifyLosslessOralImages([row],[receipt]));
 for(const change of [{encodedSha256:image},{visibleRgbRMSE:.00001},{alphaExact:false},{selected:'webp90'},{watermark:{}},{role:'photo'}])assert.throws(()=>verifyLosslessOralImages([row],[{...receipt,...change}]),/delivery changed/);
 assert.throws(()=>verifyLosslessOralImages([row],[]),/delivery changed/);
 assert.throws(()=>verifyLosslessOralImages([{...row,key:'portrait'}],[{...receipt,key:'portrait'}]),/delivery changed/);
});

test('lossless oral exemption cannot satisfy or bypass the watermark minimum',()=>{
 const bytes=new Uint8Array([1,2,3]),digest=sha(bytes),oral={key:'mouth-4',role:'oral-photo',bytes},portrait={key:'portrait',role:'photo',bytes};
 const proof=key=>({key,watermark:{scheme:'trustmark-q-webp90-v1',owner:'cercledesreines.com',encoding:'BCH_5',decoderSchema:1,payload:PHOTO_WATERMARK_PAYLOAD,status:'applied',decoded:true,encodedSha256:digest,baselineSha256:digest}});
 assert.throws(()=>verifyMinimumPhotoWatermark([oral],[proof(oral.key)]),/No verified photographic/);
 assert.throws(()=>verifyMinimumPhotoWatermark([oral,portrait],[]),/Missing final watermark/);
 assert.equal(verifyMinimumPhotoWatermark([oral,portrait],[proof(portrait.key)]),1);
});
