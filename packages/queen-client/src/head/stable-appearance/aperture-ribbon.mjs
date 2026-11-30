import {pchipSlopes} from './mouth-bank-lower-lip.mjs';

const finite=v=>typeof v==='number'&&Number.isFinite(v);
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const f32=v=>{const n=Math.fround(v);need(finite(n),'Aperture ribbon Float32 overflow');return n;};
export const APERTURE_RIBBON_MAX_KNOTS=33;

function coefficients(x,y){
 const slopes=pchipSlopes(x,y);
 return x.slice(0,-1).map((v,i)=>{
  const h=x[i+1]-v;
  return [y[i],y[i]+h*slopes[i]/3,y[i+1]-h*slopes[i+1]/3,y[i+1]].map(f32);
 });
}

/** One mean and one nonnegative gap, with a shared abscissa. This is a new
 * geometric representation, not a bit-exact recoding of two old PCHIP arcs.
 * Callers retain their original closed and purely frontal routes. Native
 * anatomical boundaries and their evidence are supplied by the portrait.
 * The compiler neither measures a lip nor changes photographic support. */
export function compileApertureRibbon({x,mean,gap,apertureScale=1,centreShift=0}){
 need([x,mean,gap].every(Array.isArray)&&x.length>=3&&x.length<=APERTURE_RIBBON_MAX_KNOTS&&mean.length===x.length&&gap.length===x.length,'Aperture ribbon knot budget differs');
 need([...x,...mean,...gap,apertureScale,centreShift].every(finite)&&apertureScale>=0&&gap.every(v=>v>=0),'Finite nonnegative aperture ribbon required');
 need(x[0]<0&&x.at(-1)>0&&x.every((v,i)=>Math.abs(v)<=4&&(!i||v>x[i-1])),'Ordered aperture ribbon domain required');
 need(gap[0]===0&&gap.at(-1)===0,'Shared aperture commissures required');
 const uploadX=x.map(f32);need(uploadX.every((v,i)=>!i||v>uploadX[i-1]),'Aperture ribbon Float32 domain collapsed');
 const meanBezier=coefficients(uploadX,mean),gapBezier=coefficients(uploadX,gap),scale=f32(apertureScale),shift=f32(centreShift);
 // Inspect each stored coefficient once. Repeated flatten/map copies in
 // every adaptive fit added work without contributing a different check.
 let maximumMean=-Infinity,maximumGap=-Infinity,positiveHull=false;
 for(let i=0;i<meanBezier.length;i++)for(let k=0;k<4;k++){
  const g=gapBezier[i][k];need(g>=0,'Aperture ribbon Bernstein gap hull is negative');
  maximumMean=Math.max(maximumMean,Math.abs(meanBezier[i][k]));maximumGap=Math.max(maximumGap,g);positiveHull ||= g>0;
 }
 const sourcePositive=gap.some(v=>v>0)&&apertureScale>0;
 need(!sourcePositive||(scale>0&&positiveHull),'Positive aperture underflows Float32');
 // Keep the original Float32 multiply/add envelope and bounds.
 const gapBound=f32(scale*maximumGap),meanBound=f32(maximumMean+Math.abs(shift));
 need(!sourcePositive||gapBound>0,'Positive aperture product underflows Float32');
 need(finite(f32(meanBound+f32(.5*gapBound)))&&meanBound+.5*gapBound<=4,'Aperture ribbon exceeds bounded mouth chart');
 return Object.freeze({kind:'common-mean-positive-gap-aperture-v1',count:uploadX.length,x:Object.freeze(uploadX),meanBezier:Object.freeze(meanBezier.map(Object.freeze)),gapBezier:Object.freeze(gapBezier.map(Object.freeze)),apertureScale:scale,centreShift:shift,positive:sourcePositive,gapBound,meanBound});
}

function bezier(v,t,f){const s=f(1-t),mix=(a,b)=>f(f(s*a)+f(t*b)),a=mix(v[0],v[1]),b=mix(v[1],v[2]),c=mix(v[2],v[3]);return mix(mix(a,b),mix(b,c));}

// Native sampling is the hot path: use the identical double-precision
// operation order without allocating identity/mix closures for every probe.
// The literal Float32 shader oracle below remains separate.
function bezierDouble(v,t){const s=1-t,a=s*v[0]+t*v[1],b=s*v[1]+t*v[2],c=s*v[2]+t*v[3];return s*(s*a+t*b)+t*(s*b+t*c);}
function apertureRibbonDoubleAt(r,q,interval,out){
 if(q<r.x[0]||q>r.x.at(-1))return out?false:{inside:false};
 let i=interval??0;if(interval===undefined)while(i<r.count-2&&q>=r.x[i+1])i++;
 const left=q-r.x[i],right=r.x[i+1]-q,h=r.x[i+1]-r.x[i];
 const t=left<=right?left/h:1-right/h;need(t>=0&&t<=1,'Invalid aperture convex parameter');
 const a=Math.min(1,Math.abs(q)/.5),weight=1-a*a*(3-2*a);
 const mean=bezierDouble(r.meanBezier[i],t)+r.centreShift*weight,gap=r.apertureScale*bezierDouble(r.gapBezier[i],t),upper=mean-.5*gap,lower=mean+.5*gap;
 need(finite(mean)&&finite(gap)&&finite(upper)&&finite(lower)&&gap>=0&&upper<=lower,'Aperture ribbon produced invalid bounds');
 if(out){out[0]=mean;out[1]=gap;return true;}
 return {inside:true,mean,gap,upper,lower,edgeDifferenceResolved:gap===0||lower>upper};
}

/** Adaptive fitting scans ordered probes repeatedly. Retain only the search
 * cursor, never a sampled value: the arithmetic and every error probe remain
 * identical, including a backwards query or the exact right endpoint. */
const preparedRibbons=new WeakMap();
export function prepareApertureRibbonSampler(r){
 need(r?.kind==='common-mean-positive-gap-aperture-v1'&&Object.isFrozen(r)&&Object.isFrozen(r.x),'Immutable compiled aperture ribbon required');
 // Frozen JS arrays require generic element access in the native probe loop.
 // Keep a private, exact Float64 snapshot; callers still receive frozen data.
 let packed=preparedRibbons.get(r);
 if(!packed){packed={x:Float64Array.from(r.x),mean:new Float64Array((r.count-1)*4),gap:new Float64Array((r.count-1)*4)};for(let i=0;i<r.count-1;i++)for(let k=0;k<4;k++){packed.mean[i*4+k]=r.meanBezier[i][k];packed.gap[i*4+k]=r.gapBezier[i][k];}preparedRibbons.set(r,packed);}
 const {x:xs,mean:means,gap:gaps}=packed,count=r.count,scale=r.apertureScale,shift=r.centreShift;
 let interval=0;
 const into=(x,out)=>{
  need(finite(x),'Compiled aperture ribbon and finite query required');
  if(x<xs[0]||x>xs[count-1])return false;
  if(x<xs[interval])interval=0;
  while(interval<count-2&&x>=xs[interval+1])interval++;
  const left=x-xs[interval],right=xs[interval+1]-x,h=xs[interval+1]-xs[interval],t=left<=right?left/h:1-right/h;
  need(t>=0&&t<=1,'Invalid aperture convex parameter');
  const s=1-t,k=interval*4,a=s*means[k]+t*means[k+1],b=s*means[k+1]+t*means[k+2],c=s*means[k+2]+t*means[k+3];
  const d=s*gaps[k]+t*gaps[k+1],e=s*gaps[k+1]+t*gaps[k+2],f=s*gaps[k+2]+t*gaps[k+3],u=Math.min(1,Math.abs(x)/.5),weight=1-u*u*(3-2*u);
  const mean=s*(s*a+t*b)+t*(s*b+t*c)+shift*weight,gap=scale*(s*(s*d+t*e)+t*(s*e+t*f)),upper=mean-.5*gap,lower=mean+.5*gap;
  need(finite(mean)&&finite(gap)&&finite(upper)&&finite(lower)&&gap>=0&&upper<=lower,'Aperture ribbon produced invalid bounds');
  out[0]=mean;out[1]=gap;return true;
 };
 const scratch=[0,0],sample=x=>{
  if(!into(x,scratch))return {inside:false};
  const [mean,gap]=scratch,upper=mean-.5*gap,lower=mean+.5*gap;return {inside:true,mean,gap,upper,lower,edgeDifferenceResolved:gap===0||lower>upper};
 };
 Object.defineProperty(sample,'into',{value:into});return sample;
}

/** Literal shader operation order is available for CPU diagnostics. A stored
 * positive gap remains explicit even when mean±gap/2 rounds to equal edges.
 * That is a precision limit, not a closed-contact state or a successful clamp. */
export function apertureRibbonAt(r,x,{float32=false}={}){
 need(r?.kind==='common-mean-positive-gap-aperture-v1'&&finite(x),'Compiled aperture ribbon and finite query required');
 if(!float32)return apertureRibbonDoubleAt(r,x);
 const f=f32,q=f(x);if(q<r.x[0]||q>r.x.at(-1))return {inside:false};
 let i=0;while(i<r.count-2&&q>=r.x[i+1])i++;
 const left=f(q-r.x[i]),right=f(r.x[i+1]-q),h=f(r.x[i+1]-r.x[i]);
 // Evaluate from the nearer endpoint. A GPU reciprocal approximation may
 // otherwise produce t>1 at the exact right endpoint, leaving the positive
 // Bernstein hull. This uses the same coordinates and interval, with no
 // clipping, gap epsilon or movement of the anatomical boundary.
 const t=left<=right?f(left/h):f(1-f(right/h));need(t>=0&&t<=1,'Invalid aperture convex parameter');
 const a=f(Math.min(1,f(Math.abs(q)/.5))),weight=f(1-f(f(a*a)*f(3-f(2*a))));
 const mean=f(bezier(r.meanBezier[i],t,f)+f(r.centreShift*weight)),gap=f(r.apertureScale*bezier(r.gapBezier[i],t,f)),upper=f(mean-f(.5*gap)),lower=f(mean+f(.5*gap));
 need([mean,gap,upper,lower].every(finite)&&gap>=0&&upper<=lower,'Aperture ribbon produced invalid bounds');
 return {inside:true,mean,gap,upper,lower,edgeDifferenceResolved:gap===0||lower>upper};
}

/** Used by both photographic mouth and native feature consumers. The caller
 * checks the strict domain before sampling and preserves its exact closed
 * route. Knot capacity is explicit so mobile uniform budgets remain bounded. */
export function apertureRibbonGlsl(capacity){
 need(Number.isInteger(capacity)&&capacity>=3&&capacity<=APERTURE_RIBBON_MAX_KNOTS,'Invalid aperture shader capacity');
 return `
uniform int apertureRibbonCount;
uniform float apertureRibbonX[${capacity}];
uniform vec4 apertureRibbonMean[${capacity-1}];
uniform vec4 apertureRibbonGap[${capacity-1}];
uniform float apertureRibbonScale;uniform float apertureRibbonShift;
float apertureRibbonBezier(vec4 v,float t){float s=1.-t;vec3 a=s*v.xyz+t*v.yzw;vec2 b=s*a.xy+t*a.yz;return s*b.x+t*b.y;}
bool apertureRibbonDomain(float x){return x>=apertureRibbonX[0]&&x<=apertureRibbonX[apertureRibbonCount-1];}
vec3 apertureRibbonSample(float x){int i=0;for(int k=1;k<${capacity-1};k++){if(k>=apertureRibbonCount-1)break;if(x>=apertureRibbonX[k])i=k;}float left=x-apertureRibbonX[i],right=apertureRibbonX[i+1]-x,h=apertureRibbonX[i+1]-apertureRibbonX[i];float t=left<=right?left/h:1.-right/h;float a=min(1.,abs(x)/.5);float weight=1.-a*a*(3.-2.*a);float m=apertureRibbonBezier(apertureRibbonMean[i],t)+apertureRibbonShift*weight;float g=apertureRibbonScale*apertureRibbonBezier(apertureRibbonGap[i],t);return vec3(m-.5*g,m+.5*g,g);}
`;
}
