import test from 'node:test';
import assert from 'node:assert/strict';
import {commonCanthalFrame} from '../src/head/nodal2d/canthal-frame.mjs';

function measured(){
 const p=Array.from({length:478},()=>[0,0,0]);
 // Observed normalized canthi of reference RGB d6ee9c7590dff9fd…cccfa18.
 p[33]=[.34374284744262695,.4704110026359558,.020034408196806908];
 p[133]=[.4293130040168762,.4814644455909729,.004639718681573868];
 p[263]=[.6217007040977478,.46805983781814575,.02024255320429802];
 p[362]=[.5355187654495239,.48039570450782776,.004519289825111628];
 p[468]=[.38220810890197754,.46805983781814575,.004726404789835215];
 p[473]=[.5827497839927673,.4660947322845459,.003227527718991041];
 return p;
}
test('measured canthi reproduce the native Float32 frame without changing observations',()=>{
 const p=measured(),before=structuredClone(p),f=commonCanthalFrame(p);
 assert.ok(f instanceof Float32Array);
 assert.deepEqual(Array.from(f),[370.61285400390625,364.8635559082031,147.51882934570312,-1.3132438659667969]);
 assert.deepEqual(p,before);
});
test('gaze motion cannot change calibration scale, centre or rotation',()=>{
 const p=measured(),before=commonCanthalFrame(p);
 for(const dx of [-.05,0,.05])for(const dy of [-.04,.04]){
  const q=structuredClone(p);for(const id of [468,473]){q[id][0]+=dx;q[id][1]+=dy;}
  assert.deepEqual(commonCanthalFrame(q),before);
 }
});
test('similarity motion follows the photographed canthi and ignores their input side order',()=>{
 const p=measured(),angle=.2,scale=1.1,c=Math.cos(angle),s=Math.sin(angle),q=structuredClone(p);
 for(const id of [33,133,263,362]){const [x,y,z]=p[id];q[id]=[scale*(c*x-s*y)+.03,scale*(s*x+c*y)-.02,z];}
 const f=commonCanthalFrame(p),g=commonCanthalFrame(q);
 const expected=[scale*(c*f[0]-s*f[1])+.03*768,scale*(s*f[0]+c*f[1])-.02*768,scale*(c*f[2]-s*f[3]),scale*(s*f[2]+c*f[3])];
 for(let i=0;i<4;i++)assert.ok(Math.abs(g[i]-expected[i])<4e-5);
 [q[33],q[263]]=[q[263],q[33]];[q[133],q[362]]=[q[362],q[133]];assert.deepEqual(commonCanthalFrame(q),g);
});
test('malformed or unobservable anatomical frames fail without coercion or a gaze fallback',()=>{
 for(const mutate of [p=>p.pop(),p=>delete p[10],p=>delete p[33][0],p=>p[33][0]='.3',p=>p[133][1]=NaN,p=>p[263]=[.6,.4],p=>{for(const id of [33,133,263,362])p[id]=[.5,.5,0];},p=>{p[33]=p[133]=[0,0,0];p[263]=p[362]=[50/768,0,0];}]){
  const p=measured();mutate(p);assert.throws(()=>commonCanthalFrame(p));
 }
});
