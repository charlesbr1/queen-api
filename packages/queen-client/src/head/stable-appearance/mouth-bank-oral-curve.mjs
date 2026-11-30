import {fromFeaturePoint} from '../nodal2d/local-features.mjs';

/** Project the fixed dental arch through the head surface, independently of
 * speech. The source row keeps its geometry; this chart accounts for the
 * unequal screen widths of its near and far halves when the head turns. */
export function mandibularCurveKnots(frame,project,chart,out=new Float32Array(18)){
 if(out.length!==18)throw new RangeError('Nine mandibular curve knots required');
 for(let i=0;i<9;i++){
  const x=-.65+1.3*i/8,q=project(fromFeaturePoint([x,0],frame));
  out[i*2]=chart.x[0]*q[0]+chart.x[1]*q[1]+chart.x[2];out[i*2+1]=x;
  if(!Number.isFinite(out[i*2])||(i>0&&out[i*2]<=out[(i-1)*2]+1e-5))throw new RangeError('Folded mandibular projection');
 }
 return out;
}
export const MANDIBULAR_CURVE_GLSL=`
uniform bool mandibularCurveEnabled;uniform vec2 mandibularCurveKnots[9];
float mandibularCurveX(float x){
 int segment=7;
 for(int i=0;i<8;i++){if(x<=mandibularCurveKnots[i+1].x){segment=i;break;}}
 vec2 a=mandibularCurveKnots[segment],b=mandibularCurveKnots[segment+1];
 return mix(a.y,b.y,(x-a.x)/(b.x-a.x));
}`;
