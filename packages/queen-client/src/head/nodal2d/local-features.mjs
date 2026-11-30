import {requireThat,compileHeadMotion} from './schema.mjs';
import {validateExpressionManifest,validateControls} from './expression-tracks.mjs';

export function featureFrame(points,first,last){
 const a=points[first],b=points[last],left=a[0]<b[0]?a:b,right=a[0]<b[0]?b:a;
 const frame=new Float32Array([(left[0]+right[0])/2,(left[1]+right[1])/2,right[0]-left[0],right[1]-left[1]]);
 requireThat(frame.every(Number.isFinite)&&frame[2]>4&&Math.hypot(frame[2],frame[3])>8,'Feature corners must be observable');return frame;
}
export function toFeaturePoint(point,frame){const x=point[0]-frame[0],y=point[1]-frame[1],d=frame[2]**2+frame[3]**2;return [(x*frame[2]+y*frame[3])/d,(y*frame[2]-x*frame[3])/d];}
export function fromFeaturePoint(point,frame){return [frame[0]+point[0]*frame[2]-point[1]*frame[3],frame[1]+point[0]*frame[3]+point[1]*frame[2]];}
export function featureBounds(points,x){
 let lo=Infinity,hi=-Infinity;
 for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];if(x>=Math.min(a[0],b[0])&&x<=Math.max(a[0],b[0])&&Math.abs(b[0]-a[0])>1e-8){const y=a[1]+(x-a[0])*(b[1]-a[1])/(b[0]-a[0]);lo=Math.min(lo,y);hi=Math.max(hi,y);}}
 return lo===Infinity?[0,0]:[lo,hi];
}

/** Piecewise monotone tissue motion; the iris never uses this vertical warp. */
export function mapFeatureY(y,live,source,top,bottom){
 requireThat([y,...live,...source,top,bottom].every(Number.isFinite)&&top<Math.min(live[0],source[0])&&bottom>Math.max(live[1],source[1])&&live[1]>=live[0]&&source[1]>=source[0],'Ordered, bounded feature intervals required');
 if(y<live[0])return top+(y-top)*(source[0]-top)/(live[0]-top);
 if(y>live[1])return bottom+(y-bottom)*(source[1]-bottom)/(live[1]-bottom);
 return source[0]+(y-live[0])/Math.max(1e-8,live[1]-live[0])*(source[1]-source[0]);
}

export function compileLocalFeatures(rig){
 const m=rig.manifest,info=validateExpressionManifest(m),head=compileHeadMotion(m.head),routes=new Map();
 requireThat(m.version>=3||rig.meshes?.length===m.meshes.length,'Decoded expression meshes required');
 for(let i=0;i<m.tracks.length;i++){
  const t=m.tracks[i];requireThat((t.from??t.anchor)===t.anchor&&(t.amount??1)===1,'Local expressions require one native endpoint per anchor and channel');
  const d=m.meshes?.[i],mesh=rig.meshes?.[i],key=t.anchor+':'+t.channel;requireThat(!routes.has(key),'Duplicate local feature route');
  const polygons=m.version>=3?m.features[i].polygons:d.appearance.polygons;
  const features=polygons.map(poly=>{
   const pair=m.version>=3?[poly.from,poly.to].map(p=>p.map(v=>[v[0]/16384*m.size[0],v[1]/16384*m.size[1]])):[0,1].map(end=>poly.map(v=>[mesh.fields[(end*d.vertices+v)*2]*m.size[0],mesh.fields[(end*d.vertices+v)*2+1]*m.size[1]]));
   const frames=pair.map(p=>featureFrame(p,0,t.channel==='blink'?3:4)),points=pair.map((p,end)=>p.map(v=>toFeaturePoint(v,frames[end])));
   for(const p of points)for(const [x,y] of p)requireThat(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=.501&&Math.abs(y)<.45,'Local feature falls outside its measured support');
   return {frames,points};
  });
  routes.set(key,{anchor:t.anchor,node:t.node,channel:t.channel,features});
 }
 let minimumEyeMouthGap=Infinity;
 for(let anchor=0;anchor<info.h;anchor++){
  const blink=routes.get(anchor+':blink'),mouth=routes.get(anchor+':jawOpen');if(!blink||!mouth)continue;
  const mf=mouth.features[0].frames[0],mouthTop=mf[1]-(.92*Math.abs(mf[3])+.72*Math.abs(mf[2]));
  for(const f of blink.features){const e=f.frames[0],eyeBottom=e[1]+.82*Math.abs(e[3])+.52*Math.abs(e[2]);minimumEyeMouthGap=Math.min(minimumEyeMouthGap,mouthTop-eyeBottom);}
 }
 // Frames interpolate with positive head weights. The triangle inequality
 // keeps the same positive separation throughout every head fan triangle.
 requireThat(minimumEyeMouthGap>0,'Independent eye and mouth supports overlap');
 const temp={fields:new Int32Array(4),textures:new Int32Array(4),weights:new Float32Array(4)};
 function select(controls){const c=validateControls(controls),count=head.writeInto(c.yaw,c.pitch,temp);
  for(let i=0;i<count;i++)for(const channel of ['jawOpen','blink'])if(c[channel]>0)requireThat(routes.has(temp.fields[i]+':'+channel),'Missing native '+channel+' at an active head observation');
  return {count,fields:temp.fields,weights:temp.weights};
 }
 return {info,routes,select,certificate:{similarityFrames:true,monotoneTissueWarp:true,irisVerticalWarp:false,minimumEyeMouthGap}};
}
