/** Observation-relative convex triangular fan. No assumed physical degrees. */
export function validateObservedFan(m) {
 const n=m.nodes.length,p=m.fan.patches;
 if(m.neutralNode!==0||n<3||n>32||p.length!==n-1)throw new RangeError('Observed fan needs a neutral and closed outer ring');
 const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
 for(let i=0;i<n-1;i++){
  const next=(i+1)%(n-1)+1;
  if(JSON.stringify(p[i])!==JSON.stringify([0,i+1,next]))throw new RangeError('Observed fan topology/order mismatch');
  const a=m.nodes[i+1],b=m.nodes[next],c=m.nodes[(i+2)%(n-1)+1];
  if(cross(a,b)<=1e-6||cross([b[0]-a[0],b[1]-a[1]],[c[0]-b[0],c[1]-b[1]])<=1e-6)throw new RangeError('Observed hull must be strictly convex around neutral');
 }
}

export function compileObservedFan(m) {
 validateObservedFan(m);
 // Snapshot and precompute inverse two-axis bases; retained caller arrays cannot
 // change the renderer's route or selection after its async initialization.
 const tris=m.fan.patches.map(p=>p.slice()),routes=m.fan.textureIds.slice();
 const inverse=tris.map(t=>{const a=m.nodes[t[1]],b=m.nodes[t[2]],d=a[0]*b[1]-b[0]*a[1];return [b[1]/d,-b[0]/d,-a[1]/d,a[0]/d];});
 function overlaps(a,b){return a.buffer===b.buffer&&a.byteOffset<b.byteOffset+b.byteLength&&b.byteOffset<a.byteOffset+a.byteLength;}
 function write(x,y,s,Weights){
  if(!Number.isFinite(x)||!Number.isFinite(y))throw new TypeError('Finite observation-relative controls required');
  if(!(s?.fields instanceof Int32Array)||s.fields.length!==4||!(s.textures instanceof Int32Array)||s.textures.length!==4||!(s.weights instanceof Weights)||s.weights.length!==4)throw new TypeError('Four-slot selector storage required');
  if(overlaps(s.fields,s.textures)||overlaps(s.fields,s.weights)||overlaps(s.textures,s.weights))throw new TypeError('Selector views overlap');
  let chosen=-1,u=0,v=0;
  for(let i=0;i<inverse.length;i++){
   const q=inverse[i],a=q[0]*x+q[1]*y,b=q[2]*x+q[3]*y;
   if(a>=-1e-12&&b>=-1e-12&&a+b<=1+1e-12){chosen=i;u=Math.max(a,0);v=Math.max(b,0);break;}
  }
  if(chosen<0)throw new RangeError('Pose outside the observed convex hull');
  const tri=tris[chosen],neutral=Math.max(0,1-u-v),sum=neutral+u+v;let count=0;
  for(let i=0;i<3;i++){const weight=i===0?neutral:i===1?u:v;if(weight>0){s.weights[count]=weight/sum;if(s.weights[count]>0){s.fields[count]=tri[i];s.textures[count]=routes[tri[i]];count++;}}}
  for(let i=count;i<4;i++){s.fields[i]=-1;s.textures[i]=-1;s.weights[i]=0;}
  return count;
 }
 return Object.freeze({writeInto:(x,y,s)=>write(x,y,s,Float32Array),writeBasisInto:(x,y,s)=>write(x,y,s,Float64Array)});
}
