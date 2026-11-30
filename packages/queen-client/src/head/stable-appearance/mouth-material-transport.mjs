import {pchipSlopes,pchipSample} from './mouth-bank-lower-lip.mjs';
const need=(v,m)=>{if(!v)throw new RangeError(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);

/** A texture-transport datum beyond a photographed corner, never an oral
 * contour. Continue its measured midpoint tangent and meet the existing
 * material warp support with zero value and velocity. Cavity coverage must
 * continue to use its own strict observed domain. */
export function materialTransportTail(x,corner,slope,support=.72){
 need(finite(x)&&corner?.length===2&&corner.every(finite)&&finite(slope)&&finite(support)&&support>0&&corner[0]!==0&&Math.abs(corner[0])<support,'Invalid material transport support');
 const right=corner[0]>0,end=right?support:-support,h=end-corner[0],t=(x-corner[0])/h;
 need(t>=0,'Material transport tail queried inside its corner');
 if(t>=1)return 0;
 return (2*t*t*t-3*t*t+1)*corner[1]+(t*t*t-2*t*t+t)*h*slope;
}

/** Numeric oracle for the material-only shader wrapper. Inside the measured
 * domain it returns the original two branches. Outside it returns one datum
 * twice, so it cannot itself describe a positive cavity interval. */
export function prepareMouthMaterialTransport(input,{interpolation='pchip',support=.72}={}){
 need(input?.length>=10&&input.length%4===0&&Array.from(input).every(finite)&&['pchip','linear'].includes(interpolation),'Finite material contour required');
 const count=input.length/2,half=count/2,indices=[Array.from({length:half+1},(_,i)=>i),[0,...Array.from({length:half},(_,i)=>count-1-i)]],curves=indices.map(ids=>ids.map(i=>[input[i*2],input[i*2+1]]));
 need(curves.every(c=>c.every((p,i)=>i===0||p[0]>c[i-1][0])),'Ordered material contour required');
 const lo=curves[0][0][0],hi=curves[0].at(-1)[0];
 need(lo<0&&hi>0,'Material contour must contain its central datum');
 const prepared=curves.map(c=>{const xs=c.map(p=>p[0]),ys=c.map(p=>p[1]);return{xs,ys,slopes:interpolation==='pchip'?pchipSlopes(xs,ys):null};});
 const sample=(c,x)=>{const {xs,ys,slopes}=c;if(slopes)return pchipSample(xs,ys,slopes,x);let i=0;while(i<xs.length-2&&x>xs[i+1])i++;const t=(x-xs[i])/(xs[i+1]-xs[i]);return ys[i]+t*(ys[i+1]-ys[i]);};
 const bounds=x=>{
  need(finite(x),'Finite material contour required');
  if(x>=lo&&x<=hi){const values=prepared.map(c=>sample(c,x));return[Math.min(...values),Math.max(...values)];}
  const right=x>hi,k=right?half:0,corner=curves[0][k];
  const slopes=prepared.map(c=>{if(c.slopes)return c.slopes[k];const j=right?k-1:1;return(c.ys[k]-c.ys[j])/(c.xs[k]-c.xs[j]);});
  const datum=materialTransportTail(x,corner,(slopes[0]+slopes[1])/2,support);return[datum,datum];
 };
 // The uploaded material curve is this prepared CPU curve, independent of
 // the dense physical aperture and of its contact/occlusion trims.
 bounds.knots=prepared.map(c=>c.xs.map((x,i)=>[x,c.ys[i],c.slopes?.[i]??0]));
 return bounds;
}

export function mouthMaterialTransportBounds(input,x,options={}){
 return prepareMouthMaterialTransport(input,options)(x);
}

export const MATERIAL_TRANSPORT_GLSL=`
// Material coordinates only: this tail never supplies oral coverage.
float materialTransportTail(float x,vec2 corner,float slope,float support){
 float end=corner.x>0.?support:-support,h=end-corner.x;
 // Outside the active material warp there is no coordinate correction.
 if(abs(x)>=support||abs(corner.x)>=support)return 0.;
 float t=(x-corner.x)/h,t2=t*t,t3=t2*t;
 return(2.*t3-3.*t2+1.)*corner.y+(t3-2.*t2+t)*h*slope;
}
`;
