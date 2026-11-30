import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {RENDERING_V4} from '../../lib/stable-appearance/schema.mjs';
import {encodeQueenExpressionTracks} from '../../lib/nodal2d/expression-encoder.mjs';
import {proceduralQ14} from '../../lib/nodal2d/schema.mjs';
import {MOUTH_BANK_LAYOUT,MOUTH_BANK_LAYOUT_V2} from '../../../../packages/queen-client/src/head/stable-appearance/mouth-bank-schema.mjs';
import {compileLocalFeatures} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
// Format-only synthetic sources: no completed portrait is an authoring ingredient.
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=name=>fs.readFile(new URL('../fixtures/'+name,import.meta.url));
let fixture,fixtureRig;
export async function stableBaseFixture(){
 if(!fixture){
  // Format-only media/geometry, independent of any local FLUX research output.
  const m=JSON.parse(await read('expression-v3-manifest.json')),rgba=new Uint8Array(await read('format-rgba-768.webp')),rgb=new Uint8Array(await read('format-rgb-768.webp'));
  const grid=Float32Array.from(proceduralQ14(m.head.grid),v=>v/16384),nodeFields=new Float32Array(grid.length*5);for(let i=0;i<5;i++)nodeFields.set(grid,i*grid.length);
  let rng=0x12345678;for(let layer=1;layer<5;layer++)for(let y=1;y<79;y++)for(let x=1;x<79;x++)for(let axis=0;axis<2;axis++){rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;nodeFields[layer*grid.length+(y*80+x)*2+axis]+=((rng>>>0)%17-8)/16384;}
  const sourceArchive=encodeQueenExpressionTracks({manifest:m,nodeFields,media:m.media.banks.map((_,textureId)=>({textureId,image:rgba})),meshes:[]}).bytes;
  fixtureRig={manifest:m,meshes:[]};
  const nodes=[[0,0],[-1,0],[0,-1],[1,0],[0,1]],triangles=[[0,1,2],[0,2,3],[0,3,4],[0,4,1]],sourceHash=m.head.observations[0].sourceSha256;
  const manifest={schema:'queen.face.stable-appearance',version:4,diagnostic:true,productionAccepted:false,rendering:{...RENDERING_V4},size:[768,768],vertices:4,triangles:2,nodes,controlTriangles:triangles,calibration:{requestedDegreesPerUnit:{yaw:9,pitch:9},nativeRelativeYawPitch:nodes.map(p=>p.map(x=>x*12)),controlNodes:nodes,triangles},nativeIris:Array.from({length:5},()=>[[310,300],[440,300]]),nativeIrisRadii:Array.from({length:5},()=>[9,9]),nativeNose:Array.from({length:5},()=>[[370,350],[350,410],[400,410]]),sources:m.head.observations.map(s=>({kind:'native-photo',rgbSha256:s.sourceSha256,evidenceSha256:'b'.repeat(64)})),nativeMouth:{kind:'round-v1',frame:[380,550,100,0],points:[[-.5,0],[-.25,-.01],[0,-.025],[.25,-.01],[.5,0],[.25,.02],[0,.025],[-.25,.02]],imageSha256:sha(rgb),referenceRgbSha256:sourceHash,evidenceSha256:'a'.repeat(64)},motionRig:{kind:'measured-face-motion-v1',imageSha256:sourceHash,evidenceSha256:'e'.repeat(64),landmarks:Array.from({length:478},(_,i)=>[.2+(i%20)*.02,.2+Math.floor(i/20)*.02,-.01])}};
  const reference=new Float32Array([0,0,1,0,1,1,0,1]),source=new Float32Array(40);for(let i=0;i<5;i++)source.set(reference,i*8);
  fixture={manifest,sourceArchive,geometry:{reference,source,target:source.slice(),indices:new Uint32Array([0,1,2,0,2,3])},masks:new Uint8Array(768*768*6),media:nodes.map((_,textureId)=>({textureId,image:textureId?rgb:rgba})),nativeMouth:{image:rgb}};
 }
 return structuredClone(fixture);
}
function loop(count,width,height){const n=count/2,points=[];for(let i=0;i<=n;i++)points.push([-width/2+width*i/n,i===0||i===n?0:-height*Math.sin(Math.PI*i/n)]);for(let i=n-1;i>0;i--)points.push([-width/2+width*i/n,height*Math.sin(Math.PI*i/n)]);return points;}
export async function mouthBankFixture(indexes=[0],layout=MOUTH_BANK_LAYOUT){
 const f=await stableBaseFixture(),image=new Uint8Array(await read('format-rgba-256.webp')),plan=compileLocalFeatures(fixtureRig),anchors=indexes.map(index=>({index,referenceRgbSha256:f.manifest.sources[index].rgbSha256,evidenceSha256:'c'.repeat(64),reference:{frame:Array.from(plan.routes.get(index+':jawOpen').features[0].frames[0]),inner8:structuredClone(plan.routes.get(index+':jawOpen').features[0].points[0]),inner20:loop(20,1,.02),outer20:loop(20,1.2,.10)},oralFallbackRgb:[.12,.07,.06],nodes:Array.from({length:9},(_,i)=>({id:'a'+index+'-node'+i,width:[-1,0,1][Math.floor(i/3)],opening:[0,.5,1][i%3],imageSha256:sha(image),sourceRgbSha256:i===3?f.manifest.sources[index].rgbSha256:'d'.repeat(64)}))}));
 f.manifest={...f.manifest,version:5,mouthBank:{...layout,referenceRgbSha256:f.manifest.sources[0].rgbSha256,evidenceSha256:'f'.repeat(64),anchors}};
 f.mouthBank={tiles:anchors.flatMap(a=>a.nodes.map((_,nodeIndex)=>({textureId:0,index:a.index,nodeIndex,image:image.slice()})))};f.mouthBank.tiles.forEach((tile,textureId)=>tile.textureId=textureId);return f;
}
