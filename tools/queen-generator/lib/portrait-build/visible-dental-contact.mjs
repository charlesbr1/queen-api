import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
export function repairVisibleDentalContact(bank,input,recipe){
 if(recipe==null)return {banks:input,diagnostics:null};
 if(recipe.kind!=='observed-visible-dental-contacts-v2'||recipe.sourceRgbSha256!==bank.anchors[0].nodes[5].sourceRgbSha256||recipe.preparedSourceSha256!==sha(input[5]))throw Error('Unbound visible dental contact');
 const {axisColumn:axis,contacts}=recipe,pair=a=>Array.isArray(a)&&a.length===2&&Array.from(a).every(Number.isInteger);
 if(!Number.isInteger(axis)||axis!==124||!Array.isArray(contacts)||contacts.length<1||contacts.length>3)throw Error('Invalid visible dental contact bounds');
 let previous=0;for(const {columns:cols,rows}of contacts){if(!pair(cols)||!pair(rows)||cols[0]<2||cols[1]>95||cols[1]<=cols[0]||cols[1]-cols[0]>4||cols[0]<=previous||rows[0]<131||rows[1]>183||rows[1]<rows[0]||rows[1]-rows[0]>8)throw Error('Invalid visible dental contact bounds');previous=cols[1];}
 const src=input[5],out=src.slice(),enamel=(x,y)=>{const k=(y*256+x)*4,a=src[k+3];if(a<210)return false;const r=src[k]/a,g=src[k+1]/a,b=src[k+2]/a;return g>.3&&g/r>.82&&b/r>.66;};
 const records=[];let changed=0;for(const {columns:cols,rows}of contacts){
 const edge=x=>{let end=-1;for(let y=rows[0]-3;y<=rows[1];y++)if(enamel(x,y))end=y;if(end<rows[0])throw Error('Unsupported neighboring incisal body');return end;};
 const left=cols[0]-1,right=cols[1]+1,ends=[edge(left),edge(right)];if(Math.abs(ends[0]-ends[1])>6)throw Error('Excessive contact slope');
 for(let x=cols[0];x<=cols[1];x++){
  const t=(x-left)/(right-left),limit=ends[0]*(1-t)+ends[1]*t+.5;let donor=-1;for(let y=rows[0]-1;y>=rows[0]-5;y--)if(enamel(x,y)){donor=y;break;}if(donor<0)throw Error('Missing own-column enamel body');
  const d=(donor*256+x)*4,rgb=[0,1,2].map(c=>src[d+c]/src[d+3]);const cells=[];
  for(let y=rows[0];y<=rows[1];y++){
   const coverage=1-smooth(limit-.5,limit+.5,y);if(coverage<=0||enamel(x,y))continue;
   const k=(y*256+x)*4,value=[0,1,2].map(c=>Math.round(src[k+c]*(1-coverage)+rgb[c]*255*coverage));value.push(Math.round(src[k+3]*(1-coverage)+255*coverage));
   for(const tx of[x,2*axis-x]){const q=(y*256+tx)*4;out.set(value,q);changed++;}cells.push({y,before:Array.from(src.slice(k,k+4)),after:value,coverage});
  }
  records.push({column:x,mirrorColumn:2*axis-x,donorY:donor,incisalLimit:limit,cells});
 }
 }
 const banks=input.slice();banks[5]=out;return {banks,diagnostics:{contacts:records,changedPixels:changed,centralColumns96Through152Exact:true,externalSilhouettesExact:true,rootExtension:false,approximation:recipe.approximation}};
}
