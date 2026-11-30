import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function currentPortraitBytes(subject='vesper'){
 const root=new URL('../../../../',import.meta.url);
 const inventory=JSON.parse(await fs.readFile(new URL('content/queen/portraits/catalogue.json',root)));
 const record=inventory.portraits.find(r=>r.subject===(subject==='seoyeon'?'seo_yeon':subject));assert.ok(record,'current portrait fixture required: '+subject);
 const bytes=await fs.readFile(new URL(record.file,root));
 assert.equal(sha(bytes),record.sha256,'current portrait checksum');return bytes;
}
export async function currentPortrait(subject='vesper'){return decodeRuntimePortrait(await currentPortraitBytes(subject));}
export async function nativeAuthoringFixture(){
 const file=new URL('../fixtures/native-authoring-recipe.json.gz',import.meta.url),bytes=await fs.readFile(file);
 const provenance=JSON.parse(await fs.readFile(new URL('../fixtures/native-authoring-recipe.provenance.json',import.meta.url)));
 assert.equal(sha(bytes),provenance.fixtureSha256,'native authoring fixture checksum');
 const value=JSON.parse(gunzipSync(bytes));
 return {manifest:value.manifest,geometry:Object.fromEntries(Object.entries(value.geometry).map(([k,v])=>[k,k==='indices'?Uint32Array.from(v):Float32Array.from(v)])),rig:{manifest:value.rigManifest},hairVolume:{fiber:{fields:Float32Array.from(value.fiberFields)}},mouthBank:{tiles:Array.from({length:value.mouthTileCount},()=>null)}};
}
export async function encoderImages(source){
 const portrait=await currentPortrait();const image=portrait.media[0];
 return {portrait:image,'expression-0':image,'expression-2':image,...Object.fromEntries(source.mouthBank.tiles.map((_,i)=>['mouth-'+i,portrait.mouthBank.tiles[0]])),...Object.fromEntries(['hair','face','volume'].flatMap(k=>[0,1].map(i=>[k+'-'+i,image]))),rim:{pixels:new Uint8Array(768*768)},fiber:{pixels:new Uint8Array(768*768*2)},oralMaterial:{kind:'prepared-oral-material-v1',tongueTone:[120,65,60]}};
}
