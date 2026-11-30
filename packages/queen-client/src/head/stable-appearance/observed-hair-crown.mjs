/** Hair-only displacement measured from two independent angular silhouettes.
 * Angles run clockwise in the frontal photo. Both shells get the same
 * correction, so the recovered volume cannot uncover a seam between them. */
const smooth=(v)=>{const t=Math.max(0,Math.min(1,v));return t*t*(3-2*t);};
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const keys=(v,k)=>v&&typeof v==='object'&&Object.keys(v).sort().join(',')===k;
export function validateObservedHairCrown(data,sources){
 if(!keys(data,'centre,evidenceSha256,kind,views')||data.kind!=='observed-bilateral-hair-crown-v1'||!hash(data.evidenceSha256)||
  !Array.isArray(data.centre)||data.centre.length!==2||!data.centre.every(v=>Number.isFinite(v)&&v>=.30&&v<=.70)||
  !Array.isArray(data.views)||data.views.length!==2)return false;
 return data.views.every((v,i)=>keys(v,'angle,index,rows,sourceRgbSha256')&&v.index===1+2*i&&
  hash(v.sourceRgbSha256)&&v.sourceRgbSha256===sources[v.index]?.rgbSha256&&
  Number.isFinite(v.angle)&&v.angle>=8&&v.angle<=24&&Array.isArray(v.rows)&&v.rows.length>=5&&v.rows.length<=32&&
  v.rows.every((r,j)=>Array.isArray(r)&&r.length===4&&r.every(Number.isFinite)&&
   r[0]>=(i===0?-116:-175)&&r[0]<=(i===0?-5:-65)&&(j===0||r[0]-v.rows[j-1][0]>=3)&&
   r[1]>=.18&&r[2]<=.57&&r[2]-r[1]>=.055&&r[3]>=0&&r[3]<=.065&&
   (j>0&&j<v.rows.length-1||r[3]===0)));
}

export function compileObservedHairCrown(data,reference){
 if(!data)return null;
 const [cx,cy]=data.centre;
 return data.views.map(v=>{
  const points=[],rows=v.rows;
  for(let i=0;i<reference.length;i+=2){
   const x=reference[i],y=reference[i+1],dx=x-cx,dy=y-cy,radius=Math.hypot(dx,dy);
   if(y<=0||y>.53||radius<.18)continue;
   const angle=Math.atan2(dy,dx)*180/Math.PI,j=rows.findIndex(r=>r[0]>angle);
   if(j<=0)continue;
   const a=rows[j-1],b=rows[j],t=(angle-a[0])/(b[0]-a[0]);
   const start=a[1]+t*(b[1]-a[1]),edge=a[2]+t*(b[2]-a[2]);
   const a0=rows[Math.max(0,j-2)],b1=rows[Math.min(rows.length-1,j+1)];
   const m0=j===1?0:(b[3]-a0[3])/(b[0]-a0[0]);
   const m1=j===rows.length-1?0:(b1[3]-a[3])/(b1[0]-a[0]);
   const t2=t*t,t3=t2*t,h=b[0]-a[0];
   const amplitude=Math.max(0,(2*t3-3*t2+1)*a[3]+(t3-2*t2+t)*h*m0+(-2*t3+3*t2)*b[3]+(t3-t2)*h*m1);
   const offset=amplitude*smooth((radius-start)/(edge-start))*(1-smooth((radius-edge-.024)/.24))*
    smooth((x-.002)/.19)*smooth((.998-x)/.19)*smooth((y-.002)/.037)*(1-smooth((y-.43)/.10));
   if(offset>0)points.push([i,offset*dx/radius,offset*dy/radius]);
  }
  return {angle:v.angle,points};
 });
}

export function applyObservedHairCrown(profile,target,rear,yaw,pitch,roll){
 if(!profile||yaw===0)return;
 const {angle,points}=profile[yaw<0?0:1],gain=smooth(Math.abs(yaw)/angle)*(1-smooth(Math.abs(pitch)/9))*(1-smooth(Math.abs(roll)));
 const c=Math.cos(roll*Math.PI/30)*gain,s=Math.sin(roll*Math.PI/30)*gain;
 for(const [i,x,y] of points){
  const dx=x*c-y*s,dy=x*s+y*c;
  target[i]+=dx;target[i+1]+=dy;
  if(rear!==target){rear[i]+=dx;rear[i+1]+=dy;}
 }
}
