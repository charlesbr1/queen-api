import {fromFeaturePoint} from '../nodal2d/local-features.mjs';

/** Inverse affine chart in the maxillary plane. A single transform preserves
 * the tooth edge instead of bending it with the live upper lip. Input points
 * must come from the head-only surface, before speech/jaw displacement. */
export function mouthBankHeadChart(frame,project){
 const left=project(fromFeaturePoint([-.5,0],frame)),right=project(fromFeaturePoint([.5,0],frame));
 const upper=project(fromFeaturePoint([0,-.35],frame));
 const c=[(left[0]+right[0])/2,(left[1]+right[1])/2];
 const x=[right[0]-left[0],right[1]-left[1]],y=[(c[0]-upper[0])/.35,(c[1]-upper[1])/.35];
 const determinant=x[0]*y[1]-x[1]*y[0];
 if(!Number.isFinite(determinant)||determinant<16)throw Error('Unobservable maxillary mouth chart');
 const a=y[1]/determinant,b=-y[0]/determinant,d=-x[1]/determinant,e=x[0]/determinant;
 return {x:[a,b,-a*c[0]-b*c[1]],y:[d,e,-d*c[0]-e*c[1]]};
}

export function screenPointFromMouthChart(chart,point){
 const [a,b,tx]=chart.x,[c,d,ty]=chart.y;
 const x=point[0]-tx,y=point[1]-ty,det=a*d-b*c;
 if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw Error('Unobservable oral chart inverse');
 return [(d*x-b*y)/det,(a*y-c*x)/det];
}

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const innerSlope=(a,b,ha,hb)=>a*b<=0?0:((2*hb+ha)+(hb+2*ha))/((2*hb+ha)/a+(hb+2*ha)/b);
function endSlope(a,b,ha,hb){const m=((2*ha+hb)*a-ha*b)/(ha+hb);return m*a<=0?0:a*b<0?Math.sign(a)*Math.min(Math.abs(m),3*Math.abs(a)):m;}

/** CPU counterpart of the mouth shader's eight-point PCHIP contour. */
export function innerBoundsPchip(points,x){
 if(points?.length===16)points=Array.from({length:8},(_,i)=>[points[i*2],points[i*2+1]]);
 if(points?.length!==8||!Number.isFinite(x)||points.some(p=>p?.length!==2||!p.every(Number.isFinite)))throw new RangeError('Eight finite mouth contour points required');
 let lo=Infinity,hi=-Infinity;
 for(let k=0;k<8;k++){
  const j=(k+1)%8,a=points[k],b=points[j],before=points[(k+7)%8],after=points[(j+1)%8],dx=b[0]-a[0];
  if(x<Math.min(a[0],b[0])||x>Math.max(a[0],b[0])||Math.abs(dx)<=1e-7)continue;
  const h=Math.abs(dx),d=(b[1]-a[1])/dx,hp=Math.abs(a[0]-before[0]),hn=Math.abs(after[0]-b[0]);
  const dp=(a[1]-before[1])/(a[0]-before[0]),dn=(after[1]-b[1])/(after[0]-b[0]);
  const m0=k%4===0?endSlope(d,dn,h,hn):innerSlope(dp,d,hp,h);
  const m1=k%4===3?endSlope(d,dp,h,hp):innerSlope(d,dn,h,hn);
  const t=clamp((x-a[0])/dx,0,1),t2=t*t,t3=t2*t;
  const y=(2*t3-3*t2+1)*a[1]+(t3-2*t2+t)*dx*m0+(-2*t3+3*t2)*b[1]+(t3-t2)*dx*m1;
  lo=Math.min(lo,y);hi=Math.max(hi,y);
 }
 if(!Number.isFinite(lo+hi))throw new RangeError('Unobservable inner mouth contour');
 return [lo,hi];
}

/** Position of the rendered lower-lip centre in the fixed maxillary chart.
 * One centre ordinate translates the entire mandibular plane, so a curved lip
 * mask cannot bend the lower teeth. Width/corner are identity at x=0; stretch
 * needs the inverse of the shader's scalar sampling map at that centre.
 */
export function liveLowerHeadPoint({targetFrame,liveContour,centreShift,headChart,mouthStretch=0,lowerContourY}){
 if(targetFrame?.length!==4||headChart?.x?.length!==3||headChart?.y?.length!==3||
  ![...targetFrame,...headChart.x,...headChart.y,centreShift,mouthStretch].every(Number.isFinite)||
  Math.hypot(targetFrame[2],targetFrame[3])<1e-8||Math.abs(mouthStretch)>1)throw new RangeError('Invalid lower mouth chart or controls');
 if(lowerContourY!==undefined&&(!Number.isFinite(lowerContourY)||Math.abs(lowerContourY)>4))throw new RangeError('Invalid explicit physical lower edge');
 let localY=(lowerContourY??innerBoundsPchip(liveContour,0)[1])+centreShift;
 const unstretchedY=localY;
 if(mouthStretch!==0){
  const inverse=y=>.03+(y-.03)/(1+.20*mouthStretch*(1-smooth(.12,.45,Math.abs(y-.03))));
  if(localY<inverse(-.72)||localY>inverse(.72))throw new RangeError('Lower lip outside local patch');
  let lo=-.72,hi=.72;
  for(let i=0;i<44;i++){const mid=(lo+hi)/2;if(inverse(mid)<localY)lo=mid;else hi=mid;}
  localY=(lo+hi)/2;
 }
 const screen=fromFeaturePoint([0,localY],targetFrame);
 const head=[headChart.x,headChart.y].map(a=>a[0]*screen[0]+a[1]*screen[1]+a[2]);
 if(!head.every(Number.isFinite))throw new RangeError('Invalid lower mouth projection');
 return {unstretchedY,localY,screen,head};
}
