const finite=Number.isFinite;
const need=(value,message)=>{if(!value)throw new RangeError(message);};
const point=value=>Array.isArray(value)&&value.length===2&&value.every(finite);

function solve(matrix,vector){
 const rows=matrix.map((r,i)=>[...r,vector[i]]);
 for(let k=0;k<3;k++){
  let pivot=k;for(let i=k+1;i<3;i++)if(Math.abs(rows[i][k])>Math.abs(rows[pivot][k]))pivot=i;
  [rows[k],rows[pivot]]=[rows[pivot],rows[k]];
  const divisor=rows[k][k];need(finite(divisor)&&divisor!==0,'Singular observed upper-arcade profile');
  for(let i=k;i<4;i++)rows[k][i]/=divisor;
  for(let j=0;j<3;j++){if(j===k)continue;const factor=rows[j][k];for(let i=k;i<4;i++)rows[j][i]-=factor*rows[k][i];}
 }
 return rows.map(r=>r[3]);
}

/** A global approximation to the observed projected arch, not a rigid 3D fit.
 * The intercept describes fitting error only: the existing maxillary datum
 * must not move. No vertex receives its own deformation coefficient. */
export function fitUpperArcadeProfile(boundary,datum,{width=null}={}){
 need(Array.isArray(boundary)&&boundary.length>=2&&boundary.length<=128&&boundary.every(point),'Observed upper-arcade boundary required');
 need(boundary.every((p,i)=>!i||p[0]>boundary[i-1][0])&&point(datum),'Ordered upper-arcade boundary and finite datum required');
 need(width===null||(finite(width)&&width>0),'Observed upper-arcade width must be positive');
 const start=boundary[0][0],end=boundary.at(-1)[0],matrix=Array.from({length:3},()=>[0,0,0]),vector=[0,0,0],samples=[];
 let segment=0;
 for(let i=0;i<=256;i++){
  // Preserve the two exact endpoints; reconstructing end with arithmetic can
  // put a final query one ULP outside its measured photographic domain.
  const x=i===0?start:i===256?end:start+(end-start)*i/256;
  while(segment<boundary.length-2&&x>boundary[segment+1][0])segment++;
  const a=boundary[segment],b=boundary[segment+1],t=(x-a[0])/(b[0]-a[0]);
  const u=x-datum[0],v=a[1]+t*(b[1]-a[1])-datum[1],row=[1,u,u*u];
  samples.push([u,v]);for(let j=0;j<3;j++){vector[j]+=row[j]*v;for(let k=0;k<3;k++)matrix[j][k]+=row[j]*row[k];}
 }
 const [offset,slope,curvature]=solve(matrix,vector),errors=samples.map(([u,v])=>offset+slope*u+curvature*u*u-v);
 need([offset,slope,curvature,...errors].every(finite),'Nonfinite observed upper-arcade profile');
 return {datum:datum.slice(),domain:[start,end],slope,curvature,width,fit:{offset,rms:Math.sqrt(errors.reduce((sum,e)=>sum+e*e,0)/errors.length),max:Math.max(...errors.map(Math.abs)),samples:samples.length}};
}

/** The field exists independently of the finite source texture domains.
 * Visibility remains a separate native-alpha/bounds decision. In particular,
 * another source ending cannot switch this source back to its old transform.
 * Optional width is ONE affine scale of the entire photograph. */
export function blendUpperArcadeProjections(contributions){
 need(Array.isArray(contributions)&&contributions.length>=1&&contributions.length<=3,'One to three upper-arcade contributions required');
 let sum=0;
 for(const c of contributions){
  need(finite(c.weight)&&c.weight>=0&&point(c.shift)&&point(c.profile?.datum)&&[c.profile.slope,c.profile.curvature].every(finite),'Finite upper-arcade contribution required');
  need(c.profile.width===null||(finite(c.profile.width)&&c.profile.width>0),'Finite observed upper-arcade width required');sum+=c.weight;
 }
 need(Math.abs(sum-1)<=8*Number.EPSILON*contributions.length,'Upper-arcade weights must already sum to one');
 const widths=contributions.map(c=>c.profile.width!==null);
 need(widths.every(v=>v===widths[0]),'Partial upper-arcade width calibration is not permitted');
 const targetWidth=widths[0]?contributions.reduce((total,c)=>total+c.weight*c.profile.width,0):null;
 const scales=contributions.map(c=>targetWidth===null?1:targetWidth/c.profile.width);
 const projected=contributions.map((c,i)=>[c.profile.slope/scales[i],c.profile.curvature/(scales[i]*scales[i])]);
 const target=contributions.length===1?projected[0]:[0,1].map(k=>contributions.reduce((total,c,i)=>total+c.weight*projected[i][k],0));
 return contributions.map((c,i)=>{
  const scale=scales[i],field={sourceDatum:c.profile.datum.slice(),targetDatum:c.profile.datum.map((v,k)=>v+c.shift[k]),shift:c.shift.slice(),scaleX:scale,deltaSlope:target[0]-projected[i][0],deltaCurvature:target[1]-projected[i][1]};
  need(scale>0&&[scale,field.deltaSlope,field.deltaCurvature,...field.targetDatum].every(finite),'Upper-arcade projection is not invertible');
  return field;
 });
}

/** Apply this same forward map to all five observed F-contact points. Their
 * ordering is preserved; equal sample indices do not claim dental homology. */
export function projectUpperArcadePoint(field,p){
 need(point(p),'Finite upper-arcade point required');
 const x=field.targetDatum[0]+field.scaleX*(p[0]-field.sourceDatum[0]),u=x-field.targetDatum[0];
 return [x,p[1]+field.shift[1]+u*(field.deltaSlope+u*field.deltaCurvature)];
}

export function unprojectUpperArcadePoint(field,p){
 need(point(p),'Finite upper-arcade point required');const u=p[0]-field.targetDatum[0];
 return [field.sourceDatum[0]+u/field.scaleX,p[1]-field.shift[1]-u*(field.deltaSlope+u*field.deltaCurvature)];
}
