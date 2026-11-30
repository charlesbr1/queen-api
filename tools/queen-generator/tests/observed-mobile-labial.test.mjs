import test from 'node:test';
import assert from 'node:assert/strict';
import {compileObservedMobileLabialDescriptor} from '../lib/portrait-build/observed-mobile-labial.mjs';
import {validateObservedMobileLabial} from '../../../packages/queen-client/src/head/stable-appearance/observed-mobile-labial.mjs';

function fixture(full){
 const baseRgbSha256='a'.repeat(64),referenceFrame=[380,520,120,0],referenceCanthalFrame=[380,340,160,0];
 const measured={kind:'verified-native-mobile-labial-measurements-v1',baseRgbSha256,referenceFrame,referenceCanthalFrame,coverage:{completeAngular:true,completeFiveView:full},observations:[],catalog:{},records:[],poseSpans:[]};
 const bank={referenceRgbSha256:baseRgbSha256,anchors:Array.from({length:5},(_,index)=>({index,reference:{frame:referenceFrame},nodes:[]})),observedClosedContact:{coordinateFrame:{kind:'canthi-registered-mouth-chart-v1',referenceFrame,referenceCanthalFrame}}};
 for(const view of (full?[0,1,2,3,4]:[1,2,3,4]))for(const width of [-1,0,1])for(const opening of [0,.5,1]){
  const sourceRgbSha256=view===0&&width===0&&opening===0?baseRgbSha256:(1000+view*100+(width+1)*10+opening*2).toString(16).padStart(64,'0'),x=[-.5,-.25,0,.25,.5];
  const upper=x.map(u=>[u*(1+.1*width),-.1*opening*(1-4*u*u)]),lower=x.map(u=>[u*(1+.1*width),.2*opening*(1-4*u*u)]);
  measured.observations.push({view,width,opening,sourceRgbSha256,nativeSha256:'b'.repeat(64),evidenceSha256:'c'.repeat(64),reviewSha256:'d'.repeat(64),nativeSize:[1024,1024],sourceCanthalFrame:referenceCanthalFrame,uncertaintyNativePx:2,commissureUncertaintyNativePx:3,upper,lower});
  bank.anchors[view].nodes.push({width,opening,sourceRgbSha256});
 }
 return{measured,bank};
}

test('common authoring emits distinct complete angular and five-view contracts that the real reader validates',()=>{
 for(const full of [false,true]){
  const {measured,bank}=fixture(full),before=JSON.stringify(measured),result=compileObservedMobileLabialDescriptor(measured);
  assert.equal(JSON.stringify(measured),before);assert.equal(result.descriptor.observations.length,full?45:36);
  assert.equal(result.descriptor.kind,full?'observed-five-view-mobile-labial-v2':'observed-angular-mobile-labial-v1');
  assert.equal(validateObservedMobileLabial(result.descriptor,bank),result.descriptor);
 }
 const f=fixture(true);f.measured.observations.pop();assert.throws(()=>compileObservedMobileLabialDescriptor(f.measured),/Complete/);
 const g=fixture(false);g.measured.coverage.completeFiveView=true;assert.throws(()=>compileObservedMobileLabialDescriptor(g.measured),/Complete/);
});

test('explicit exterior transport is preserved as authoring evidence until C1 material attachment',()=>{
 const {measured}=fixture(true);measured.exteriorTransport='constant-boundary-displacement-v1';
 const result=compileObservedMobileLabialDescriptor(measured);
 assert.equal(result.exteriorTransport,measured.exteriorTransport);assert.equal(result.evidence.exteriorTransport,measured.exteriorTransport);
 assert.ok(!Object.hasOwn(result.descriptor,'exteriorTransport'),'unattached v2 geometry must not activate a material shader');
 const angular=fixture(false);angular.measured.exteriorTransport=measured.exteriorTransport;assert.throws(()=>compileObservedMobileLabialDescriptor(angular.measured),/exterior transport/);
 for(const value of [null,undefined,'arbitrary']){measured.exteriorTransport=value;assert.throws(()=>compileObservedMobileLabialDescriptor(measured),/exterior transport/);}
});
