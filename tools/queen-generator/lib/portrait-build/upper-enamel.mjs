import {observedUpperCrownRuns,upperEnamelContinuationReach} from '../../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
/** Continue each observed tooth crown upward in its rigid oral chart.
 * The photographs stop at their source lip, which is not the animated lip's
 * occluder. Reuse each column's enamel colour/texture just below that cut.
 * The existing incisal edge is untouched; live lips alone reveal the result.
 * This is bounded texture continuation, not newly observed anatomy.
 */
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
export function completeUpperEnamel(bank,input,{removeContactSeam=false}={}){
 if(bank.version!==2)return {banks:input,changedPixels:0};
 const banks=input.slice();let offset=0,changedPixels=0;
 for(const anchor of bank.anchors){
  const node=anchor.nodes.findIndex(n=>n.width===0&&n.opening===1);
  if(node<0||!anchor.oralPartition){offset+=anchor.nodes.length;continue;}
  const layer=offset+node,src=input[layer];
  if(!(src instanceof Uint8Array)||src.length!==256*256*4)throw new RangeError('Invalid upper enamel material');
  const end=Math.min(255,128+Math.floor((anchor.oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127));
  const {roots,runs}=observedUpperCrownRuns(src,end);
  const out=src.slice(),reach=upperEnamelContinuationReach(bank);
  for(let x=1;x<255;x++){
   const root=roots[x];if(root<0||(roots[x-1]<0&&roots[x+1]<0))continue;
   const blend=Math.min(3,runs[x]-2);
   for(let y=Math.max(128,root-reach);y<root+blend;y++){
    const distance=root-y;
    const coverage=(1-smooth(reach-3,reach,distance))*(1-smooth(root-1,root+blend,y));
    if(coverage<=0)continue;
    // Start below the old photographed lip-contact shadow. Continue that
    // local enamel shade, then blend back within the first few crown texels;
    // otherwise the original occlusion would remain as a dark seam.
    const donorY=root+Math.min(runs[x]-1,blend+1+Math.max(0,distance)*.12);
    const y0=Math.floor(donorY),y1=Math.min(root+runs[x]-1,y0+1),fraction=donorY-y0;
    const d0=(y0*256+x)*4,d1=(y1*256+x)*4,k=(y*256+x)*4;
    for(let c=0;c<3;c++){
     const colour=src[d0+c]/src[d0+3]*(1-fraction)+src[d1+c]/src[d1+3]*fraction;
     out[k+c]=Math.round(src[k+c]*(1-coverage)+colour*255*coverage);
    }
    out[k+3]=Math.round(src[k+3]*(1-coverage)+255*coverage);
    if(out[k]!==src[k]||out[k+1]!==src[k+1]||out[k+2]!==src[k+2]||out[k+3]!==src[k+3])changedPixels++;
   }
  }
  if(removeContactSeam){
   // The source lip shadow can extend past the three-texel continuation
   // blend. Lift only a local intensity valley at that old contact, using
   // the same column's enamel above and below it. Preserve the continued
   // crown, specular highlights, incisal edge, alpha and interdental gaps.
   for(let x=1;x<255;x++){
    const root=roots[x],run=runs[x];
    if(root<130||run<8||(roots[x-1]<0&&roots[x+1]<0))continue;
    // One extra texel at each shoulder softens the remaining low-contrast
    // fringe without reaching the incisal edge or leaving the oral band.
    const first=Math.max(128,root-3),last=root+Math.min(8,run-3);
    const a=(first*256+x)*4,b=(last*256+x)*4;
    if(out[a+3]<210||out[b+3]<210)continue;
    for(let y=first+1;y<last;y++){
     const k=(y*256+x)*4,alpha=out[k+3];if(alpha<210)continue;
     const t=(y-first)/(last-first),target=[0,1,2].map(c=>(out[a+c]/out[a+3]*(1-t)+out[b+c]/out[b+3]*t)*alpha);
     const deficit=.2126*(target[0]-out[k])+.7152*(target[1]-out[k+1])+.0722*(target[2]-out[k+2]);
     const gain=smooth(1,5,deficit);if(gain<=0)continue;
     let changed=false;
     for(let c=0;c<3;c++){const value=Math.round(out[k+c]*(1-gain)+target[c]*gain);changed ||= value!==out[k+c];out[k+c]=value;}
     if(changed)changedPixels++;
    }
   }
  }
  banks[layer]=out;offset+=anchor.nodes.length;
 }
 if(removeContactSeam){
  // Count distinct changed pixels across both passes, including their overlap.
  changedPixels=0;
  for(let i=0;i<banks.length;i++)if(banks[i]!==input[i])for(let k=0;k<banks[i].length;k+=4){
   if([0,1,2,3].some(c=>banks[i][k+c]!==input[i][k+c]))changedPixels++;
  }
 }
 return {banks,changedPixels};
}
