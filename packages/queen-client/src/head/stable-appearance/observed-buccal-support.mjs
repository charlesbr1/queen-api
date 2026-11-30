/** Acquired soft buccal material uses ordered positive-aperture coordinates.
 * Dental plates are independent. Neither their attachment nor photo alpha is
 * modified by this map; semantic coverage belongs to reviewed native regions. */
export const MAX_BUCCAL_BOUNDARY_POINTS=33;
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=4);
export function buccalBoundaryY(points,x){
 need(Number.isFinite(x)&&x>=points[0][0]&&x<=points.at(-1)[0],'Buccal query leaves acquired boundary');
 let i=0;while(i<points.length-2&&x>points[i+1][0])i++;
 const t=(x-points[i][0])/(points[i+1][0]-points[i][0]);return points[i][1]*(1-t)+points[i+1][1]*t;
}
export function validateBuccalBoundary(boundary){
 need(boundary&&Object.keys(boundary).length===2&&['upper','lower'].every(k=>Object.hasOwn(boundary,k)),'Explicit upper and lower soft-source boundaries required');
 for(const p of Object.values(boundary))need(Array.isArray(p)&&p.length>=3&&p.length<=MAX_BUCCAL_BOUNDARY_POINTS&&p.every((v,i)=>point(v)&&(!i||v[0]>p[i-1][0])),'Ordered bounded acquired buccal boundary required');
 const {upper,lower}=boundary;
 need(upper[0].every((v,i)=>v===lower[0][i])&&upper.at(-1).every((v,i)=>v===lower.at(-1)[i]),'Shared acquired commissures required');
 const xs=[...new Set([...upper,...lower].map(p=>p[0]))].sort((a,b)=>a-b);
 for(const x of xs.slice(1,-1))need(buccalBoundaryY(lower,x)>buccalBoundaryY(upper,x),'Acquired soft-source aperture crosses or closes internally');
 return boundary;
}
/** Piecewise affine source curves have positive gap throughout each common
 * knot interval. Composing with any ordered, positive live ribbon therefore
 * preserves orientation: J=(sourceSpan/liveSpan)*(sourceGap/liveGap)>0. */
export function buccalSourcePoint(boundary,u,v){
 need([u,v].every(Number.isFinite),'Finite positive-aperture coordinates required');
 if(u<=0||u>=1||v<0||v>1)return null;
 const {upper,lower}=boundary,x=upper[0][0]+u*(upper.at(-1)[0]-upper[0][0]);
 const a=buccalBoundaryY(upper,x),b=buccalBoundaryY(lower,x);
 return[x,a*(1-v)+b*v];
}
export function buccalLiveCoordinate({left,right,mean,gap},x,y){
 need([left,right,mean,gap,x,y].every(Number.isFinite)&&right>left&&gap>=0,'Ordered live buccal domain and physical nonnegative gap required');
 if(x<=left||x>=right||gap===0)return null;
 const u=(x-left)/(right-left),v=(y-mean)/gap+.5;
 return v>=0&&v<=1?[u,v]:null;
}
