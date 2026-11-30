import {pchipSlopes} from './mouth-bank-lower-lip.mjs';
import {prepareMouthMaterialTransport} from './mouth-material-transport.mjs';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{const t=clamp(x);return t*t*(3-2*t);};
export function unflexMaterialAbscissa(x,lipFlex=0,tissueResponse=0){
 if(lipFlex===0)return x;
 const flexX=v=>v+Math.sign(v)*(.014+.004*tissueResponse)*lipFlex*smooth((Math.abs(v)-.22)/.28);
 let lo=x-.02,hi=x+.02;for(let i=0;i<56;i++){const m=(lo+hi)/2;if(flexX(m)<x)lo=m;else hi=m;}return(lo+hi)/2;
}
/** Computational transport support inside the existing mouth draw patch.
 * The acquired atlas ends at ±.65, its usual identity join is ±.72 and the
 * renderer already draws to ±.92. A projected corner may legitimately cross
 * .72 without folding. Ease the identity join through the unused patch margin;
 * never move a measured landmark or enlarge the physical aperture/quad.
 * For e=.65+.27*t, support-e=(1-t)*(.4*t*t-.2*t+.07)>0 for 0<=t<1.
 */
export function projectedMaterialCageSupport({sourceContact,targetContact,lipFlex=0,tissueResponse=0}){
 for(const c of [sourceContact,targetContact])need(c?.length===16&&Array.from(c).every(finite),'Finite physical source and target contours required');
 need(finite(lipFlex)&&lipFlex>=0&&lipFlex<=1&&finite(tissueResponse)&&tissueResponse>=0&&tissueResponse<=1,'Finite material flex required');
 const extent=Math.max(...Array.from(sourceContact).filter((_,i)=>i%2===0).map(Math.abs),...Array.from(targetContact).filter((_,i)=>i%2===0).flatMap(x=>[Math.abs(x),Math.abs(unflexMaterialAbscissa(x,lipFlex,tissueResponse))]));
 need(extent<.92,'Projected material correspondence exceeds the mouth draw patch');
 return .72+.20*smooth((extent-.65)/.27);
}
function segment(a,b,ma,mb){
 const h=b[0]-a[0],A=2*a[1]-2*b[1]+h*(ma+mb),B=-3*a[1]+3*b[1]-h*(2*ma+mb),C=h*ma,D=a[1];
 const derivative=t=>(3*A*t*t+2*B*t+C)/h,candidates=[0,1];if(A!==0){const t=-B/(3*A);if(t>0&&t<1)candidates.push(t);}
 return {a:a.slice(),b:b.slice(),ma,mb,minimumDerivative:Math.min(...candidates.map(derivative)),sample:x=>{const t=(x-a[0])/h;return ((A*t+B)*t+C)*t+D;},derivative:x=>derivative((x-a[0])/h)};
}
/** Material-coordinate transport only. The source physical D seam is
 * already projected on the current surface. Target is the measured physical
 * contour; source outer/inner/photo datums stay distinct. No cavity coverage,
 * texture, anatomical measurement or tooth coordinate is created here. */
export function compileMaterialCage({sourceContact,targetContact,centreShift=0,support=.72,lipFlex=0,tissueResponse=0}){
 for(const c of [sourceContact,targetContact])need(c?.length===16&&Array.from(c).every(finite),'Finite physical source and target contours required');
 need([1,2,3].every(k=>sourceContact[k*2]===sourceContact[(8-k)*2]&&sourceContact[k*2+1]===sourceContact[(8-k)*2+1]),'Material source must be a single physical closed datum');
 need(finite(centreShift)&&finite(support)&&support>0&&finite(lipFlex)&&lipFlex>=0&&lipFlex<=1&&finite(tissueResponse)&&tissueResponse>=0&&tissueResponse<=1,'Finite material support required');
 const flexX=x=>x+Math.sign(x)*(.014+.004*tissueResponse)*lipFlex*smooth((Math.abs(x)-.22)/.28);
 const unflexX=x=>unflexMaterialAbscissa(x,lipFlex,tissueResponse);
 const source=Array.from(sourceContact),target=Array.from(targetContact),indices=[0,7,6,5,4],axis=c=>Array.from({length:5},(_,k)=>(c[2*k]+c[2*indices[k]])/2),sx=axis(source),tx=axis(target).map(unflexX);
 for(const c of [source,target])for(const branch of [[0,1,2,3,4],indices])need(branch.slice(1).every((k,i)=>c[2*k]>c[2*branch[i]]),'Material branch is folded');
 for(const xs of [sx,tx])need(xs.every((x,i)=>x>-support&&x<support&&(!i||x>xs[i-1]))&&xs[0]<0&&xs[4]>0,'Material correspondence is folded or exceeds its support');
 // The inverse is the declared C1 map. Its endpoint tails rejoin the existing
 // patch support with identity value and derivative, never a cavity extension.
 // Fit the complete inverse, including its identity joins. Slopes estimated
 // from only the five inner samples can overshoot a tail during rounding,
 // even though every measured correspondence remains strictly ordered.
 // One PCHIP over all seven unchanged pairs shares the C1 tangent at each
 // join. The same strict double and GPU derivative certificates still apply.
 const xs=[-support,...tx,support],ys=[-support,...sx,support],slopes=pchipSlopes(xs,ys,1,1),pieces=xs.slice(0,-1).map((x,i)=>segment([x,ys[i]],[xs[i+1],ys[i+1]],slopes[i],slopes[i+1]));
 need(pieces.every(p=>p.minimumDerivative>0),'Material inverse folds; no clamp or repaired correspondence is allowed');
 const identity=lipFlex===0&&centreShift===0&&source.every((v,i)=>v===target[i]);
 const choose=x=>pieces.find(p=>x<=p.b[0])??pieces.at(-1);
 const inverseX=x=>{need(finite(x),'Finite material address required');return identity||Math.abs(x)>=support?x:choose(x).sample(x);};
 const inverseDerivative=x=>identity||Math.abs(x)>=support?1:choose(x).derivative(x);
 const sourceBounds=prepareMouthMaterialTransport(source,{support}),targetBounds=prepareMouthMaterialTransport(target,{support});
 const sourceMid=x=>{const b=sourceBounds(x);return (b[0]+b[1])/2;};
 const targetMid=x=>{const b=targetBounds(flexX(x));return (b[0]+b[1])/2+centreShift*(1-smooth(Math.abs(x)/.5));};
 const inverse=p=>{need(p?.length===2&&p.every(finite),'Finite material point required');if(identity)return p.slice();const x=inverseX(p[0]);return[x,p[1]-targetMid(p[0])+sourceMid(x)];};
 const forwardX=sourceX=>{need(finite(sourceX),'Finite material address required');if(identity)return sourceX;let x=sourceX;if(Math.abs(x)<support){let lo=-support,hi=support;for(let k=0;k<56;k++){const m=(lo+hi)/2;if(inverseX(m)<sourceX)lo=m;else hi=m;}x=(lo+hi)/2;}return x;};
 const forward=p=>{need(p?.length===2&&p.every(finite),'Finite material point required');if(identity)return p.slice();const x=forwardX(p[0]);return[x,p[1]+targetMid(x)-sourceMid(p[0])];};
 const knots=[...pieces.map(p=>[...p.a,p.ma]),[...pieces.at(-1).b,pieces.at(-1).mb]];
 const uploadKnots=knots.map(p=>p.map(Math.fround));
 need(uploadKnots.slice(0,-1).every((p,i)=>uploadKnots[i+1][0]>p[0]&&segment(p.slice(0,2),uploadKnots[i+1].slice(0,2),p[2],uploadKnots[i+1][2]).minimumDerivative>0),'Material inverse folds at GPU precision');
 return {support,sourceKnots:sourceBounds.knots[0],targetKnots:targetBounds.knots.flat(),identity,sourceAxis:sx,targetAxis:tx,inversePieces:pieces.map(({sample,derivative,...p})=>p),knots,uploadKnots,sourcePoints:Array.from({length:5},(_,k)=>source.slice(k*2,k*2+2)),inverseX,inverseDerivative,inverse,forward,forwardX,sourceMid,targetMid,outer:points=>points.map(forward)};
}

export const MATERIAL_CAGE_UNIFORMS=['materialCageKnots[0]','materialCageSource[0]','materialCageTarget[0]','materialCageAtlasKnots[0]','materialCageIdentity','materialCageSupport'];
const DECLARATIONS=`
uniform vec3 materialCageKnots[7];
uniform vec3 materialCageSource[5];
uniform vec3 materialCageTarget[10];
uniform vec2 materialCageAtlasKnots[5];
uniform bool materialCageIdentity;
uniform float materialCageSupport;
float materialCageInverseX(float x);
float materialInnerChartX(float x);
float materialSourceChartX(float x);
float outerChartX(float x,bool top);
vec2 outerBounds(float x);
`;
const HELPERS=`
float cageHermite(float x,vec2 a,vec2 b,float ma,float mb){
 float h=b.x-a.x,t=(x-a.x)/h,t2=t*t,t3=t2*t;
 return(2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*h*ma+(-2.*t3+3.*t2)*b.y+(t3-t2)*h*mb;
}
float materialCageInverseX(float x){
 if(materialCageIdentity||abs(x)>=materialCageSupport)return x;
 int k=5;for(int i=0;i<6;i++){if(x<=materialCageKnots[i+1].x){k=i;break;}}
 vec3 a=materialCageKnots[k],b=materialCageKnots[k+1];return cageHermite(x,a.xy,b.xy,a.z,b.z);
}
float materialCageSourceMid(float x){
 if(x<materialCageSource[0].x)return materialTransportTail(x,materialCageSource[0].xy,materialCageSource[0].z,materialCageSupport);
 if(x>materialCageSource[4].x)return materialTransportTail(x,materialCageSource[4].xy,materialCageSource[4].z,materialCageSupport);
 int k=3;for(int i=0;i<4;i++){if(x<=materialCageSource[i+1].x){k=i;break;}}
 vec3 a=materialCageSource[k],b=materialCageSource[k+1];
 return clamp(cageHermite(x,a.xy,b.xy,a.z,b.z),min(a.y,b.y),max(a.y,b.y));
}
float materialCageTargetBranch(float x,int offset){
 int k=3;for(int i=0;i<4;i++){if(x<=materialCageTarget[offset+i+1].x){k=i;break;}}
 vec3 a=materialCageTarget[offset+k],b=materialCageTarget[offset+k+1];
 return clamp(cageHermite(x,a.xy,b.xy,a.z,b.z),min(a.y,b.y),max(a.y,b.y));
}
float materialCageTargetMid(float x){
 if(x<materialCageTarget[0].x)return materialTransportTail(x,materialCageTarget[0].xy,.5*(materialCageTarget[0].z+materialCageTarget[5].z),materialCageSupport);
 if(x>materialCageTarget[4].x)return materialTransportTail(x,materialCageTarget[4].xy,.5*(materialCageTarget[4].z+materialCageTarget[9].z),materialCageSupport);
 return .5*(materialCageTargetBranch(x,0)+materialCageTargetBranch(x,5));
}
float materialCageDisplacement(float x,float sourceX){
 if(materialCageIdentity)return 0.;
 return materialCageTargetMid(flexCornerX(x))+centreShift*(1.-smoothstep(0.,.5,abs(x)))-materialCageSourceMid(sourceX);
}
vec2 materialCageInverse(vec2 p){float x=materialCageInverseX(p.x);return vec2(x,p.y-materialCageDisplacement(p.x,x));}
vec2 outerBounds(float x){float sx=materialCageInverseX(x);return outerTransportBounds(sx)+vec2(materialCageDisplacement(x,sx));}
float materialSourceChartX(float x){
 int k=3;for(int i=0;i<4;i++){if(x<=materialCageAtlasKnots[i+1].x){k=i;break;}}
 vec2 a=materialCageAtlasKnots[k],b=materialCageAtlasKnots[k+1];return mix(a.y,b.y,(x-a.x)/(b.x-a.x));
}
float materialInnerChartX(float x){return materialSourceChartX(materialCageInverseX(x));}
float outerChartX(float x,bool top){return materialSourceOuterChartX(materialCageInverseX(x),top);}
`;

/** F transports a material cage, never the oral aperture. G remains the
 * existing lip deformation sequence. Its inverse yields a point in the
 * transported cage; only then does F^-1 return to the original photograph.
 * The enclosure warp stays relative to F(outer), not original outer, so it
 * cannot apply the same cage correction twice. */
export function withMaterialCageFragment(source){
 const once=(before,after)=>{if(source.split(before).length!==2)throw Error('Material cage shader hook differs: '+before);source=source.replace(before,after);};
 once('uniform bool observedPhysicalContact;',DECLARATIONS+'\nuniform bool observedPhysicalContact;');
 // This is the retained material cage for older archives. The external
 // v3 contract replaces its outer correspondence independently, using the
 // acquired external contour and its preparation-specific atlas columns.
 once('float outerChartX(float x,bool top){',`float materialOuterAddressSlope(bool right,bool top){
 int k=right?10:0,a=right?(top?9:11):(top?1:19),b=right?(top?8:12):(top?2:18);
 float h=abs(outerContour[k].x-outerContour[a].x),hn=abs(outerContour[a].x-outerContour[b].x);
 float d=(referenceOuterX[k]-referenceOuterX[a])/(outerContour[k].x-outerContour[a].x);
 return smoothLipContour?endSlope(d,(referenceOuterX[a]-referenceOuterX[b])/(outerContour[a].x-outerContour[b].x),h,hn):d;
}
float materialSourceOuterChartX(float x,bool top){
 if(x<outerContour[0].x)return referenceOuterX[0]+(x-outerContour[0].x)*materialOuterAddressSlope(false,top);
 if(x>outerContour[10].x)return referenceOuterX[10]+(x-outerContour[10].x)*materialOuterAddressSlope(true,top);`);
 // The original fallback already has a source-coordinate argument here.
 once('return mouthChartX(x);\n}','return materialSourceChartX(x);\n}');
 once('float innerX=mouthChartX(p.x),lipX=', 'float innerX=materialInnerChartX(p.x),lipX=');
 once('vec2 outerBounds(float x){float lo=1e5,hi=-1e5;','vec2 materialOriginalOuterBounds(float x){float lo=1e5,hi=-1e5;');
 once('if(x>=left.x&&x<=right.x)return outerBounds(x);','if(x>=left.x&&x<=right.x)return materialOriginalOuterBounds(x);');
 once('float warpY(float y,vec2 live,vec2 src){',HELPERS+'\nfloat warpY(float y,vec2 live,vec2 src){');
 once('baseOuter=outerTransportBounds(p.x),outer=baseOuter;','baseOuter=outerBounds(p.x),outer=baseOuter;');
 once('vec2 q=vec2(p.x,mix(photoY,warpY(photoY,oldOuter,baseOuter),xInfluence));','vec2 q=materialCageInverse(vec2(p.x,mix(photoY,warpY(photoY,oldOuter,baseOuter),xInfluence)));');
 return source;
}
