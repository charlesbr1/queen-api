/** Synthetic calibration boundary consumer, invoked by the Python test. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {checkAuthoring} from '../../lib/portrait-build/generate.mjs';
import {MOUTH_BANK_LAYOUT_V2,validateMouthBank} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-schema.mjs';
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const request=await read(process.argv[2]);
await checkAuthoring(request.photo,request.authoring);
const input=await read(request.authoring),root=path.dirname(request.authoring),calibration=await read(path.join(root,input.calibration));
const grids=await Promise.all(input.measurements.map(file=>read(path.join(root,file))));
assert.equal(calibration.oralStrategy,'photographic-oral-observations-v1');
assert.equal(grids.length,5);assert.deepEqual(calibration.lowerOralObservations,[]);
const hash='a'.repeat(64),poses=[[0,0],[-1,0],[0,-1],[1,0],[0,1]];
function contour(n,h){const half=n/2;return [...Array.from({length:half+1},(_,i)=>[-.5+i/half,-h*Math.sin(Math.PI*i/half)]),...Array.from({length:half-1},(_,i)=>[.5-(i+1)/half,h*Math.sin(Math.PI*(i+1)/half)])];}
const sources=grids.map(g=>({rgbSha256:g.rows.find(r=>r.reference).rgb.sha256}));
const observations=[];
const anchors=grids.map((g,index)=>({index,referenceRgbSha256:sources[index].rgbSha256,evidenceSha256:hash,
 reference:{frame:[384,384,100,0],inner8:contour(8,.04),inner20:contour(20,.04),outer20:contour(20,.12)},
 oralFallbackRgb:[.05,.02,.02],oralPartition:{splitY:.02,lowerY:.2},nodes:g.rows.map((r,i)=>{
  if(r.opening){const review=calibration.photographicOral.observations.find(o=>o.sourceRgbSha256===r.rgb.sha256);assert.ok(review);
   observations.push({tile:index*9+i,...review,pose:[...poses[index],r.width,r.opening],supportBounds:[-.5,-.2,.5,.3],registration:{upper:null,lower:null}});}
  return {id:r.id,width:r.width,opening:r.opening,imageSha256:hash,sourceRgbSha256:r.rgb.sha256};
 })}));
const bank={...MOUTH_BANK_LAYOUT_V2,referenceRgbSha256:sources[0].rgbSha256,evidenceSha256:hash,anchors,
 mandibularPlane:request.mandibularPlane,preparedMaterials:{kind:'photographic-oral-material-v1',baseRgbSha256:sources[0].rgbSha256,evidenceSha256:hash,observations}};
for(const key of ['lowerLipBend','upperLipDrape','lowerLipThickness','upperDentalRegistration'])bank[key]=calibration[key];
const result=validateMouthBank(bank,sources);
console.log(JSON.stringify({authoringAccepted:true,tiles:result.tiles,oralObservations:observations.length}));
