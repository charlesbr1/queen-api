import {compileObservedFan} from '../nodal2d/observed-fan.mjs';
import {validateControls} from '../nodal2d/expression-tracks.mjs';

/** Only the two frontal expression charts survive compilation. Angular oral
 * appearance comes from the measured mouth bank, on the common 3D surface. */
export function compileRuntimeFeatures(features,calibration){
 const need=(ok)=>{if(!ok)throw new RangeError('Invalid runtime feature chart');};
 need(Array.isArray(features)&&features.length===2);
 const routes=new Map();
 for(const [i,channel] of ['jawOpen','blink'].entries()){
  const fs=features[i];need(Array.isArray(fs)&&fs.length===(i===0?1:2));
  const compiled=fs.map(f=>{
   need(f&&Object.keys(f).sort().join(',')==='frames,points');
   need(Array.isArray(f.frames)&&f.frames.length===2&&Array.isArray(f.points)&&f.points.length===2);
   const frames=f.frames.map(fr=>{need(Array.isArray(fr)&&fr.length===4&&fr.every(Number.isFinite)&&fr[0]>=0&&fr[0]<=768&&fr[1]>=0&&fr[1]<=768&&fr[2]>4&&Math.hypot(fr[2],fr[3])<=256);return Float32Array.from(fr);});
   const points=f.points.map(p=>{need(Array.isArray(p)&&p.length===(i===0?8:6));return p.map(v=>{need(Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&Math.abs(v[0])<=.501&&Math.abs(v[1])<.45);return v.slice();});});
   return {frames,points};
  });
  routes.set('0:'+channel,{anchor:0,node:i,channel,features:compiled});
 }
 const fan=compileObservedFan({nodes:calibration.controlNodes,neutralNode:0,fan:{patches:calibration.triangles,textureIds:[0,1,2,3,4]}});
 const temp={fields:new Int32Array(4),textures:new Int32Array(4),weights:new Float32Array(4)};
 return {info:{n:2},routes,select(c){validateControls(c);return {count:fan.writeInto(c.yaw,c.pitch,temp),fields:temp.fields,weights:temp.weights};}};
}
