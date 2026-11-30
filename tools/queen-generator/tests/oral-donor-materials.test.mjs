import test from 'node:test';
import assert from 'node:assert/strict';
import {translateOralBand,registerDonorLowerArch,applyOralDonor,continueDonorUpperContacts} from '../lib/portrait-build/oral-donor-materials.mjs';
import {validatePreparedOralMaterial} from '../../../packages/queen-client/src/head/stable-appearance/prepared-oral-material.mjs';
const provenance={kind:'generated-oral-donor-v1',sourcePhotoSha256:'a'.repeat(64),sourceRgbSha256:'b'.repeat(64),generatedRgbSha256:'c'.repeat(64),generationSha256:'d'.repeat(64),evidenceSha256:'e'.repeat(64)};
test('material-only translation preserves identity and transparent boundaries',()=>{
 const pixels=new Uint8Array(128*256*4);for(let y=0;y<128;y++)for(let x=0;x<256;x++)pixels.set([y,y/2|0,0,128],(y*256+x)*4);
 assert.deepEqual(translateOralBand(pixels,0),pixels);
 const shifted=translateOralBand(pixels,.65/127),last=shifted.subarray(127*256*4);
 assert.deepEqual(shifted.subarray(0,127*256*4),pixels.subarray(256*4));assert.ok(last.every(x=>x===0));
 const fractional=translateOralBand(pixels,.65/127*.5);for(let i=0;i<fractional.length;i+=4)assert.ok(fractional[i]<=fractional[i+3]);
 const bad=pixels.slice();bad[0]=255;assert.throws(()=>translateOralBand(bad,0),/Premultiplied/);
});
test('lower material retains both source and rendered 2.5px support gates',()=>{
 const arch={incisalY:.14,cutY:.128,visibleHeight:.036,sourceMouthWidth:125};
 const result=registerDonorLowerArch(arch,[380,500,110,0]);
 assert.ok(result.support.fullySupportedCrownPixels>2.5);assert.equal(result.plane.lowerY,.14+.036+.025-.0125);
 assert.throws(()=>registerDonorLowerArch({...arch,visibleHeight:.019},[380,500,150,0]),/source-pixel/);
 assert.throws(()=>registerDonorLowerArch(arch,[380,500,90,0]),/bilinear/);
});
test('derived provenance is explicit and cannot be attached to the legacy descriptor',()=>{
 const material={kind:'prepared-oral-material-v2',tongueTone:[120,65,60],donor:provenance};
 assert.doesNotThrow(()=>validatePreparedOralMaterial(material));
 assert.doesNotThrow(()=>validatePreparedOralMaterial({kind:'prepared-oral-material-v1',tongueTone:[120,65,60]}));
 for(const donor of [{...provenance,generatedRgbSha256:provenance.sourceRgbSha256},{...provenance,evidenceSha256:'0'},{...provenance,manualOffset:.01}])assert.throws(()=>validatePreparedOralMaterial({...material,donor}));
 assert.throws(()=>validatePreparedOralMaterial({...material,kind:'prepared-oral-material-v1'}));
});
test('insufficient donor support refuses before mutating pose geometry or lip bytes',()=>{
 const bank={version:2,anchors:Array.from({length:5},()=>({reference:{frame:[380,500,90,0]}})),upperDentalRegistration:{sourceY:[.04,0,0,0,0]},mandibularPlane:{}},before=structuredClone(bank);
 const input=Array.from({length:45},()=>new Uint8Array(256*256*4));input[0][0]=17;
 const donor={evidence:{sourcePixelGatesUnchanged:true,geometryDonor:false,highResolutionTextureSampling:true,upperIncisalY:.04,splitY:.05,lowerY:.2,cavityBand:[.055,.18],lowerArch:{incisalY:.14,cutY:.128,visibleHeight:.036,sourceMouthWidth:125}},provenance};
 assert.throws(()=>applyOralDonor(bank,input,donor),/bilinear/);assert.deepEqual(bank,before);assert.equal(input[0][0],17);
});

test('photographic tissue is an explicit donor-only contract',()=>{
 const v={kind:'prepared-oral-material-v2',tongueTone:[120,65,60],donor:provenance,photographicTissue:true};
 assert.doesNotThrow(()=>validatePreparedOralMaterial(v));
 assert.throws(()=>validatePreparedOralMaterial({...v,photographicTissue:'true'}));
 assert.throws(()=>validatePreparedOralMaterial({kind:'prepared-oral-material-v1',tongueTone:v.tongueTone,photographicTissue:true}));
});

test('donor roots retain short lateral contacts outside the central admission window',()=>{
 const bank={oralOrigin:-.25,oralDepth:.65,anchors:[{oralPartition:{splitY:.11}}]};
 const observed=new Uint8Array(256*256*4),k=(x,y)=>(y*256+x)*4;
 for(let x=70;x<=170;x++)for(let y=164;y<174;y++)observed.set([175,160,140,255],k(x,y));
 for(let x=175;x<=180;x++)for(let y=164;y<174;y++)observed.set([175,160,140,255],k(x,y));
 for(let x=171;x<=174;x++)for(let y=166;y<170;y++)observed.set([110,95,80,255],k(x,y));
 const prepared=observed.slice();
 for(let x=70;x<=180;x++)if(x<=170||x>=175)for(let y=148;y<164;y++)prepared.set([175,160,140,255],k(x,y));
 const original=observed.slice(),before=prepared.slice(),r=continueDonorUpperContacts(bank,observed,prepared);
 assert.deepEqual(r.observedSpan,[70,180]);assert.equal(r.contacts.length,1);
 assert.deepEqual([r.contacts[0].first,r.contacts[0].last],[171,174]);assert.ok(r.contacts[0].changedPixels>0);
 for(let x=171;x<=174;x++)assert.deepEqual([...r.pixels.subarray(k(x,158),k(x,158)+4)],[110,95,80,255]);
 assert.deepEqual(r.pixels.subarray(k(0,164)),prepared.subarray(k(0,164)),'Observed crown bodies and incisal edges stay exact');
 assert.deepEqual(observed,original);assert.deepEqual(prepared,before);
 // Real missing enamel must stay dark, even between well-supported crowns.
 for(let y=167;y<170;y++)observed.fill(0,k(172,y),k(172,y)+4);
 assert.deepEqual(continueDonorUpperContacts(bank,observed,prepared).pixels,prepared);
 // An unbracketed lateral contact cannot be extended from a single crown.
 observed.set(original);
 for(let x=175;x<=180;x++)for(let y=164;y<174;y++)observed.fill(0,k(x,y),k(x,y)+4);
 assert.deepEqual(continueDonorUpperContacts(bank,observed,prepared).pixels,prepared);
 observed.fill(0);assert.equal(continueDonorUpperContacts(bank,observed,prepared).observedSpan,null);
});
