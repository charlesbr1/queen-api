
/** Within one adaptive fit, source values and error units never change.
 * Inserting a knot changes only nearby PCHIP intervals. Reuse an interval's
 * checked maximum only when its Float32 coefficients AND probe range match.
 * Strict > comparisons retain the original first-worst-probe tie break. */
export function prepareApertureFitError(probes,probeValues,nativeScale,positiveGap,errorBudget){
 const cache=new Map();
 return ribbon=>{
  if(ribbon?.kind!=='common-mean-positive-gap-aperture-v1'||!Object.isFrozen(ribbon)||!Object.isFrozen(ribbon.x))throw new RangeError('Immutable compiled aperture ribbon required');
  const violations=[];let start=0,maximum=0,worst=0;
  for(let i=0;i<ribbon.count-1;i++){
   let end=start;const right=ribbon.x[i+1];
   while(end<probes.length&&(i===ribbon.count-2||probes[end]<right))end++;
   const key=ribbon.x[i],signature=[right,ribbon.apertureScale,ribbon.centreShift,...ribbon.meanBezier[i],...ribbon.gapBezier[i]],prior=cache.get(key);
   let entry=prior;
   if(!prior||prior.start!==start||prior.end!==end||!signature.every((v,k)=>Object.is(v,prior.signature[k]))){
    entry={start,end,signature,maximum:0,worst:0};
    // The probe interval is already known. Hoist its immutable Float32
    // coefficients instead of repacking the entire ribbon and searching the
    // same interval again for every probe. Keep the sampler operation order.
    const leftX=ribbon.x[i],h=right-leftX,m=ribbon.meanBezier[i],g=ribbon.gapBezier[i];
    const m0=m[0],m1=m[1],m2=m[2],m3=m[3],g0=g[0],g1=g[1],g2=g[2],g3=g[3],scale=ribbon.apertureScale,shift=ribbon.centreShift;
    for(let j=start;j<end;j++){
     const x=probes[j];
     if(!Number.isFinite(x)||x<leftX||x>right)throw new RangeError('Mobile Float32 domain lost a native fit probe');
     const left=x-leftX,distance=right-x,t=left<=distance?left/h:1-distance/h,s=1-t;
     if(!(t>=0&&t<=1))throw new RangeError('Invalid aperture convex parameter');
     const a=s*m0+t*m1,b=s*m1+t*m2,c=s*m2+t*m3,d=s*g0+t*g1,e=s*g1+t*g2,f=s*g2+t*g3;
     const u=Math.min(1,Math.abs(x)/.5),weight=1-u*u*(3-2*u);
     const mean=s*(s*a+t*b)+t*(s*b+t*c)+shift*weight,gap=scale*(s*(s*d+t*e)+t*(s*e+t*f)),upper=mean-.5*gap,lower=mean+.5*gap;
     if(!Number.isFinite(mean)||!Number.isFinite(gap)||!Number.isFinite(upper)||!Number.isFinite(lower)||gap<0||upper>lower)throw new RangeError('Aperture ribbon produced invalid bounds');
     const error=(Math.abs(mean-probeValues[2*j])+.5*Math.abs(gap-positiveGap*probeValues[2*j+1]))*nativeScale;
     if(error>entry.maximum){entry.maximum=error;entry.worst=x;}
    }
    cache.set(key,entry);
   }
   if(entry.maximum>maximum){maximum=entry.maximum;worst=entry.worst;}
   if(errorBudget!==undefined&&entry.maximum>errorBudget)violations.push({maximum:entry.maximum,worst:entry.worst});
   start=end;
  }
  return {maximum,worst,...(errorBudget===undefined?{}:{violations})};
 };
}
