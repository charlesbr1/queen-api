import {requireThat} from './errors.mjs';

/** Explicit native wording policies preserve capture coordinates and measured
 * acceptance/coverage limits. Gaze is independent of head orientation. */
export const NATIVE_POSE_INSTRUCTION_POLICY='head-and-gaze-separated-v1';
export const ADAPTIVE_POSE_INSTRUCTION_POLICY='head-and-gaze-adaptive-command-v1';
export const PERSPECTIVE_POSE_INSTRUCTION_POLICY='head-and-gaze-perspective-retry-v1';
export const CARDINAL_POSE_INSTRUCTION_POLICY='head-and-gaze-cardinal-retry-v1';
// This is a bound on a model instruction, not on an accepted photograph.
// The measured pose policy and common reader amplitude remain independent.
export function poseCommandMaximum(policy){
 requireThat(policy===undefined||[NATIVE_POSE_INSTRUCTION_POLICY,ADAPTIVE_POSE_INSTRUCTION_POLICY,PERSPECTIVE_POSE_INSTRUCTION_POLICY,CARDINAL_POSE_INSTRUCTION_POLICY].includes(policy),'CONFIG','Unknown native pose instruction policy');
 return [ADAPTIVE_POSE_INSTRUCTION_POLICY,PERSPECTIVE_POSE_INSTRUCTION_POLICY,CARDINAL_POSE_INSTRUCTION_POLICY].includes(policy)?60:30;
}
export function validatePoseInstructionPolicy(recipe){
 const policy=recipe.nativePoseInstructionPolicy;
 if(policy===undefined)return;
 poseCommandMaximum(policy);
 requireThat(policy!==CARDINAL_POSE_INSTRUCTION_POLICY||recipe.nativeCaptionGuardPolicy==='preserve-head-framing-v1','CONFIG','Cardinal qualitative retries require the explicit framing guard');
 requireThat((policy===NATIVE_POSE_INSTRUCTION_POLICY||recipe.nativePosePolicy)&&['bfl-i2i-native-scene-v1','fixed-native-instructions-v1','fixed-native-instructions-v2'].includes(recipe.nativePromptInstructionPolicy)&&
  recipe.flux?.model==='black-forest-labs/flux-3-image-klein','CONFIG','Separated native pose instructions require the explicit FLUX 3 native caption policy');
}
export function poseInstruction({axis,direction,command,correction,attempt=0,instructionPolicy=NATIVE_POSE_INSTRUCTION_POLICY}){
 requireThat(['yaw','pitch'].includes(axis)&&['LEFT','RIGHT','UPWARD','DOWNWARD'].includes(direction)&&
  ((axis==='yaw')===['LEFT','RIGHT'].includes(direction))&&Number.isFinite(command)&&command>0&&command<=poseCommandMaximum(instructionPolicy)&&
  Number.isInteger(attempt)&&attempt>=0&&attempt<=3,'CONFIG','Bounded cardinal pose instruction required');
 const movement=axis==='yaw'
  ? `Rotate only the head approximately ${command} degrees toward the ${direction} side of the picture. The head is visibly turned toward that side, and the nose points ${direction}. Both eyes remain visible.`
  :direction==='DOWNWARD'
   ? `Bow the head forward at the neck by approximately ${command} degrees. The chin approaches the neck, the forehead moves forward, and more of the crown is visible. Keep the nose on the vertical centerline.`
   :`Tilt the head upward at the neck by approximately ${command} degrees. The chin rises, and more of the underside of the nose and jaw is visible. Keep the nose on the vertical centerline.`;
 requireThat(typeof correction==='string'&&correction.length>0&&correction.length<=512,'CONFIG','Explicit other-axis instruction required');
 const intros=['Photograph the same person with the following head orientation.',
  'Change only the head orientation in this photograph.',
  'Create a photograph of this same person in the requested head orientation.',
  'Keep this portrait and change the head orientation as follows.'];
 return `${intros[attempt]} ${movement} ${correction} Keep the eye line level, without leaning toward either shoulder. Independently of the head orientation, both eyes remain open and look directly into the camera, with the pupils directed at the viewer. Keep the lips fully closed and relaxed. Preserve the identity, facial proportions, skin texture, hairstyle, original camera, framing, scale, neck base, shoulders, lighting and medium gray background. Photorealistic.`;
}
export function initialPoseInstruction(request){
 const cardinal=Number.isFinite(request.yaw)&&Number.isFinite(request.pitch)&&(request.yaw===0)!==(request.pitch===0);
 requireThat(cardinal,'CONFIG','Separated native instructions require cardinal head poses');
 const axis=request.yaw===0?'pitch':'yaw',amount=request[axis];
 const direction=axis==='yaw'?(amount<0?'LEFT':'RIGHT'):(amount<0?'UPWARD':'DOWNWARD');
 const correction=axis==='yaw'?'Keep the original upright head inclination, without lifting or tucking the chin.':'Keep the head centered, without any sideways turn.';
 return {...request,prompt:poseInstruction({axis,direction,command:Math.abs(amount),correction})};
}

/** One qualitative retry cue, not a degree command or an accepted pose.
 * Direction comes only from the requested yaw; source identity is never read.
 * Keep this short wording reproducible through PUP and selection readback. */
export function perspectiveYawInstruction(direction){
 requireThat(['LEFT','RIGHT'].includes(direction),'CONFIG','Horizontal perspective direction required');
 return `Turn only the person's head toward frame-${direction.toLowerCase()} so the nose is seen from the side and the far cheek is partly hidden. Keep both eyes open and directed at the camera, the lips closed and the shoulders facing forward. Keep the same identity, hair, framing, lighting and background.`;
}

/** Single qualitative downward retry for a correctly directed under-response.
 * This cues visible perspective; it never asserts a measured angle. The
 * framing guard and independent photographic gates remain mandatory. */
export function bowedHeadInstruction(){
 return "Keep the original head-and-shoulders framing, with the neck and shoulders visible. Have the person bow their head deeply, bringing the chin very close to the chest and pointing the nose downward. Their forehead leans toward the camera. Keep both eyes open and looking up at the camera, and the lips closed. The shoulders remain facing forward. Preserve the same identity, hair, camera position, lighting and background.";
}
