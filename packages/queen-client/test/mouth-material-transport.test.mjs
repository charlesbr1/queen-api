import test from 'node:test';import assert from 'node:assert/strict';
import {mouthMaterialTransportBounds,materialTransportTail} from '../src/head/stable-appearance/mouth-material-transport.mjs';
import {physicalContactBounds} from '../src/head/stable-appearance/observed-closed-contact.mjs';
import {nativeFeatureFragmentSource} from '../src/head/stable-appearance/NativeFeatureRenderer.mjs';
import {mouthBankFragmentSource} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
const seam=Float32Array.from([-.507666289806366,.04957977682352066,-.21339096128940582,.05893588811159134,-.0116124227643013,.07282833755016327,.20011013746261597,.06281178444623947,.5065612196922302,.05397086963057518,.20011013746261597,.06281178444623947,-.0116124227643013,.07282833755016327,-.21339096128940582,.05893588811159134]);
test('material transport retains a nonzero measured corner without declaring any cavity outside its domain',()=>{
 const old=Array.from(seam);
 for(const interpolation of ['linear','pchip'])for(const k of [0,4]){
  const x=seam[k*2],y=seam[k*2+1],direction=k?1:-1,h=1e-7;
  assert.throws(()=>physicalContactBounds(seam,x+direction*h),/outside/);
  const at=mouthMaterialTransportBounds(seam,x,{interpolation}),out=mouthMaterialTransportBounds(seam,x+direction*h,{interpolation});
  assert.equal(out[0],out[1]);assert.ok(Math.abs(out[0]-y)<1e-7);assert.equal(at[0],y);
  const inside=mouthMaterialTransportBounds(seam,x-direction*h,{interpolation});
  assert.ok(Math.abs((out[0]-at[0])/h-(at[0]-inside[0])/h)<2e-6);
 }
 assert.deepEqual(Array.from(seam),old);
});
test('the transport tail meets the existing material support with value and derivative zero',()=>{
 for(const k of [0,4]){const sign=k?1:-1;assert.deepEqual(mouthMaterialTransportBounds(seam,sign*.72),[0,0]);assert.deepEqual(mouthMaterialTransportBounds(seam,sign*.8),[0,0]);const near=mouthMaterialTransportBounds(seam,sign*(.72-1e-7));assert.ok(Math.abs(near[0])/1e-7<1e-6);}
 for(const args of [[NaN,[.5,.02],.1],[.6,[.8,.02],.1],[.4,[.5,.02],.1]])assert.throws(()=>materialTransportTail(...args));
});
test('using the same photographed closed datum preserves native texture addressing through both commissures',()=>{
 const warp=(y,live,source)=>y<live[0]?-.72+(source[0]+.72)*(y+.72)/(live[0]+.72):y>live[1]?.72+(source[1]-.72)*(y-.72)/(live[1]-.72):source[0];
 for(let i=0;i<=400;i++){const x=-.8+1.6*i/400,b=mouthMaterialTransportBounds(seam,x,{interpolation:'linear'});for(const y of [-.5,-.1,.02,.1,.5])assert.ok(Math.abs(warp(y,b,b)-y)<2e-16);}
});
test('only the measured-contact shader uses transport tails; cavity domain remains explicit and independent',()=>{
 const native=nativeFeatureFragmentSource(true),legacy=nativeFeatureFragmentSource(false),mouth=mouthBankFragmentSource({preparedMaterials:{kind:'photographic-oral-scene-v2'},observedClosedContact:{}});
 assert.doesNotMatch(legacy,/materialTransportTail/);assert.match(native,/channel!=1\|\|observedMouthDomain/);
 assert.match(native,/channel==1&&!observedMouthDomain\(p.x,-1,0\)\)interior=0/);
 assert.match(mouth,/if\(!physicalDomain\)interior=0/);
 assert.match(mouth,/innerTransportBounds/);assert.match(mouth,/outerTransportBounds/);
});
