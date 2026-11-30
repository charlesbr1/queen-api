import test from 'node:test';
import assert from 'node:assert/strict';
import {apertureIntervalCoverage} from '../src/head/stable-appearance/aperture-ribbon-material.mjs';
import {compileApertureRibbon,apertureRibbonAt} from '../src/head/stable-appearance/aperture-ribbon.mjs';
import {mouthBankFragmentSource,ORAL_SCENE_MOUTH_BANK_FRAGMENT_SOURCE} from '../src/head/stable-appearance/MouthBankRenderer.mjs';

test('factored interval agrees with ramp integration and retains positive contact and footprint-edge limits',()=>{
 const ramp=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
 for(const mean of [0,.15,-.21])for(const footprint of [.001,.02])for(const gap of [0,1e-30,1e-15,1e-6,.001,.1,1])for(let i=0;i<=120;i++){
  const y=mean+(i/20-3)*footprint,p=apertureIntervalCoverage(y,mean,gap,footprint),expected=ramp((y-mean+footprint+gap/2)/(2*footprint))-ramp((y-mean+footprint-gap/2)/(2*footprint));
  assert.ok(p>=0&&p<=1);assert.ok(Math.abs(p-expected)<1e-12);
  if(gap===0)assert.equal(p,0);
 }
 for(const gap of [1e-30,1e-15,1e-6])for(const y of [-.001,0,.001])assert.ok(apertureIntervalCoverage(y,0,gap,.001)>0);
 assert.equal(apertureIntervalCoverage(0,0,1,.001),1);
 for(const args of [[0,0,-1,.001],[0,0,1,0],[NaN,0,1,.001]])assert.throws(()=>apertureIntervalCoverage(...args));
});

test('an asymmetric observed aperture keeps photographed coverage beyond the historical half width',()=>{
 const ribbon=compileApertureRibbon({x:[-.551,-.32,0,.32,.676],mean:[-.054,-.02,0,.01,.008],gap:[0,.20,.32,.23,0]});
 for(const x of[-.53,.52,.60,.65]){
  const q=apertureRibbonAt(ribbon,x,{float32:true});
  assert.equal(q.inside,true);
  assert.ok(q.gap>0);
  assert.equal(apertureIntervalCoverage(q.mean,q.mean,q.gap,.001),1);
 }
 for(const x of[-.552,.677])assert.equal(apertureRibbonAt(ribbon,x,{float32:true}).inside,false);
 for(const x of[ribbon.x[0],ribbon.x.at(-1)])assert.equal(apertureRibbonAt(ribbon,x,{float32:true}).gap,0);
 const bank={preparedMaterials:{kind:'photographic-oral-scene-v2'},observedClosedContact:{},observedMobileLabial:{}};
 const shader=mouthBankFragmentSource(bank);
 assert.ok(shader.includes('(apertureRibbonActive?1.:(1.-smoothstep(.5-tipAA,.5+tipAA,abs(flexCornerX(p.x)))))'));
 assert.ok(shader.includes('if(!apertureRibbonActive)interior*=softCommissureCoverage'));
 assert.ok(shader.includes('if(!physicalDomain)interior=0.'));
 assert.equal(mouthBankFragmentSource({preparedMaterials:bank.preparedMaterials}),ORAL_SCENE_MOUTH_BANK_FRAGMENT_SOURCE);
});
