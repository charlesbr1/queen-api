/** Experimental capture plan only. No crop is admitted as a native frame.
 * Keep both eyes, brows and the nose bridge in one square reference; generating
 * each eye separately would lose the relationship between their poses/light.
 * The source is an authenticated head observation, never an accepted archive.
 */
export const EYE_FOCUS_PROMPT='Close both eyes gently and completely in a natural blink. Keep the same eyelid shape, eyebrows, nose bridge, skin texture, lighting and head angle. Change only the eyelids; keep the surrounding face unchanged.';
export function eyeFocusPlan(vision){
 const size=vision?.imageSize,regions=vision?.regions;
 if(!Array.isArray(size)||size.length!==2||!size.every(v=>Number.isInteger(v)&&v>0))throw Error('Measured image size required');
 const keys=['leftEye','rightEye','leftEyebrow','rightEyebrow','noseCrest'];
 const points=keys.flatMap(key=>{
  const ps=regions?.[key];if(!Array.isArray(ps)||ps.length<2||!ps.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw Error('Measured bilateral eye context required: '+key);
  return ps;
 });
 if(points.some(([x,y])=>x<0||y<0||x>size[0]||y>size[1]))throw Error('Eye context escaped image');
 const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const min=[Math.min(...xs),Math.min(...ys)],max=[Math.max(...xs),Math.max(...ys)];
 const span=Math.max(max[0]-min[0],max[1]-min[1]);
 if(span<16)throw Error('Eye context is not observable');
 const side=Math.ceil(span*1.30),x=Math.floor((min[0]+max[0]-side)/2),y=Math.floor((min[1]+max[1]-side)/2);
 // Never silently clip one brow/eye or stretch the two eyes independently.
 if(x<0||y<0||x+side>size[0]||y+side>size[1])throw Error('Unclipped bilateral eye context unavailable');
 return {schema:'queen.eye-focus-plan.v1',sourceSize:size,box:[x,y,side,side],
  context:keys,prompt:EYE_FOCUS_PROMPT,quantizationBits:4,maximumNewPhotographs:2,
  sequentialOnly:true,automaticImportEnabled:false,
  requiredQualification:['source-and-crop-provenance','bilateral-closure-with-unchanged-gates','registration-to-native-anchor','skin-and-lash-seams','actual-V1-blink-and-reopening'],
  status:'experimental-input-only',visualAccepted:false};
}
