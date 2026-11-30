import test from 'node:test';
import assert from 'node:assert/strict';
import {compileCommissuralTissue,validateCommissuralTissue,COMMISSURAL_TISSUE_KIND,COMMISSURAL_TISSUE_FULL_KIND,COMMISSURAL_TISSUE_COLOUR} from '../src/head/stable-appearance/observed-commissural-tissue.mjs';
const h=i=>i.toString(16).padStart(64,'0');
function fixture(){
 const bank={referenceRgbSha256:h(100),anchors:Array.from({length:5},(_,v)=>({index:v,nodes:Array.from({length:9},(_,n)=>({width:Math.floor(n/3)-1,opening:[0,.5,1][n%3],sourceRgbSha256:h(v*9+n+1)}))}))};
 const descriptor={kind:COMMISSURAL_TISSUE_KIND,baseRgbSha256:bank.referenceRgbSha256,evidenceSha256:h(101),colour:COMMISSURAL_TISSUE_COLOUR,alpha:'complement-reviewed-native-opening-coverage-v1',encoding:'webp-straight-rgba8',patchSize:128,bounds:[-.10,-.18,.10,.08],blend:{centres:[[.025,-.055],[-.025,-.055]],radii:[.075,.115],innerRadius:.70},textures:Array.from({length:15},(_,i)=>({size:[256,256],imageSha256:h(i+200)})),observations:bank.anchors.flatMap(a=>a.nodes).flatMap((n,node)=>n.opening>0?[{node,sourceRgbSha256:n.sourceRgbSha256}]:[])};
 return {bank,descriptor};
}
test('closed nodes retain their entire old rendering; tiny open weights have no floor',()=>{
 const {bank,descriptor}=fixture(),sampler=compileCommissuralTissue(descriptor,bank);
 assert.deepEqual(sampler.sample([{layer:3,weight:.4},{layer:12,weight:.6}]),{rows:[],openMass:0,closedMass:1,active:false});
 for(const weight of [1e-30,1e-12,.001,.6753096645143915]){
  const s=sampler.sample([{layer:12,weight:1-weight},{layer:13,weight}]);
  assert.equal(s.openMass,weight);assert.equal(s.rows[0].weight,weight);assert.equal(s.closedMass,1-weight);assert.equal(s.active,true);
 }
});
test('packing preserves all thirty source roles and original non-normalized open mass',()=>{
 const {bank,descriptor}=fixture(),sampler=compileCommissuralTissue(descriptor,bank);
 for(const [i,o]of descriptor.observations.entries()){
  const s=sampler.sample([{layer:o.node,weight:1}]);
  assert.deepEqual(s.rows,[{node:o.node,index:i,texture:Math.floor(i/2),row:i%2,weight:1}]);
 }
 const s=sampler.sample([{layer:0,weight:.2},{layer:1,weight:.3},{layer:44,weight:.5}]);
 assert.equal(s.openMass,.8);assert.deepEqual(s.rows.map(r=>r.weight),[.3,.5]);
});
test('foreign, missing, reordered or closed observations are refused',()=>{
 for(const mutate of [d=>d.observations.pop(),d=>d.observations.reverse(),d=>d.observations[0].node=0,d=>d.observations[0].sourceRgbSha256=h(999),d=>d.baseRgbSha256=h(998),d=>d.colour='hidden-lip-gain']){
  const {bank,descriptor}=fixture();mutate(descriptor);assert.throws(()=>validateCommissuralTissue(descriptor,bank),RangeError);
 }
});
test('no domain extrapolation or renormalization is admitted',()=>{
 const {bank,descriptor}=fixture();descriptor.blend.radii[0]=.2;assert.throws(()=>validateCommissuralTissue(descriptor,bank),/exceeds/);
 const f=fixture(),sampler=compileCommissuralTissue(f.descriptor,f.bank);
 for(const nodes of [[{layer:1,weight:.6}],[{layer:1,weight:.5},{layer:1,weight:.5}],[{layer:45,weight:1}],[{layer:1,weight:-1},{layer:2,weight:2}]])assert.throws(()=>sampler.sample(nodes),RangeError);
});
test('explicit full grid transports actual closed expression tissue with the unchanged native weights',()=>{
 const {bank,descriptor}=fixture();descriptor.kind=COMMISSURAL_TISSUE_FULL_KIND;
 bank.anchors[0].nodes[3].sourceRgbSha256=bank.referenceRgbSha256;
 descriptor.textures=Array.from({length:23},(_,i)=>({size:[256,256],imageSha256:h(i+200)}));
 descriptor.observations=bank.anchors.flatMap(a=>a.nodes).map((n,node)=>({node,sourceRgbSha256:n.sourceRgbSha256}));
 const sampler=compileCommissuralTissue(descriptor,bank);
 for(const layer of [0,3,6,12,30,42]){const c=sampler.sample([{layer,weight:1}]);assert.equal(c.closedMass,1);assert.equal(c.openMass,0);assert.equal(c.active,true);assert.deepEqual(c.rows,[{node:layer,index:layer,texture:Math.floor(layer/2),row:layer%2,weight:1}]);}
 for(const open of [0,1e-30,.001,.4,1]){const c=sampler.sample([{layer:12,weight:1-open},{layer:13,weight:open}]);assert.deepEqual(c.rows.map(r=>r.weight),[1-open,open]);assert.equal(c.openMass,open);assert.equal(c.closedMass,1-open);}
 for(const mutate of[d=>d.observations.splice(3,1),d=>d.textures.pop(),d=>d.kind=COMMISSURAL_TISSUE_KIND]){const bad=structuredClone(descriptor);mutate(bad);assert.throws(()=>validateCommissuralTissue(bad,bank),RangeError);}
 const foreign=structuredClone(bank);foreign.anchors[0].nodes[3].sourceRgbSha256=h(999);assert.throws(()=>validateCommissuralTissue(descriptor,foreign),/approved base/);
});

test('full grid locates the approved neutral by view and expression, independent of legal node order',()=>{
 const {bank,descriptor}=fixture();descriptor.kind=COMMISSURAL_TISSUE_FULL_KIND;
 bank.anchors[0].nodes.find(n=>n.width===0&&n.opening===0).sourceRgbSha256=bank.referenceRgbSha256;
 for(const a of bank.anchors)a.nodes.sort((a,b)=>(a.width===0?-1:0)-(b.width===0?-1:0));
 descriptor.textures=Array.from({length:23},(_,i)=>({size:[256,256],imageSha256:h(i+200)}));
 descriptor.observations=bank.anchors.flatMap(a=>a.nodes).map((n,node)=>({node,sourceRgbSha256:n.sourceRgbSha256}));
 assert.equal(bank.anchors[0].nodes[0].sourceRgbSha256,bank.referenceRgbSha256);
 assert.doesNotThrow(()=>validateCommissuralTissue(descriptor,bank));
 const foreign=structuredClone(bank);foreign.anchors[0].nodes[0].sourceRgbSha256=h(999);
 assert.throws(()=>validateCommissuralTissue(descriptor,foreign),/approved base/);
});
