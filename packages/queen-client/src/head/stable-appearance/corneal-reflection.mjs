import {fromFeaturePoint,toFeaturePoint} from '../nodal2d/local-features.mjs';

const horizontalScale = .20, verticalScale = .14;
const maxScreenOffset = .16;

/** Place the catchlight halfway along the head's screen-space displacement.
 * The pupil anchors are the projected photographic points, before any gaze. */
export function cornealReflectionOffset(referenceFrame, referencePupil, liveFrame, livePupil) {
  if (referenceFrame?.length !== 4 || liveFrame?.length !== 4 ||
      (referencePupil?.length ?? 0) < 2 || livePupil?.length !== 2 ||
      ![...referenceFrame, ...liveFrame, ...referencePupil, ...livePupil].every(Number.isFinite) ||
      Math.hypot(liveFrame[2], liveFrame[3]) <= 0 || Math.hypot(referenceFrame[2], referenceFrame[3]) <= 0)
    throw new TypeError('Finite reference and live eye frames and pupil anchors required');

  const reference = fromFeaturePoint(referencePupil, referenceFrame);
  const live = fromFeaturePoint(livePupil, liveFrame);
  const midpoint = [(reference[0] + live[0]) * .5, (reference[1] + live[1]) * .5];
  const [x, y] = toFeaturePoint(midpoint, liveFrame);
  const dx = x - livePupil[0], dy = y - livePupil[1];
  // Keep extreme poses within the local eye material.
  const scale = Math.min(1, maxScreenOffset / Math.hypot(dx, dy));
  return [dx * scale, dy * scale];
}

const smooth=(low,high,value)=>{const t=Math.max(0,Math.min(1,(value-low)/(high-low)));return t*t*(3-2*t);};

/** A restrained loss of catchlight intensity during a glance, with a softer
 * recovery. Sample once per displayed frame; both eyes share the response. */
export class CornealReflectionResponse {
  #last;#at;#motion=0;#gain=1;
  sample(gaze,normal,now,eyeFrame){
    const tilt=eyeFrame===undefined?0:Math.atan2(eyeFrame[3],eyeFrame[2]);
    if(gaze?.length!==2||normal?.length!==2||![...gaze,...normal,now,tilt].every(Number.isFinite))
      throw new TypeError('Finite gaze, normal, eye tilt and time required');
    const eccentricity=Math.min(1,Math.hypot(gaze[0]*horizontalScale,gaze[1]*verticalScale)/verticalScale);
    const still=1-.035*eccentricity*eccentricity;
    const dt=(now-this.#at)/1000;
    if(!this.#last||dt>1||dt<0){this.#last=[...gaze,...normal,tilt];this.#at=now;this.#motion=0;return this.#gain=still;}
    // Ignore repeated timestamps and sub-frame velocity spikes.
    if(dt<1/240)return this.#gain;
    const previous=this.#last;
    // Pure head roll leaves the forward normal unchanged. The measured eye
    // axis still tilts in the image and moves the light within the cornea.
    const speed=(Math.hypot((gaze[0]-previous[0])*horizontalScale,(gaze[1]-previous[1])*verticalScale)+
      Math.hypot(.12*(normal[0]-previous[2]),.12*(normal[1]-previous[3]),.60*(tilt-previous[4])))/dt;
    const target=smooth(.008,.15,speed),tau=target>this.#motion?.075:.34;
    this.#motion+=(target-this.#motion)*(1-Math.exp(-dt/tau));
    this.#last=[...gaze,...normal,tilt];this.#at=now;
    return this.#gain=Math.max(.83,still-.135*this.#motion);
  }
}

export const CORNEAL_REFLECTION_GLSL=`
uniform vec2 reflectionOffset;uniform float reflectionGain;
float cornealReflectionDisplacement(){
 vec2 a=normalize(referenceEyeFrame.zw),b=normalize(targetFrame.zw);
 float scale=length(targetFrame.zw)/length(referenceEyeFrame.zw);
 return max(max(length(reflectionOffset)*2.,abs(a.x*b.y-a.y*b.x)*.3),abs(scale-1.)*.3);
}
vec2 cornealReflectionUV(vec2 p){
 vec2 referenceAxis=normalize(referenceEyeFrame.zw),liveAxis=normalize(targetFrame.zw);
 float c=dot(referenceAxis,liveAxis),s=referenceAxis.x*liveAxis.y-referenceAxis.y*liveAxis.x;
 vec2 q=p-livePupil-reflectionOffset;
 // Preserve the light's size and orientation in image space as the eye moves.
 float scale=length(targetFrame.zw)/length(referenceEyeFrame.zw);
 vec2 source=scale*vec2(c*q.x-s*q.y,s*q.x+c*q.y)+referencePupil.xy;
 return (vec2(.5)+127.*clamp((source+vec2(.65,.4))/vec2(1.3,.8),0.,1.))/128.;
}
`;
