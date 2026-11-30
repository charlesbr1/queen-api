import {observedUpperCrownRuns,isObservedUpperEnamel,upperEnamelContinuationReach} from '../../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
/** Continue observed short interdental material only above the source photo.
 * Reliable six-row crowns on both sides bound a short interior interval.
 * Each missing column must itself contain at least two adjacent enamel texels
 * within their shared observed height. Its own shade is continued, never a
 * neighbour's white stripe. Actual crown bodies and incisal gaps are untouched.
 */
export function continueObservedContacts(bank,observed,prepared,span){
 if(![observed,prepared].every(a=>a instanceof Uint8Array&&a.length===256*256*4))throw new TypeError('Expected premultiplied oral materials');
 if(!Array.isArray(span)||span.length!==2||!span.every(Number.isInteger)||span[0]<1||span[1]>254||span[0]>=span[1])throw new RangeError('Invalid observed dental span');
 const end=Math.min(255,128+Math.floor((bank.anchors[0].oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127));
 const {roots,runs}=observedUpperCrownRuns(observed,end),out=prepared.slice(),reach=upperEnamelContinuationReach(bank),contacts=[];
 const enamel=(x,y)=>isObservedUpperEnamel(observed,x,y);
 for(let x=span[0]+1;x<span[1];x++)if(roots[x]<0){
  const first=x;while(x+1<span[1]&&roots[x+1]<0)x++;const last=x,left=first-1,right=last+1;
  if(roots[left]<0||roots[right]<0)continue;
  const photoFirst=Math.max(roots[left],roots[right]),photoLast=Math.min(roots[left]+runs[left]-1,roots[right]+runs[right]-1),limit=Math.min(roots[left],roots[right]);
  // A gap cannot be wider than the shared photographic evidence supporting it.
  if(last-first+1>photoLast-photoFirst+1)continue;
  const donors=[];
  for(let xx=first;xx<=last;xx++){
   let chosen=null;
   for(let y=photoFirst;y<photoLast;y++)if(enamel(xx,y)&&enamel(xx,y+1)){
    const a=(y*256+xx)*4,b=((y+1)*256+xx)*4;
    // Average two directly adjacent source texels; premultiplied support
    // weights their original straight colour without importing alpha edges.
    const alpha=observed[a+3]+observed[b+3];chosen={x:xx,y,rgb:[0,1,2].map(c=>(observed[a+c]+observed[b+c])/alpha)};break;
   }
   if(!chosen)break;donors.push(chosen);
  }
  if(donors.length!==last-first+1){contacts.push({first,last,applied:false,reason:'insufficient-own-column-enamel'});continue;}
  let changedPixels=0;
  for(const donor of donors)for(let y=Math.max(128,limit-reach);y<limit;y++){
   const k=(y*256+donor.x)*4,a=prepared[k+3]/255;
   const support=Math.min(prepared[(y*256+left)*4+3],prepared[(y*256+right)*4+3])/255;
   const coverage=support*(1-smooth(reach-3,reach,limit-y)),added=(1-a)*coverage;
   if(added<=0)continue;
   for(let c=0;c<3;c++)out[k+c]=Math.round(prepared[k+c]+donor.rgb[c]*255*added);
   out[k+3]=Math.round(prepared[k+3]+255*added);
   if([0,1,2,3].some(c=>out[k+c]!==prepared[k+c]))changedPixels++;
  }
  contacts.push({first,last,applied:true,limit,photoFirst,photoLast,donors,changedPixels});
 }
 return {pixels:out,contacts};
}
