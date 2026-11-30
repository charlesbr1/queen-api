/** Native endpoint coverage for the existing V1 speech aperture.
 * A photograph may show an open mouth yet saturate the local feature before
 * the reader reaches its full speech command. This is an acquisition gate,
 * not a geometric adjustment or a claim about final visual quality.
 */
import {speechApertureIncrease, SPEECH_APERTURE_SOURCE_SHA256} from '../../../../../packages/queen-client/src/head/stable-appearance/speech-aperture.mjs';

const finitePoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
function mouthFrame(vision){
  const {outerLips,innerLips}=vision?.regions??{};
  if(!Array.isArray(outerLips)||outerLips.length!==14||!outerLips.every(finitePoint)||
    !Array.isArray(innerLips)||innerLips.length!==6||!innerLips.every(finitePoint))throw Error('Complete native lip contours required');
  const [a,b]=[outerLips[13],outerLips[7]].toSorted((a,b)=>a[0]-b[0]);
  const dx=b[0]-a[0],dy=b[1]-a[1],width=Math.hypot(dx,dy);
  if(width<16)throw Error('Native mouth frame is not observable');
  const p=innerLips[1],q=innerLips[4];
  return {width,gap:((q[0]-p[0])*(-dy)+(q[1]-p[1])*dx)/width};
}
function eyeDistance(vision){
  const eyes=['leftEye','rightEye'].map(key=>{
    const points=vision?.regions?.[key];
    if(!Array.isArray(points)||points.length!==6||!points.every(finitePoint))throw Error('Complete native eye contours required');
    return [0,1].map(axis=>(points[0][axis]+points[3][axis])/2);
  });
  const iod=Math.hypot(eyes[1][0]-eyes[0][0],eyes[1][1]-eyes[0][1]);
  if(iod<32)throw Error('Native interocular frame is not observable');
  return iod;
}
export function needsFrontalMouthSupport(recipe,frame){
  return recipe?.expressionComposition==='portrait-v1-features'&&frame.anchor===0&&
    frame.channel==='jawOpen'&&(frame.amount??1)===1;
}
export function measureFrontalMouthSupport(anchor,expression){
  const rest=mouthFrame(anchor),opened=mouthFrame(expression),iod=eyeDistance(anchor);
  // The feature uses a separate local frame for each photographed endpoint.
  // Compare their normalized separation in the immutable anchor's pixel frame.
  const increase=(opened.gap/opened.width-Math.max(0,rest.gap)/rest.width)*rest.width;
  const requiredIncreaseIOD=Math.max(...[-1,0,1].map(width=>speechApertureIncrease(1,width)));
  const required=requiredIncreaseIOD*iod,uncertainty=2;
  const supported=increase-uncertainty;
  return {kind:'queen.v1-frontal-mouth-endpoint-support.v1',
    measuredFrom:'Vision central inner-lip separation and anchor eye-corner centres',
    readerMeasurementSourceSha256:SPEECH_APERTURE_SOURCE_SHA256,
    anchorInterocularPixels:iod,anchorMouthWidthPixels:rest.width,
    anchorGapPixels:rest.gap,sourceGapPixels:opened.gap,sourceMouthWidthPixels:opened.width,
    availableIncreaseInAnchorPixels:increase,sourcePixelUncertainty:uncertainty,
    supportedIncreaseInAnchorPixels:supported,requiredIncreaseIOD,
    requiredIncreaseInAnchorPixels:required,missingIncreasePixels:Math.max(0,required-supported),
    accepted:supported>=required,action:supported>=required?'retain':'acquire-larger-native-mouth-opening',
    sourcePixelsChanged:false,geometryChanged:false,visualAccepted:false};
}
