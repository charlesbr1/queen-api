import {fromFeaturePoint} from '../nodal2d/local-features.mjs';

/** The lip photograph defines the chart; oral tissue sits behind that surface.
 * Offsets are in native mouth-width units and rotate with the same head axes.
 * No opening/width control scales or recolours the tooth photograph. */
export function oralDepthOffset(frame,chart,rotate,depth){
 if(!Number.isFinite(depth)||depth<0||depth>.2)throw new RangeError('Invalid oral depth');
 const delta=rotate([0,0,depth*Math.hypot(frame[2],frame[3])]);
 return [chart.x[0]*delta[0]+chart.x[1]*delta[1],chart.y[0]*delta[0]+chart.y[1]*delta[1]];
}

/** Retain the projected arch's vertical component as well as its horizontal
 * foreshortening. The row comes from the head before speech displacement. */
export function oralArchKnots(frame,project,chart,out=new Float32Array(27)){
 if(out.length!==27)throw new RangeError('Nine oral arch knots required');
 for(let i=0;i<9;i++){
  const x=-.65+1.3*i/8,q=project(fromFeaturePoint([x,0],frame));
  out[3*i]=chart.x[0]*q[0]+chart.x[1]*q[1]+chart.x[2];
  out[3*i+1]=x;
  out[3*i+2]=chart.y[0]*q[0]+chart.y[1]*q[1]+chart.y[2];
  if(!out.subarray(3*i,3*i+3).every(Number.isFinite)||(i&&out[3*i]<=out[3*(i-1)]+1e-5))throw new RangeError('Folded oral arch');
 }
 const centreY=out[14];
 // Registration already places the central incisors. Only the relative arch
 // relief is transferred; translating the whole row would double that datum.
 for(let i=0;i<9;i++)out[3*i+2]=(out[3*i+2]-centreY)*.45;
 return out;
}

export const ORAL_DEPTH_GLSL=`
uniform bool oralDepth;uniform vec3 oralArchKnots[9];
uniform vec2 dentalRecess;uniform vec2 cavityRecess;uniform float oralOpening;
vec2 oralArchPoint(vec2 p,float gain){
 int segment=7;
 for(int i=0;i<8;i++){if(p.x<=oralArchKnots[i+1].x){segment=i;break;}}
 vec3 a=oralArchKnots[segment],b=oralArchKnots[segment+1];
 float t=(p.x-a.x)/(b.x-a.x);
 return mix(p,vec2(mix(a.y,b.y,t),p.y-mix(a.z,b.z,t)),gain);
}
`;
