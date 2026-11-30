import {pchipSlopes} from './mouth-bank-lower-lip.mjs';
// Round a measured piecewise-linear join only in a narrow neighbourhood.
// The observed nodes and every point outside those bands remain exact. A
// shape-preserving node slope prevents overshoot, including flat plateaus.
export function localC1Sample(xs,ys,x,radius,closedStart=false){
 if(x<=xs[0])return ys[0];if(x>=xs.at(-1))return ys.at(-1);
 return sampleInterval(xs,ys,x,radius,null,closedStart);
}

/** Fixed native response during an inverse search. Keep a private snapshot
 * and the original arithmetic; only the query-independent slopes are reused. */
export function prepareLocalC1Sampler(xs,ys,radius,closedStart=false){
 xs=Array.from(xs);ys=Array.from(ys);
 const slopes=pchipSlopes(xs,ys,closedStart?0:undefined);
 return x=>{
  if(x<=xs[0])return ys[0];if(x>=xs.at(-1))return ys.at(-1);
  return sampleInterval(xs,ys,x,radius,slopes);
 };
}
function sampleInterval(xs,ys,x,radius,slopes,closedStart=false){
 let k=0;while(x>xs[k+1])k++;
 const a=xs[k],b=xs[k+1],d=(ys[k+1]-ys[k])/(b-a),r=Math.min(radius,(b-a)/2);
 const hermite=(t,v0,v1,m0,m1,h)=>{const t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*v0+(t3-2*t2+t)*h*m0+(-2*t3+3*t2)*v1+(t3-t2)*h*m1;};
 if(x<a+r){slopes??=pchipSlopes(xs,ys,closedStart?0:undefined);return hermite((x-a)/r,ys[k],ys[k]+d*r,slopes[k],d,r);}
 if(x>b-r){slopes??=pchipSlopes(xs,ys,closedStart?0:undefined);return hermite((x-b+r)/r,ys[k+1]-d*r,ys[k+1],d,slopes[k+1],r);}
 return ys[k]+(x-a)*d;
}
