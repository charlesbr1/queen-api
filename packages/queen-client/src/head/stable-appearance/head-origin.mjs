const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
function headSupport(reference,measurement){
 const p=measurement.landmarks,eye=Math.hypot(p[468][0]-p[473][0],p[468][1]-p[473][1]),start=p[152][1]+.02*eye;
 if(!Number.isFinite(eye)||eye<=0||!Number.isFinite(start)||start>=1)throw new RangeError('Invalid head origin support');
 return Float64Array.from({length:reference.length/2},(_,i)=>smooth(0,.07,reference[2*i+1])*(1-smooth(start,1,reference[2*i+1])));
}
/** The observed neutral XY coordinates and shared relief describe one skull.
 * An exterior displacement extension may have a different implicit XY origin
 * at every vertex. Rotating those local frames stretches individual hair locks.
 * Restore one frame, preserving depth, the neutral image and the crop taper. */
export function compileHeadRotationBasis(reference,basis,measurement){
 const p=measurement.landmarks,pivot=[0,1].map(k=>(p[234][k]+p[454][k])/2);
 if(reference.length%2||basis.length!==reference.length/2*3||pivot.some(v=>!Number.isFinite(v))||reference.some(v=>!Number.isFinite(v))||basis.some(v=>!Number.isFinite(v)))throw new RangeError('Invalid head rotation frame');
 const support=headSupport(reference,measurement),result=Float64Array.from(basis);
 for(let i=0;i<support.length;i++)for(let k=0;k<2;k++)result[3*i+k]+=support[i]*(reference[2*i+k]-pivot[k]-result[3*i+k]);
 return result;
}
function sampleDepth(reference,indices,depth,point){
 for(let k=0;k<indices.length;k+=3){
  const i=indices[k],j=indices[k+1],h=indices[k+2];
  const ax=reference[2*j]-reference[2*i],ay=reference[2*j+1]-reference[2*i+1],bx=reference[2*h]-reference[2*i],by=reference[2*h+1]-reference[2*i+1];
  const dx=point[0]-reference[2*i],dy=point[1]-reference[2*i+1],det=ax*by-ay*bx,v=(dx*by-dy*bx)/det,w=(ax*dy-ay*dx)/det;
  if(Math.min(1-v-w,v,w)>=-1e-6)return depth[i]*(1-v-w)+depth[j]*v+depth[h]*w;
 }
 throw new RangeError('Head origin anchor outside reference surface');
}
/** Restore one common depth origin; retain all relative facial relief.
 * The body anchor is the crop boundary, not a measured cervical joint. */
export function compileHeadOrigin(reference,indices,basis,measurement){
 const p=measurement.landmarks,n=reference.length/2,gain=measurement.surfaceDepth.gain;
 const z=Float64Array.from({length:n},(_,i)=>basis[i*3+2]*gain);
 for(const [i,offset]of measurement.surfaceDepth.entries)z[i]+=offset*gain;
 const pivotDepth=(sampleDepth(reference,indices,z,p[234])+sampleDepth(reference,indices,z,p[454]))/2;
 const support=headSupport(reference,measurement);
 if(!Number.isFinite(pivotDepth))throw new RangeError('Invalid head origin support');
 const offsets=Float64Array.from({length:n},(_,i)=>{
  // The skull keeps one horizontal origin, including peripheral hair.
  // Only the existing vertical taper anchors the upper/body crop boundary.
  return -pivotDepth*support[i];
 });
 return {pivotDepth,offsets,apply(target,headTarget,dentalTarget,depth,yaw,pitch,roll){
  const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,r=roll*6*Math.PI/180;
  const dx=Math.sin(a),dy=-Math.sin(b)*Math.cos(a),rx=dx*Math.cos(r)-dy*Math.sin(r),ry=dx*Math.sin(r)+dy*Math.cos(r),rz=Math.cos(b)*Math.cos(a);
  for(let i=0;i<n;i++)if(offsets[i]){
   const x=rx*offsets[i],y=ry*offsets[i];
   target[2*i]+=x;target[2*i+1]+=y;headTarget[2*i]+=x;headTarget[2*i+1]+=y;dentalTarget[2*i]+=x;dentalTarget[2*i+1]+=y;depth[i]+=rz*offsets[i];
  }
 }};
}
