import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
/** Explicitly bound approximation of one small terminal crown at each end.
 * Source dimensions are transported at unit scale; acquired crowns remain exact. */
export function applyUpperDentalTerminals(bank,input,recipe){
 if(recipe==null)return {banks:input,diagnostics:null};
 const {axisColumn:axis,leftTargetColumns:target,leftDonorColumns:donor,oralRows:rows}=recipe;
 if(recipe.kind!=='observed-upper-terminal-crowns-v1'||recipe.sourceRgbSha256!==bank.anchors[0].nodes[5].sourceRgbSha256||recipe.preparedSourceSha256!==sha(input[5]))throw Error('Unbound terminal dental source');
 const pair=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isInteger);
 if(!Number.isInteger(axis)||axis!==124||!pair(target)||!pair(donor)||!pair(rows)||target[0]<1||target[1]<target[0]||target[1]>254||donor[0]<1||donor[1]<donor[0]||donor[1]>254||rows[0]<128||rows[1]<rows[0]||rows[1]>183||rows[0]!==128||target[1]-target[0]!==donor[1]-donor[0]||target[1]>=donor[0]||donor[1]>=94||2*axis-target[1]<1||2*axis-target[0]>254||target[1]-target[0]>8)throw Error('Invalid proportional terminal crown bounds');
 const src=input[5],out=src.slice();let changedPixels=0,coveragePixels=0;
 for(let x=target[0];x<=target[1];x++)for(let y=rows[0];y<=rows[1];y++){
  const dx=donor[0]+x-target[0],d=(y*256+dx)*4,a=src[d+3];if(a<16)continue;
  const [r,g,b]=[0,1,2].map(c=>src[d+c]/a);
  const enamel=a/255*smooth(.18,.30,g)*smooth(.71,.82,g/Math.max(r,.001))*smooth(.52,.66,b/Math.max(r,.001));
  // C1 silhouette falloff only at the far end; no full-height interior slit.
  const gain=enamel*smooth(0,1.8,x-target[0]+.5);if(gain<=0)continue;coveragePixels++;
  for(const tx of [x,2*axis-x]){const k=(y*256+tx)*4;for(let c=0;c<3;c++)out[k+c]=Math.round(src[k+c]*(1-gain)+src[d+c]*.88*gain);out[k+3]=Math.round(src[k+3]*(1-gain)+a*gain);if([0,1,2,3].some(c=>out[k+c]!==src[k+c]))changedPixels++;}
 }
 const banks=input.slice();banks[5]=out;return {banks,diagnostics:{sourceRgbSha256:recipe.sourceRgbSha256,preparedSourceSha256:recipe.preparedSourceSha256,axisColumn:axis,targetColumns:[target,[2*axis-target[1],2*axis-target[0]]],donorColumns:donor,oralRows:rows,unitScale:true,verticalExtension:false,existingRowColumns:[target[1]+1,2*axis-target[1]-1],existingRowExact:true,coveragePixels,changedPixels,approximation:recipe.approximation}};
}
