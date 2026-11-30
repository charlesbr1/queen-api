import {width as vascularWidth,height as vascularHeight,opacity,scattering} from './sclera-vasculature-photo.mjs';

const clamp=(value,lo,hi)=>Math.max(lo,Math.min(hi,value));
const smooth=(lo,hi,value)=>{const t=clamp((value-lo)/(hi-lo),0,1);return t*t*(3-2*t);};
const luminance=([r,g,b])=>.2126*r+.7152*g+.0722*b;

function sampleVascularChannel(map,first,second,u,v){
 const a=map[first]+(map[first+1]-map[first])*u;
 const b=map[second]+(map[second+1]-map[second])*u;
 return a+(b-a)*v;
}

// Sample the photographic mask in the neutral globe chart, with a different
// crop and tilt on each side. Cache horizontal sampling per atlas column.
function photographicVessels(frame,centre,columns){
 const placement=[0,1].map(side=>{
  const seed=Math.sin(frame[0]*.091+frame[1]*.173+side*3.67)*2137;
  const phase=seed-Math.floor(seed);
  return {start:.016+phase*.065,span:.84-.05*phase,tilt:(phase-.5)*.15,flip:(side===0)!==(phase>.55)};
 });
 const table=columns.map(([x,top,bottom])=>{
  const signed=x-centre*.16;
  const distance=(.492-Math.abs(signed))/.357;
  const weight=smooth(0,.09,distance)*(1-smooth(.73,1,distance));
  const transform=placement[signed<0?0:1];
  const u=(transform.start+clamp(distance,0,1)*transform.span)*(vascularWidth-1);
  const column=Math.floor(u);
  return {column,fraction:u-column,top,span:bottom-top,weight,transform,distance};
 });
 return (column,y,result)=>{
  const p=table[column];
  result[0]=result[1]=0;
  if(p.weight===0||p.span<=0)return;
  const t=(y-p.top)/p.span;
  const vertical=(p.transform.flip?1-t:t)*.89+.055+p.transform.tilt*(p.distance-.5);
  const v=clamp(vertical,0,1)*(vascularHeight-1);
  const row=Math.floor(v),f=v-row;
  const first=row*vascularWidth+p.column;
  const second=Math.min(vascularHeight-1,row+1)*vascularWidth+p.column;
  result[0]=sampleVascularChannel(opacity,first,second,p.fraction,f)*p.weight/255;
  result[1]=sampleVascularChannel(scattering,first,second,p.fraction,f)*p.weight/255;
 };
}
/** Retain the measured variation on the white, separate wet light, and carry
 * a little of each eye's own texture into the part hidden by the resting iris.
 * The diffuse field still owns broad illumination and the true lid owns its
 * moving shadow. No sample may cross into the iris, lashes, or lacrimal rim. */
export function createScleraDetail({sample,bounds,field,frame,centre,radius,length,columns,separateReflections}){
 const [cx,cy]=centre,pixel=1/length;
 const sampleVessels=photographicVessels(frame,cx,columns),vascular=[0,0];
 const contour=[0,0],observed=[0,0,0],mean=[0,0,0];
 const photo=[0,0,0],left=[0,0,0],right=[0,0,0];
 const inset=3.25*pixel,travel=Math.min(.042,4*pixel);
 const donorColumn=x=>{
  if(Math.abs(x)>.46)return null;
  bounds(x,contour);
  const [top,bottom]=contour;
  return {x,top,bottom,margin:clamp((bottom-top)*.12/pixel,.9,1.45)};
 };
 // The lid limits and the adjacent donor strips only depend on the column.
 const donors=columns.map(([x])=>{
  const t=clamp((x-cx)/Math.max(radius,pixel)*.5+.5,0,1);
  return {own:donorColumn(x),left:donorColumn(cx-radius-inset-t*travel),
   right:donorColumn(cx+radius+inset+(1-t)*travel),t};
 });
 const read=(donor,y,out,baseline,d)=>{
  if(!donor)return 0;
  const {x,top,bottom,margin}=donor;
  const rim=Math.min(y-top,bottom-y);
  if(rim<margin*pixel)return 0;
  d??=Math.hypot(x-cx,y-cy);
  if(d<radius+1.3*pixel)return 0;
  sample(x,y,observed);
  const localMean=baseline??field.at(x,y,mean);
  for(let c=0;c<3;c++)out[c]=observed[c]-localMean[c];
  const delta=luminance(out);
  // Do not reintroduce a dark strip from the stationary lashes, or carry
  // saturated pink lacrimal tissue as if it were a vein on the globe.
  const confidence=smooth(-43,-23,delta)*smooth(margin,margin+1.35,rim/pixel)*
    smooth(1.3,2.7,(d-radius)/pixel)*(1-smooth(.33,.49,(observed[0]-observed[1])/Math.max(1,observed[0])));
  for(let c=0;c<3;c++)out[c]=clamp(out[c],-26,55);
  return confidence;
 };

 return (column,y,rgb)=>{
  const x=columns[column][0];
  const donor=donors[column];
  const distance=Math.hypot(x-cx,y-cy);
  const known=read(donor.own,y,photo,rgb,distance);
  const highlight=separateReflections&&known>0?known*smooth(11,26,luminance(photo))*
    Math.max(0,Math.min(photo[0],photo[1],photo[2])):0;
  const hidden=1-smooth(radius+1.1*pixel,radius+3.6*pixel,distance);
  let leftWeight=0,rightWeight=0;
  if(hidden>0){
   // Mirror a narrow neighbouring strip inward from either side of the
   // iris. A weak crossfade avoids a repeated or mirrored vascular pattern.
   leftWeight=read(donor.left,y,left)*(1-donor.t);
   rightWeight=read(donor.right,y,right)*donor.t;
  }
  for(let c=0;c<3;c++){
   const neighbour=clamp(left[c],-13,10)*leftWeight+clamp(right[c],-13,10)*rightWeight;
   rgb[c]+=known*photo[c]-highlight+.33*hidden*(1-known)*neighbour;
  }
  sampleVessels(column,y,vascular);
  const [core,under]=vascular;
  if(core>0||under>0){
   // Existing vessels take precedence over the supplemental pattern.
   const photographed=known*Math.max(0,photo[0]-photo[1]);
   const support=(1-smooth(4,15,photographed))*smooth(65,155,luminance(rgb));
   const line=core*support,scattered=under*support;
   rgb[0]*=1-.009*line-.002*scattered;
   rgb[1]*=1-.225*line-.084*scattered;
   rgb[2]*=1-.18*line-.067*scattered;
  }
  return highlight;
 };
}
