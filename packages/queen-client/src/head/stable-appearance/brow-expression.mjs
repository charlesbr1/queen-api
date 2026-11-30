const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
/** Local, conservative expression field on the measured brow curves. This is
 * an anatomical heuristic, not an extra morph extracted from the donor rig.
 * The existing signed channel raises/spreads when positive and draws the
 * medial ends down/in when negative. No separate engine channel is invented.
 */
export function compileBrowExpression(reference,landmarks){
 const p=landmarks,iod=Math.hypot(p[468][0]-p[473][0],p[468][1]-p[473][1]);
 const curves=[[107,66,105,63,70],[336,296,334,293,300]].map(ids=>ids.map(i=>p[i]));
 const up=new Float32Array(reference.length),frown=new Float32Array(reference.length);
 let boundVertices=0,maximumDisplacementPx=0;
 for(let i=0;i<reference.length;i+=2){
  const x=reference[i],y=reference[i+1];let best=null,weight=0;
  for(const curve of curves)for(let j=1;j<curve.length;j++){
   const a=curve[j-1],b=curve[j],dx=b[0]-a[0],dy=b[1]-a[1];
   const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy))),qx=a[0]+t*dx,qy=a[1]+t*dy;
   const w=1-smooth(.12,1,Math.hypot((x-qx)/(iod*.18),(y-qy)/(iod*.16)));
   if(w>weight){weight=w;best={curve,qx};}
  }
  if(!best)continue;
  const {curve,qx}=best,side=Math.sign(curve[4][0]-curve[0][0]);
  const inner=1-smooth(.15,.95,(qx-curve[0][0])/(curve[4][0]-curve[0][0]));
  up[i]=side*iod*.025*(.3+.7*inner)*weight;
  up[i+1]=-iod*.052*(1-.15*inner)*weight;
  frown[i]=-side*iod*.035*(.15+.85*inner)*weight;
  frown[i+1]=iod*.043*(.15+.85*inner)*weight;
  boundVertices++;maximumDisplacementPx=Math.max(maximumDisplacementPx,Math.hypot(up[i],up[i+1])*768,Math.hypot(frown[i],frown[i+1])*768);
 }
 return {diagnostics:{kind:'signed-local-brow-v1',boundVertices,maximumDisplacementPx},apply(target,headTarget,depth,{brow,yaw,pitch}){
  if(brow===0)return;
  const field=brow>0?up:frown,amount=Math.abs(brow),gain=amount*smooth(0,.12,amount),a=-yaw*Math.PI/180,b=pitch*Math.PI/180,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  for(let i=0;i<field.length;i+=2){
   const x=field[i]*gain,y=field[i+1]*gain;if(x===0&&y===0)continue;
   const dx=ca*x,dy=sb*sa*x+cb*y;
   target[i]+=dx;target[i+1]+=dy;headTarget[i]+=dx;headTarget[i+1]+=dy;
   if(depth)depth[i/2]+=-cb*sa*x+sb*y;
  }
 }};
}
