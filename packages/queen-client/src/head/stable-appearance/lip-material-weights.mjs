/** A local convolution of the three linear hat functions. The rounded |x|
 * has the same value and derivative as |x| outside radius. Weights remain
 * positive and sum to one; their derivatives meet at the central observation.
 * Only appearance uses these weights: geometry, oral reveal and timing do not.
 */
export function lipMaterialWeights(value, radius) {
 if(!Number.isFinite(value)||!Number.isFinite(radius)||radius<0||radius>=1)throw new RangeError('Invalid lip material coordinate');
 const x=Math.max(-1,Math.min(1,value)),a=Math.abs(x);
 const rounded=a>=radius?a:radius*.5+x*x/(2*radius);
 return [(rounded-x)*.5,1-rounded,(rounded+x)*.5];
}

/** Same opening hat weights, addressed directly from [0,1]. The outer linear
 * intervals avoid losing a tiny positive phase in the subtraction 2*phase-1.
 * Existing callers retain their original arithmetic unless explicitly using
 * the shared calibrated-view path. */
export function lipOpeningMaterialWeights(phase,radius){
 if(!Number.isFinite(phase)||phase<0||phase>1||!Number.isFinite(radius)||radius<0||radius>=1)throw new RangeError('Invalid photographic opening phase');
 if(phase<=(1-radius)/2)return [1-2*phase,2*phase,0];
 if(phase>=(1+radius)/2){const rest=1-phase;return [0,2*rest,1-2*rest];}
 return lipMaterialWeights(2*phase-1,radius);
}
