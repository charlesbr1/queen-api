const need=(v,m)=>{if(!v)throw new RangeError('Queen body lighting: '+m);};
const exact=(o,keys)=>need(o&&Object.keys(o).sort().join(',')===keys.slice().sort().join(','),'fields');
export function validateSkinKey(s){
 exact(s,['kind','mean','precision','distance','luminance']);need(s.kind==='skin-chroma-v1','key kind');
 need(Array.isArray(s.mean)&&s.mean.length===2&&s.mean.every(v=>Number.isFinite(v)&&v>0&&v<1)&&s.mean[0]+s.mean[1]<1,'skin chroma');
 need(Array.isArray(s.precision)&&s.precision.length===3&&s.precision.every(Number.isFinite)&&s.precision[0]>0&&s.precision[2]>0&&s.precision[0]*s.precision[2]>s.precision[1]**2,'skin covariance');
 for(const[name,cap]of[['distance',100],['luminance',1]])need(Array.isArray(s[name])&&s[name].length===2&&s[name].every(v=>Number.isFinite(v)&&v>=0&&v<=cap)&&s[name][1]>s[name][0],name);return s;
}
export function skinConfidence(rgb,s){
 const sum=Math.max(.00001,rgb[0]+rgb[1]+rgb[2]),x=rgb[0]/sum-s.mean[0],y=rgb[1]/sum-s.mean[1],d=s.precision[0]*x*x+2*s.precision[1]*x*y+s.precision[2]*y*y;
 const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};return(1-smooth(...s.distance,d))*smooth(...s.luminance,.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]);
}
export function validateBodyLighting(l){
 exact(l,['kind','direction','ambient','diffuse','strength','range','chin','contact']);need(l.kind==='relative-photo-v1','kind');
 need(Array.isArray(l.direction)&&l.direction.length===3&&l.direction.every(Number.isFinite)&&Math.hypot(...l.direction)>.1,'direction');
 need([l.ambient,l.diffuse,l.strength].every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&l.ambient>=.2,'intensity');
 need(Array.isArray(l.range)&&l.range.length===2&&l.range.every(Number.isFinite)&&l.range[0]>=.65&&l.range[0]<=1&&l.range[1]>=1&&l.range[1]<=1.4,'gain range');
 exact(l.chin,['point','offset','radius','opacity','softness']);const c=l.chin;
 need(Array.isArray(c.point)&&c.point.length===2&&c.point.every(Number.isFinite)&&c.point[0]>=200&&c.point[0]<=568&&c.point[1]>=560&&c.point[1]<=650,'chin anchor');
 need(Array.isArray(c.offset)&&c.offset.length===2&&c.offset.every(v=>Number.isFinite(v)&&Math.abs(v)<=48),'chin offset');
 need(Array.isArray(c.radius)&&c.radius.length===2&&c.radius.every(Number.isFinite)&&c.radius[0]>=24&&c.radius[0]<=120&&c.radius[1]>=4&&c.radius[1]<=40,'chin radii');
 need(Number.isFinite(c.opacity)&&c.opacity>=0&&c.opacity<=.35&&Number.isFinite(c.softness)&&c.softness>=.2&&c.softness<=1,'chin shadow');
 exact(l.contact,['radius','opacity']);need(Number.isFinite(l.contact.radius)&&l.contact.radius>=0&&l.contact.radius<=8&&Number.isFinite(l.contact.opacity)&&l.contact.opacity>=0&&l.contact.opacity<=.35,'collar contact');return l;
}
export function projectChinShadow(l,project,{pitch=0}={}){
 const c=l.chin,q=project(c.point.map(v=>v/768)),left=project([(c.point[0]-c.radius[0])/768,c.point[1]/768]),right=project([(c.point[0]+c.radius[0])/768,c.point[1]/768]);
 need([q,left,right].every(p=>p?.length===2&&p.every(Number.isFinite)),'chin projection');const dx=(right[0]-left[0])*768,dy=(right[1]-left[1])*768,length=Math.hypot(dx,dy);need(length>1,'collapsed chin');const u=[dx/length,dy/length],v=[-u[1],u[0]];
 return{center:[q[0]*768+c.offset[0]*u[0]+c.offset[1]*v[0],q[1]*768+c.offset[0]*u[1]+c.offset[1]*v[1]],axis:u,radius:[length/2,c.radius[1]*Math.max(.8,Math.min(1.2,1+.015*pitch))],reference:[c.point[0]+c.offset[0],c.point[1]+c.offset[1],...c.radius]};
}
