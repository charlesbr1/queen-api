const need=(v,m)=>{if(!v)throw new RangeError('Queen cervical volume: '+m);};
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const unit=v=>{const d=Math.hypot(...v)||1;return v.map(x=>x/d);};
export function validateCervicalVolume(a){
 need(a&&Object.keys(a).sort().join(',')===['kind','pivot','pitchGain','profile','rollGain','twistGain'].sort().join(',')&&a.kind==='cervical-volume-v1','descriptor');
 need(Array.isArray(a.pivot)&&a.pivot.length===2&&a.pivot.every(Number.isFinite)&&a.pivot[0]>=240&&a.pivot[0]<=540&&a.pivot[1]>=720&&a.pivot[1]<=1000,'pivot');
 need([a.twistGain,a.pitchGain,a.rollGain].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'rotation gains');
 need(Array.isArray(a.profile)&&a.profile.length>=3&&a.profile.length<=16,'profile');let last=-1;
 for(const p of a.profile){need(Array.isArray(p)&&p.length===4&&p.every(Number.isFinite)&&p[0]>last&&p[0]>=640&&p[0]<=1536&&p[1]>=0&&p[2]<=768&&p[2]>p[1]&&p[3]>=0&&p[3]<=128,'section');last=p[0];}return a;
}
// Monotone cubic interpolation avoids rings at anatomical profile knots.
function curve(profile,column){
 const x=profile.map(p=>p[0]),y=profile.map(p=>p[column]),h=[],d=[],s=[];
 for(let i=0;i<x.length-1;i++){h.push(x[i+1]-x[i]);d.push((y[i+1]-y[i])/h[i]);}s[0]=d[0];s[x.length-1]=d.at(-1);
 for(let i=1;i<x.length-1;i++)s[i]=d[i-1]*d[i]<=0?0:(3*(h[i-1]+h[i]))/((2*h[i]+h[i-1])/d[i-1]+(h[i]+2*h[i-1])/d[i]);
 return q=>{if(q<=x[0])return y[0];if(q>=x.at(-1))return y.at(-1);let i=0;while(q>x[i+1])i++;const t=(q-x[i])/h[i],t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*h[i]*s[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*h[i]*s[i+1];};
}
function normals(points,columns,rows,out){
 for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){
  const l=3*(j*columns+Math.max(0,i-1)),r=3*(j*columns+Math.min(columns-1,i+1)),t=3*(Math.max(0,j-1)*columns+i),b=3*(Math.min(rows-1,j+1)*columns+i);
  const u=[points[r]-points[l],points[r+1]-points[l+1],points[r+2]-points[l+2]],v=[points[b]-points[t],points[b+1]-points[t+1],points[b+2]-points[t+2]],n=unit([u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]);out.set(n,3*(j*columns+i));
 }return out;
}
export function createCervicalVolume(mesh,descriptor){
 validateCervicalVolume(descriptor);const left=curve(descriptor.profile,1),right=curve(descriptor.profile,2),depth=curve(descriptor.profile,3),count=mesh.reference.length/2,reference=new Float32Array(count*3);
 for(let k=0;k<count;k++){const x=mesh.reference[2*k],y=mesh.reference[2*k+1],l=left(y),r=right(y),u=(x-(l+r)/2)/((r-l)/2);reference.set([x,y,depth(y)*Math.sqrt(Math.max(0,1-u*u))],3*k);}
 const referenceNormals=normals(reference,mesh.rig.columns,mesh.rig.rows,new Float32Array(count*3));return{descriptor,reference,positions:reference.slice(),referenceNormals,normals:referenceNormals.slice(),shade:new Float32Array(count).fill(1),shadeRange:[1,1]};
}
export function deformCervicalVolume(mesh,v,project,{yaw=0,pitch=0,roll=0,bodyLift=0}={},lighting,constraint=null){
 need(typeof project==='function'&&[yaw,pitch,roll,bodyLift].every(Number.isFinite)&&Math.abs(yaw)<=24&&Math.abs(pitch)<=24&&Math.abs(roll)<=12&&Math.abs(bodyLift)<=16,'pose');
 const a=v.descriptor,cx=a.pivot[0],cy=a.pivot[1],radians=Math.PI/180;
 function warp(k){const w=mesh.headWeight[k],x=v.reference[3*k]-cx,y=v.reference[3*k+1]-cy,z=v.reference[3*k+2],aa=-yaw*a.twistGain*w*radians,b=pitch*a.pitchGain*w*radians,r=roll*a.rollGain*w*radians,ca=Math.cos(aa),sa=Math.sin(aa),cb=Math.cos(b),sb=Math.sin(b),cr=Math.cos(r),sr=Math.sin(r),xx=ca*x+sa*z,yy=sb*sa*x+cb*y-sb*ca*z,zz=-cb*sa*x+sb*y+cb*ca*z;return[cx+cr*xx-sr*yy,cy+sr*xx+cr*yy+(1-w)*bodyLift,zz];}
 const residual=[];
 for(let i=0;i<mesh.rig.columns;i++){const x=mesh.reference[2*i],y=mesh.reference[2*i+1],p=project([x/768,y/768]);need(p?.length===2&&p.every(Number.isFinite),'upper attachment');const q=warp(i);residual.push([p[0]*768-q[0],p[1]*768-q[1]]);}
 for(let j=0;j<mesh.rig.rows;j++)for(let i=0;i<mesh.rig.columns;i++){const k=j*mesh.rig.columns+i,w=mesh.headWeight[k],q=warp(k);q[0]+=w*residual[i][0];q[1]+=w*residual[i][1];if(constraint){const t=constraint.weights[k];q[0]=constraint.positions[2*k]+t*(q[0]-constraint.positions[2*k]);q[1]=constraint.positions[2*k+1]+t*(q[1]-constraint.positions[2*k+1]);}v.positions.set(q,3*k);mesh.positions[2*k]=q[0];mesh.positions[2*k+1]=q[1];}
 let area=Infinity;for(let i=0;i<mesh.indices.length;i+=3){const[a,b,c]=mesh.indices.subarray(i,i+3),p=mesh.positions;area=Math.min(area,(p[2*b]-p[2*a])*(p[2*c+1]-p[2*a+1])-(p[2*c]-p[2*a])*(p[2*b+1]-p[2*a+1]));}need(area>.01,'folded surface');mesh.minimumArea=area;
 normals(v.positions,mesh.rig.columns,mesh.rig.rows,v.normals);let low=1,high=1;
 if(lighting){const light=unit(lighting.direction);for(let k=0;k<v.shade.length;k++){let before=0,after=0;for(let j=0;j<3;j++){before+=v.referenceNormals[3*k+j]*light[j];after+=v.normals[3*k+j]*light[j];}const base=lighting.ambient+lighting.diffuse*Math.max(0,before),next=lighting.ambient+lighting.diffuse*Math.max(0,after),fade=smooth((mesh.reference[2*k+1]-650)/70),gain=1+lighting.strength*fade*(next/Math.max(.1,base)-1);v.shade[k]=Math.max(lighting.range[0],Math.min(lighting.range[1],gain));low=Math.min(low,v.shade[k]);high=Math.max(high,v.shade[k]);}}
 else v.shade.fill(1);v.shadeRange=[low,high];return mesh.positions;
}
