import {createHash} from 'node:crypto';
import {observedUpperCrownRuns} from '../../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
/** Explicitly authorized local symmetry, bound to one measured photograph and
 * exact prepared source. Preserve the central crowns and mirror only the
 * deficient image-right row, about the photographed dental contact axis. */
export function applyUpperDentalSymmetry(bank,input,observed,recipe){
 if(recipe==null)return {banks:input,diagnostics:null};
 if(recipe.kind!=='observed-upper-dental-symmetry-v1'||recipe.sourceRgbSha256!==bank.anchors[0].nodes[5].sourceRgbSha256||recipe.preparedSourceSha256!==sha(input[5]))throw Error('Unbound dental symmetry source');
 const {axisColumn:axis,firstTargetColumn:first,lastTargetColumn:last}=recipe;
 if(![axis,first,last].every(Number.isInteger)||axis<1||axis>254||first<=axis||last<=first||last>254||2*axis-last<1)throw Error('Invalid local dental symmetry bounds');
 const end=Math.min(255,128+Math.floor((bank.anchors[0].oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127)),{roots,runs}=observedUpperCrownRuns(observed,end);
 const components=[];for(let x=1;x<255;x++)if(roots[x]>=0){const first=x;while(x+1<255&&roots[x+1]>=0)x++;components.push({first,last:x,width:x-first+1,totalRuns:Array.from(runs.slice(first,x+1)).reduce((a,b)=>a+b,0)});}
 const central=components.filter(c=>c.width>=12).sort((a,b)=>b.totalRuns-a.totalRuns).slice(0,2).sort((a,b)=>a.first-b.first);
 if(central.length!==2||central[1].first-central[0].last>3||(central[0].last+central[1].first)/2!==axis||first<central[1].last-1)throw Error('Symmetry axis does not match photographed central incisor contact');
 const src=input[5],out=src.slice();let changedPixels=0;
 for(let x=first;x<=last;x++)for(let y=128;y<=end;y++){
  const k=(y*256+x)*4,d=(y*256+2*axis-x)*4,t=Math.min(1,(x-first+.5)/3),gain=t*t*(3-2*t);
  for(let c=0;c<4;c++)out[k+c]=Math.round(src[k+c]*(1-gain)+src[d+c]*gain);
  if([0,1,2,3].some(c=>out[k+c]!==src[k+c]))changedPixels++;
 }
 const banks=input.slice();banks[5]=out;return {banks,diagnostics:{axisColumn:axis,centralObservedComponents:central,targetColumns:[first,last],sourceColumns:[2*axis-last,2*axis-first],oralRows:[128,end],centralColumnsThrough:first-1,changedPixels,sourceRgbSha256:recipe.sourceRgbSha256,preparedSourceSha256:recipe.preparedSourceSha256,coronalExtrapolation:false,approximation:recipe.approximation}};
}
