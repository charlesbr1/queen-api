import test from 'node:test';
import assert from 'node:assert/strict';
import {compileNativeLabialShape} from '../lib/portrait-build/native-labial-shape.mjs';
import {apertureRibbonAt} from '../../../packages/queen-client/src/head/stable-appearance/aperture-ribbon.mjs';
import {toFeaturePoint,fromFeaturePoint} from '../../../packages/queen-client/src/head/nodal2d/local-features.mjs';

const options={referenceFrame:[380,520,120,0],referenceCanthalFrame:[380,340,160,0]};
function observed(offset=0){
 const upper=[[-.5,0],[-.44,-.08],[-.31,-.13],[-.16,-.15],[0,-.13],[.18,-.10],[.34,-.06],[.5,0]];
 const lower=[[-.5,0],[-.46,.10],[-.34,.24],[-.18,.32],[.04,.34],[.22,.29],[.41,.16],[.5,0]];
 const map=p=>[p[0]+offset,p[1]+.2];
 return {view:1,width:1,opening:1,upper:upper.map(map),lower:lower.map(map),sourceCanthalFrame:[350,330,150,2],nativeSize:[1254,1254],uncertaintyNativePx:2,sourceRgbSha256:'1'.repeat(64),nativeSha256:'2'.repeat(64),evidenceSha256:'3'.repeat(64),reviewSha256:'4'.repeat(64)};
}

test('adaptive shape stays within native annotation budget without changing the native input',()=>{
 const o=observed(),before=JSON.stringify(o),s=compileNativeLabialShape(o,options);
 assert.equal(JSON.stringify(o),before);assert.ok(s.ribbon.count>5);assert.ok(s.ribbon.count<=33);
 assert.ok(s.audit.maximumErrorNativePx<=o.uncertaintyNativePx);assert.equal(s.audit.maximumErrorPlusAnnotationNativePx,s.audit.maximumErrorNativePx+2);
 assert.equal(s.audit.continuousErrorCertified,false);
 for(let i=0;i<=2048;i++){const q=apertureRibbonAt(s.ribbon,-.5+i/2048);assert.ok(q.gap>=0&&q.upper<=q.lower);}
 for(const [i,x]of [[0,-.5],[s.curves[0].length-1,.5]]){const p=fromFeaturePoint([x,0],s.frame);assert.ok(Math.hypot(...p.map((v,k)=>v-o.upper[i][k]))<1e-12);}
});

test('native inverse scale includes rectangular dimensions and canthal registration',()=>{
 const o={...observed(.1),nativeSize:[1024,1400]},s=compileNativeLabialShape(o,options);
 const native=p=>fromFeaturePoint(toFeaturePoint(fromFeaturePoint(p,options.referenceFrame),options.referenceCanthalFrame),o.sourceCanthalFrame).map((v,k)=>(v+.5)*o.nativeSize[k]/768-.5);
 const a=native(fromFeaturePoint([0,0],s.frame)),b=native(fromFeaturePoint([0,1],s.frame));
 assert.equal(s.nativePixelsPerLocalUnit,Math.hypot(...b.map((v,k)=>v-a[k])));
 assert.notDeepEqual(s.frame,compileNativeLabialShape(observed(),options).frame);
});

test('crossed, folded and insufficiently representable native boundaries remain refused',()=>{
 for(const change of [o=>o.lower[3][1]=-.8,o=>o.upper[3][0]=o.upper[2][0],o=>o.upper[0][0]+=.01,o=>o.uncertaintyNativePx=0,o=>o.lower[2][1]=Infinity]){const o=observed();change(o);assert.throws(()=>compileNativeLabialShape(o,options));}
 assert.throws(()=>compileNativeLabialShape({...observed(),uncertaintyNativePx:.00001},{...options,maximumKnots:5}),/uncertainty and knot budget/);
});
