import {isObservedLipProfile,isObservedLipShape} from './observed-lip-thickness.mjs';
import {pchipSlopes} from './mouth-bank-lower-lip.mjs';

// The native grids have three nodes and zero endpoint slopes. Prepare the
// query's Hermite coefficients once, preserving pchipSample's operation order.
function query3(xs,q){
 if(q<=xs[0])return (a,b,c,m)=>a;
 if(q>=xs[2])return (a,b,c,m)=>c;
 const i=q>xs[1]?1:0,h=xs[i+1]-xs[i],t=(q-xs[i])/h,t2=t**2,t3=t**3;
 const a=2*t3-3*t2+1,b=(t3-2*t2+t)*h,c=-2*t3+3*t2,d=(t3-t2)*h;
 return (y0,y1,y2,m)=>{
  const lo=i?y1:y0,hi=i?y2:y1,v=a*lo+b*(i?m:0)+c*hi+d*(i?0:m);
  return Math.min(Math.max(lo,hi),Math.max(Math.min(lo,hi),v));
 };
}
/** Immutable native temporal curves, shared by all spatial lip consumers.
 * Fixed inputs reuse the exact written arrays; moving inputs retain all native
 * samples and the original PCHIP order without reconstructing grids per knot. */
export function compileObservedLipSampler(data){
 if(!isObservedLipProfile(data))return null;
 const source=structuredClone(data),xs=source.x,shape=isObservedLipShape(source);
 const grids=[source.upperIOD,source.lowerIOD,...(shape?[source.upperInnerOffsetIOD]:[])].map(table=>xs.map((_,i)=>table.map(row=>{
  const y=row.map(profile=>profile[i]);return {y,m:pchipSlopes([0,.5,1],y,0,0)[1]};
 })));
 const values=grids.map(()=>Array(xs.length).fill(0)),profile=new Float32Array(xs.length*4),inner=shape?new Float32Array(66):null;
 let previous;
 return (opening,width,scale,out,innerOut)=>{
  if(![opening,width,scale].every(Number.isFinite)||scale<=0||!out||out.length<profile.length||(shape&&innerOut?.length!==66))throw Error('Invalid spatial lip profile');
  if(!previous||!Object.is(opening,previous[0])||!Object.is(width,previous[1])||!Object.is(scale,previous[2])){
   const temporal=query3([0,.5,1],Math.max(0,Math.min(1,opening))),lateral=query3([-1,0,1],Math.max(-1,Math.min(1,width)));
   for(let channel=0;channel<grids.length;channel++)for(let i=0;i<xs.length;i++){
    const rows=grids[channel][i],a=temporal(...rows[0].y,rows[0].m),b=temporal(...rows[1].y,rows[1].m),c=temporal(...rows[2].y,rows[2].m),d0=b-a,d1=c-b,m=d0*d1>0?6/(3/d0+3/d1):0;
    values[channel][i]=lateral(a,b,c,m);
   }
   const slopes=values.map(v=>pchipSlopes(xs,v,0,0));
   for(let i=0;i<xs.length;i++){
    profile[4*i]=values[0][i]*scale;profile[4*i+1]=values[1][i]*scale;profile[4*i+2]=slopes[0][i]*scale;profile[4*i+3]=slopes[1][i]*scale;
    if(shape){inner[2*i]=values[2][i]*scale;inner[2*i+1]=slopes[2][i]*scale;}
   }
   previous=[opening,width,scale];
  }
  out.fill(0);out.set(profile);if(shape)innerOut.set(inner);
 };
}
