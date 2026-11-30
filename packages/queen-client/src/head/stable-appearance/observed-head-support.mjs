export const OBSERVED_HEAD_NODE_LIMIT = 6;

const ramp = value => {const t=Math.max(0,Math.min(1,value));return t*t*(3-2*t);};
const positiveUnit = value => Number.isFinite(value)&&value>0&&value<=1;
function exact(value,keys){
  if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError('Invalid observed head support envelope');
  const own=Reflect.ownKeys(value);
  if(own.length!==keys.length||own.some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(value,k)??{},'value')))throw new TypeError('Unknown or missing observed head support property');
}

/** A yaw-axis observation fills the gap between its two acquired quadrants.
 * Their pitch bounds must agree exactly. With r in [0,1], its pitch weight is
 * 1-r and the active quadrant's is r; their different yaw ramps are also in
 * [0,1], so total weight never exceeds one. All joins are C1, including yaw0.
 * Neutral and acquired quadrant anchors remain unchanged. No mirroring or
 * inferred observation is introduced: every added node still needs a field.
 */
export function compileObservedHeadSupports(input){
  if(!Array.isArray(input)||input.length<1||input.length>OBSERVED_HEAD_NODE_LIMIT)throw new RangeError('Invalid observed head support count');
  const quadrants=new Map(),axes=new Map(),supports=[];
  for(let i=0;i<input.length;i++){
    const property=Object.getOwnPropertyDescriptor(input,String(i));
    if(!property||!Object.hasOwn(property,'value'))throw new TypeError('Non-data observed head support array');
    const s=property.value,kind=Object.getOwnPropertyDescriptor(s??{},'kind');
    if(!kind||!Object.hasOwn(kind,'value'))throw new TypeError('Unknown or missing observed head support property');
    if(kind.value==='quadrant-c1-saturated-product-v1'){
      exact(s,['kind','yawSign','pitchSign','yawFull','pitchFull']);
      if(![-1,1].includes(s.yawSign)||![-1,1].includes(s.pitchSign)||!positiveUnit(s.yawFull)||!positiveUnit(s.pitchFull))throw new RangeError('Invalid observed head quadrant support');
      const key=`${s.yawSign},${s.pitchSign}`;
      if(quadrants.has(key))throw new RangeError('Duplicate observed head quadrant');
      quadrants.set(key,s);
    }else if(['yaw-axis-c1-bridge-v1','yaw-bridge-c1-site-v1','yaw-residual-c1-site-v1','yaw-local-c1-site-v1'].includes(kind.value)){
      const measured=kind.value!=='yaw-axis-c1-bridge-v1';
      exact(s,['kind','yawSign','yawFull','pitchNegativeFull','pitchPositiveFull',...(measured?['pitchCenter']:[])]);
      if(![-1,1].includes(s.yawSign)||!positiveUnit(s.yawFull)||!positiveUnit(s.pitchNegativeFull)||!positiveUnit(s.pitchPositiveFull))throw new RangeError('Invalid observed yaw-axis support');
      if(measured&&(!Number.isFinite(s.pitchCenter)||s.pitchCenter<=-s.pitchNegativeFull||s.pitchCenter>=s.pitchPositiveFull))throw new RangeError('Observed pitch site must be strictly between its acquired neighbours');
      if(axes.has(s.yawSign))throw new RangeError('Duplicate observed yaw-axis support');
      axes.set(s.yawSign,s);
    }else throw new RangeError('Unknown observed head support kind');
    supports.push({...s});
  }
  for(const s of axes.values()){
    // A local measured geometry observation has an explicit finite domain,
    // without requiring photographs or fields at its zero-weight boundaries.
    // Existing bridge/residual contracts retain their neighbour requirement.
    if(s.kind==='yaw-local-c1-site-v1')continue;
    const negative=quadrants.get(`${s.yawSign},-1`),positive=quadrants.get(`${s.yawSign},1`);
    if(!negative||!positive||negative.pitchFull!==s.pitchNegativeFull||positive.pitchFull!==s.pitchPositiveFull)throw new RangeError('Observed yaw-axis bridge needs its exact two quadrant bounds');
  }
  // Detach actual observation sites before evaluation. Their two neighbouring
  // photographs keep their anchors, while the middle site is at its measured
  // pitch rather than an assumed zero. This avoids amplifying a field merely
  // because the available photograph was acquired between legacy supports.
  // A residual site adds a measured correction to retained geometry. Its
  // neighbours keep their original support functions; unlike a replacement
  // bridge, its weights need not form a partition with those neighbours.
  // Photographs are composited sequentially and preserve output coverage.
  const measuredSites=new Map(supports.filter(s=>s.kind==='yaw-bridge-c1-site-v1').map(s=>[s.yawSign,s]));
  function fork(){
    const weights=new Float64Array(supports.length);
    return {weights,fork,evaluate(yaw,pitch){
      if(!Number.isFinite(yaw)||!Number.isFinite(pitch)||Math.abs(yaw)>1||Math.abs(pitch)>1)throw new RangeError('Invalid observed support control');
      for(let i=0;i<supports.length;i++){
        const s=supports[i],yawWeight=ramp(yaw*s.yawSign/s.yawFull);
        let pitchWeight;
        if(s.kind==='quadrant-c1-saturated-product-v1'){
          const site=measuredSites.get(s.yawSign);
          pitchWeight=site?(s.pitchSign<0?ramp((site.pitchCenter-pitch)/(site.pitchCenter+s.pitchFull)):ramp((pitch-site.pitchCenter)/(s.pitchFull-site.pitchCenter))):ramp(pitch*s.pitchSign/s.pitchFull);
        }else if(['yaw-bridge-c1-site-v1','yaw-residual-c1-site-v1','yaw-local-c1-site-v1'].includes(s.kind)){
          pitchWeight=1-ramp((s.pitchCenter-pitch)/(s.pitchCenter+s.pitchNegativeFull))-ramp((pitch-s.pitchCenter)/(s.pitchPositiveFull-s.pitchCenter));
        }else pitchWeight=1-ramp(-pitch/s.pitchNegativeFull)-ramp(pitch/s.pitchPositiveFull);
        weights[i]=yawWeight*pitchWeight;
      }
      return weights;
    }};
  }
  return fork();
}
