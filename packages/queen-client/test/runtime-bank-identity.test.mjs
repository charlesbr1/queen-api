import test from 'node:test';import assert from 'node:assert/strict';
import {seoRuntimeBankEnabled,seoRuntimeCentre,assertSeoRendererBank} from '../src/head/stable-appearance/seo-runtime-identity.mjs';
test('an unregistered bank is rejected without serializing material/measurement data during rendering',()=>{
 const bank={toJSON(){assert.fail('A non-authenticated bank must not be serialized');}};
 for(let i=0;i<1000;i++){assert.equal(seoRuntimeBankEnabled(bank),false);assert.equal(seoRuntimeCentre(bank,null,.6,.2),undefined);assert.doesNotThrow(()=>assertSeoRendererBank(false,bank));}
 assert.throws(()=>assertSeoRendererBank(true,bank),/Authenticated Seo bank changed/);
 for(const value of [null,undefined,{},false,1,'unregistered'])assert.equal(seoRuntimeBankEnabled(value),false);
});
