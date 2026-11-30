// Private assembly adapter. Shares the V1 feature-frame math, with no client
// selection API: lateral blinks are neither generated nor invented here.
import {compileLocalFeatures as compileLegacy,featureFrame,toFeaturePoint} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
export {featureFrame,featureBounds,fromFeaturePoint,toFeaturePoint} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
import {requireThat} from './schema.mjs';
import {PORTRAIT_RIG_SCHEMA,validateExpressionManifest} from './expression-tracks.mjs';
export function compileLocalFeatures(rig){
 if(rig.manifest.schema!==PORTRAIT_RIG_SCHEMA)return compileLegacy(rig);
 const m=rig.manifest,info=validateExpressionManifest(m),routes=new Map();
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
 // Only the frontal anchor has both routes in this private contract. This
 // certifies its native supports, not an angular blink interpolation domain;
 // the adapter deliberately exposes no expression-selection API.
 requireThat(minimumEyeMouthGap>0,'Independent eye and mouth supports overlap');
 return {info,routes,certificate:{similarityFrames:true,monotoneTissueWarp:true,irisVerticalWarp:false,minimumEyeMouthGap}};
}

export function validateAuthoringMouthBank(bank,rig){
 const plan=compileLocalFeatures(rig);
 for(const anchor of bank.anchors){
  const feature=plan.routes.get(anchor.index+':jawOpen')?.features[0];
  requireThat(feature&&feature.frames[0].every((v,i)=>v===anchor.reference.frame[i]),'Mouth bank frame differs from native expression rig');
  requireThat(feature.points[0].every((p,i)=>p.every((v,j)=>v===anchor.reference.inner8[i][j])),'Mouth bank inner contour differs from native expression rig');
 }
}
