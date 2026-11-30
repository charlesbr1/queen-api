// Research calibration in measured angle space. This does not assert that a
// rendered composite has exactly those angles; that needs image measurement.
export function observedControlForAngles(c,calibration,{independentAxes=false}={}){
 if(!Number.isFinite(c.yaw)||!Number.isFinite(c.pitch)||(independentAxes?Math.max(Math.abs(c.yaw),Math.abs(c.pitch)):Math.abs(c.yaw)+Math.abs(c.pitch))>1.000001)throw Error('Invalid calibrated pose');
 const x=c.yaw*calibration.requestedDegreesPerUnit.yaw,y=c.pitch*calibration.requestedDegreesPerUnit.pitch;
 for(const triangle of calibration.triangles){
  const [a,b,d]=triangle.map(i=>calibration.nativeRelativeYawPitch[i]),ax=b[0]-a[0],ay=b[1]-a[1],bx=d[0]-a[0],by=d[1]-a[1],det=ax*by-ay*bx;
  const v=((x-a[0])*by-(y-a[1])*bx)/det,w=(ax*(y-a[1])-ay*(x-a[0]))/det,weights=[1-v-w,v,w];
  if(Math.min(...weights)>=-1e-7){const p=[0,0];for(let i=0;i<3;i++)for(let k=0;k<2;k++)p[k]+=weights[i]*calibration.controlNodes[triangle[i]][k];return {...c,yaw:p[0],pitch:p[1]};}
 }
 if(!independentAxes)throw Error('Requested angles are outside the measured observations');
 // Geometry keeps the requested rectangular pose. Only appearance sampling
 // is projected to the closest measured triangle, in normalized angle units.
 // Positive barycentric weights avoid extrapolating photographs at corners
 // for which no diagonal observation exists. The projection is continuous.
 const scales=[calibration.requestedDegreesPerUnit.yaw,calibration.requestedDegreesPerUnit.pitch];
 const q=[c.yaw,c.pitch];let nearest=null;
 for(const triangle of calibration.triangles)for(let edge=0;edge<3;edge++){
  const ia=triangle[edge],ib=triangle[(edge+1)%3];
  const a=calibration.nativeRelativeYawPitch[ia].map((v,d)=>v/scales[d]);
  const b=calibration.nativeRelativeYawPitch[ib].map((v,d)=>v/scales[d]);
  const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;if(den<1e-12)continue;
  const t=Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/den));
  const distance=(q[0]-a[0]-t*dx)**2+(q[1]-a[1]-t*dy)**2;
  if(!nearest||distance<nearest.distance)nearest={ia,ib,t,distance};
 }
 if(!nearest)throw Error('No measured appearance boundary');
 const {ia,ib,t}=nearest,p=calibration.controlNodes[ia].map((v,d)=>v*(1-t)+calibration.controlNodes[ib][d]*t);
 return {...c,yaw:p[0],pitch:p[1]};
}
export function withAngularControls(renderer,calibration){
 return {get state(){return renderer.state;},setControls(c){return renderer.setControls(observedControlForAngles(c,calibration));},render(){return renderer.render();},resize(w,h){return renderer.resize(w,h);},dispose(){return renderer.dispose();}};
}
