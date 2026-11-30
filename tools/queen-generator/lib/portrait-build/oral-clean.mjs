/** Remove the photographed vermilion fringe from the rigid upper oral chart.
 * The animated lip already owns that surface. Work before angle blending so
 * one photograph's lip cannot be cross-faded across another one's enamel.
 * Only an edge-connected red fringe is eligible: enamel, dark cavity, lower
 * material, and both animated lip bands remain byte-identical.
 */
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
export function cleanUpperOralRims(bank,input){
 if(bank.version!==2)return {banks:input,changedPixels:0};
 let changedPixels=0;const banks=input.slice();let offset=0;
 for(const anchor of bank.anchors){
  const node=anchor.nodes.findIndex(n=>n.width===0&&n.opening===1);
  if(node<0||!anchor.oralPartition){offset+=anchor.nodes.length;continue;}
  const layer=offset+node,source=input[layer];
  if(!(source instanceof Uint8Array)||source.length!==256*256*4)throw new RangeError('Invalid upper oral material');
  const out=source.slice(),end=Math.min(255,128+Math.floor((anchor.oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127));
  for(let x=0;x<256;x++){
   let start=-1;
   for(let y=128;y<=end;y++)if(source[(y*256+x)*4+3]>8){start=y;break;}
   if(start<0)continue;
   for(let y=start;y<=Math.min(end,start+12);y++){
    const k=(y*256+x)*4,a=source[k+3];if(a<=8)break;
    const r=source[k]/a,g=source[k+1]/a,b=source[k+2]/a;
    const red=smooth(.16,.28,(r-g)/Math.max(r,.001))*smooth(.18,.30,(r-b)/Math.max(r,.001));
    // Stop at enamel or the dark mouth. Never search deeper after that.
    if(red<.05||r<.10)break;
    const remove=red*smooth(.10,.20,r);
    if(remove<=0)break;
    for(let c=0;c<4;c++)out[k+c]=Math.round(source[k+c]*(1-remove));
    if(out[k+3]!==a)changedPixels++;
   }
  }
  banks[layer]=out;offset+=anchor.nodes.length;
 }
 return {banks,changedPixels};
}
