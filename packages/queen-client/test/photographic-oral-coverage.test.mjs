import test from 'node:test';
import assert from 'node:assert/strict';
import {photographicMouthFrame} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {photographicOralSourcePoint} from '../src/head/stable-appearance/photographic-oral-material.mjs';
import {innerBoundsPchip} from '../src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {photographicAlphaAt,photographicHeadApertureSamples,selectSupportedPhotographicFrame} from '../src/head/stable-appearance/photographic-oral-coverage.mjs';
const hash='a'.repeat(64);
function fixture(){
 const observations=[.5,1].map((opening,tile)=>({tile,sourceRgbSha256:hash,generationSha256:hash,evidenceSha256:hash,
  pose:[0,0,0,opening],supportBounds:[-.5,-.1,.5,opening===.5?.12:.35],registration:{upper:[0,-.08,0],lower:[0,opening===.5?.08:.26,opening===.5?.10:.29]},
  visibility:{upperTeeth:true,lowerTeeth:true,tongue:true,palate:false}}));
 const bank={anchors:[{nodes:observations.map(o=>({width:0,opening:o.pose[3]}))}],preparedMaterials:{kind:'photographic-oral-material-v1',baseRgbSha256:hash,evidenceSha256:hash,observations}};
 const banks=observations.map(o=>{const pixels=new Uint8Array(256*256*4);for(let y=128;y<256;y++)for(let x=0;x<256;x++){
  const sx=-.65+x/255*1.3,sy=-.25+(y-128)/127*.65;if(sx>=-.5&&sx<=.5&&sy>=-.1&&sy<=o.supportBounds[3])pixels[(y*256+x)*4+3]=255;
 }return pixels;});
 const nodes=[{layer:0,weight:.6},{layer:1,weight:.4}];return {bank,banks,nodes,frame:photographicMouthFrame(bank,nodes)};
}
const close=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-12,`${a} != ${b}`));

test('a positively weighted full photograph replaces a dominant source lacking live aperture support',()=>{
 const f=fixture(),before=f.banks.map(b=>b.slice()),result=selectSupportedPhotographicFrame(f.bank,f.frame,f.nodes,f.banks,[[0,.02],[0,.18],[0,.30]]);
 assert.equal(f.frame.observation.tile,0);assert.equal(result.observation.tile,1);
 assert.equal(result.selection,'observed-support-rigid-photo');assert.equal(result.supportSelection.qualityPassed,false);
 assert.equal(result.supportSelection.candidates[0].zeroAlphaSamples,0);
 assert.ok(result.supportSelection.candidates[1].zeroAlphaSamples>0);
 f.banks.forEach((b,i)=>assert.deepEqual(b,before[i]));
});

test('sufficient source support keeps deterministic weights and never imports another angle',()=>{
 const f=fixture();
 assert.equal(selectSupportedPhotographicFrame(f.bank,f.frame,f.nodes,f.banks,[[0,.02]]).observation.tile,0);
 for(const axis of [0,1]){
  const g=fixture();g.bank.preparedMaterials.observations[1].pose[axis]=1;
  const result=selectSupportedPhotographicFrame(g.bank,g.frame,g.nodes,g.banks,[[0,.30]]);
  assert.equal(result.observation.tile,0);assert.equal(result.supportSelection.candidates.length,1);
 }
});

test('the entire photograph including both crowns and tongue receives one rigid translation',()=>{
 const f=fixture();f.frame.rigidTarget.upper=[.01,.02];
 const result=selectSupportedPhotographicFrame(f.bank,f.frame,f.nodes,f.banks,[[.01,.30]]),shift=result.projection.upperShift;
 close(result.projection.lowerShift,shift);
 for(const point of [[-.3,-.05],[0,0],[.25,.15],[-.1,.26],[.2,.29]])close(photographicOralSourcePoint(point.map((v,i)=>v+shift[i]),result.projection),point);
 assert.equal(result.supportSelection.rigidWholePhotograph,true);
});

test('zero acquired alpha stays absent and the diagnostic cannot claim a pass',()=>{
 const f=fixture();f.banks.forEach(b=>b.fill(0));
 const result=selectSupportedPhotographicFrame(f.bank,f.frame,f.nodes,f.banks,[[0,.15],[0,.25]]);
 assert.equal(result.observation.tile,0);assert.equal(result.supportSelection.qualityPassed,false);
 assert.ok(result.supportSelection.candidates.every(c=>c.meanAlpha===0&&c.zeroAlphaSamples===2));
 assert.equal(photographicAlphaAt(f.banks[0],[0,.3],f.frame.observation),0);
});

test('compact oral alpha storage samples exactly like the delivered RGBA',()=>{
 const f=fixture(),rgba=f.banks[1],alpha=Uint8Array.from({length:256*128},(_,i)=>rgba[(128*256+i)*4+3]);
 for(const p of [[0,.02],[.3,.30],[-.5,-.10],[.5,.35],[.51,.1]])assert.equal(photographicAlphaAt(alpha,p,f.bank.preparedMaterials.observations[1]),photographicAlphaAt(rgba,p,f.bank.preparedMaterials.observations[1]));
});

test('a rigid destination can leave the source chart without inventing source support',()=>{
 const f=fixture();f.frame.rigidTarget.upper=[0,.3];
 const result=selectSupportedPhotographicFrame(f.bank,f.frame,f.nodes,f.banks,[[0,.55]]);
 assert.equal(result.observation.tile,1);assert.ok(result.target.lower[1]>.4);
 close(photographicOralSourcePoint([0,.55],result.projection),[0,.25]);
 assert.equal(photographicAlphaAt(f.banks[1],photographicOralSourcePoint([0,.75],result.projection),result.observation),0);
});

test('source support can select an acquired opening or width with zero lip weight',()=>{
 const f=fixture();f.bank.preparedMaterials.observations[1].pose[2]=1;
 const nodes=[{layer:0,weight:1}],result=selectSupportedPhotographicFrame(f.bank,photographicMouthFrame(f.bank,nodes),nodes,f.banks,[[0,.3]]);
 assert.equal(result.observation.tile,1);assert.equal(result.supportSelection.candidates[0].weight,0);
 assert.equal(result.supportSelection.candidateDomain,'all-acquired-openings-and-widths-same-angle');
 assert.equal(result.supportSelection.qualityPassed,false);
});

test('whole-photo incisal target stays continuous when dominant width loses a lower registration',()=>{
 const f=fixture(),[neutral,narrow]=f.bank.preparedMaterials.observations;
 narrow.pose[2]=-1;narrow.registration.upper=[0,-.08,-.02];narrow.registration.lower=null;
 const frames=[.499,.501].map(weight=>{
  const nodes=[{layer:0,weight:1-weight},{layer:1,weight}];
  const frame=photographicMouthFrame(f.bank,nodes);
  return {baseline:frame,result:selectSupportedPhotographicFrame(f.bank,frame,nodes,f.banks,[[0,.02]])};
 });
 assert.ok(Math.abs(frames[0].baseline.target.upper[1]-frames[1].baseline.target.upper[1])>.009);
 const targets=frames.map(f=>f.result.observation.registration.upper[2]+f.result.projection.upperShift[1]);
 assert.ok(Math.abs(targets[1]-targets[0])<.00005);
 for(const {result}of frames)assert.deepEqual(result.projection.upperShift,result.projection.lowerShift);
});

test('live aperture probes follow the current chart without declaring a complete coverage test',()=>{
 const contour=[[-.5,0],[-.25,-.1],[0,-.1],[.25,-.1],[.5,0],[.25,.2],[0,.2],[-.25,.2]];
 const input={frame:[384,384,100,0],liveContour:contour.flat(),headChart:{x:[.01,0,-3.84],y:[0,.01,-3.84]},centreShift:.01};
 const points=photographicHeadApertureSamples(input);assert.equal(points.length,171);
 close(points[9*9+4],[0,.06]);
 assert.throws(()=>photographicHeadApertureSamples({...input,centreShift:NaN}),/Finite/);
 const f=fixture();assert.throws(()=>selectSupportedPhotographicFrame(f.bank,f.frame,f.nodes,f.banks,[[NaN,0]]),/finite/);
});

test('narrow rounded apertures sample only the common observed arc domain',()=>{
 const contour=[[-.32,0],[-.18,-.12],[0,-.15],[.18,-.12],[.32,0],[.18,.18],[0,.24],[-.18,.18]];
 assert.throws(()=>innerBoundsPchip(contour,.45),/Unobservable/);
 const points=photographicHeadApertureSamples({frame:[0,0,1,0],liveContour:contour.flat(),headChart:{x:[1,0,0],y:[0,1,0]},centreShift:0});
 assert.equal(points.length,171);
 for(const [x,y]of points){const [top,bottom]=innerBoundsPchip(contour,x);assert.ok(x>-.32&&x<.32&&y>top&&y<bottom);}
 assert.throws(()=>photographicHeadApertureSamples({frame:[0,0,1,0],liveContour:contour.map(p=>[0,p[1]]).flat(),headChart:{x:[1,0,0],y:[0,1,0]},centreShift:0}),/horizontal domain/);
});
