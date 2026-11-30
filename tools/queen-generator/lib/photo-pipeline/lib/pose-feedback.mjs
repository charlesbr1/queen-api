import {poseInstruction,poseCommandMaximum,ADAPTIVE_POSE_INSTRUCTION_POLICY,PERSPECTIVE_POSE_INSTRUCTION_POLICY,CARDINAL_POSE_INSTRUCTION_POLICY,perspectiveYawInstruction,bowedHeadInstruction} from './pose-instructions.mjs';
/** Deterministic feedback for original-photo-only pose retries.
 * Request coordinates retain the desired capture. The commanded text angle
 * and counter-tilt are recorded separately, never reported as measured angles.
 */
export function poseFeedbackRequest(target,quality,previous,attempt,policy,coverageScale=1,instructionPolicy){
  const maximumCommand=poseCommandMaximum(instructionPolicy);
  const axis=target.yaw===0?'pitch':'yaw',other=axis==='yaw'?'pitch':'yaw';
  if(!quality?.delta||!['yaw','pitch','roll'].every(k=>Number.isFinite(quality.delta[k])))return null;
  const sign=Math.sign(target[axis]),prefix=axis==='yaw'?'Yaw':'Pitch';
  const desired=Math.min(policy['maximum'+prefix+'Delta']-1,policy['target'+prefix+'Delta']*coverageScale);
  const observed=quality.delta[axis]*sign;
  const perspectivePolicy=[PERSPECTIVE_POSE_INSTRUCTION_POLICY,CARDINAL_POSE_INSTRUCTION_POLICY].includes(instructionPolicy);
  const afterQualitative=perspectivePolicy&&(previous?.instructionKind==='nose-cheek-perspective'||instructionPolicy===CARDINAL_POSE_INSTRUCTION_POLICY&&previous?.instructionKind==='bowed-head-perspective');
  const oldCommand=previous?.commandedAxisDegrees??Math.abs(target[axis]);
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),round=v=>Math.round(v*2)/2;
  // A qualitative caption has no numeric command/response ratio. If it fails,
  // restart the numeric controller at its target, not a fictitious prior angle.
  const proposedCommand=afterQualitative?desired:observed>3?oldCommand*desired/observed:oldCommand+5;
  const command=round(clamp(proposedCommand,4,maximumCommand));
  const counter=round(clamp((previous?.counterAxisDegrees??0)-quality.delta[other]*.8,-12,12));
  const direction=axis==='yaw'?(sign<0?'LEFT':'RIGHT'):(sign<0?'UPWARD':'DOWNWARD');
  const movement=axis==='yaw'
    ? `The face stays NEARLY FRONTAL. Make only a small turn of about ${command} degrees toward the ${direction} side of the picture. The nose stays close to the midpoint between both eyes. Both eyes and most of both cheeks remain visible.`
    : sign>0?`Lower the entire face toward the chest, bowing the head forward by about ${command} degrees. The chin approaches the neck. The forehead moves forward, the top of the hair is more visible, and the underside of the nose is hidden. Keep the nose on the vertical centerline.`
    :`Raise the chin by about ${command} degrees. The face points upward; the nostrils and underside of the jaw become more visible. Keep the face centered.`;
  let correction='Keep the original head inclination on the other axis.';
  if(Math.abs(counter)>=1){
    correction=axis==='yaw'
      ? counter>0
        ? `Tuck the chin LOWER toward the chest and bow the forehead forward a little, by about ${Math.abs(counter)} degrees. The tip of the nose points down and ${direction}.`
        : `Lift the chin HIGHER by about ${Math.abs(counter)} degrees. The tip of the nose points slightly up and ${direction}.`
      : `Keep the nose pointing a tiny amount toward the ${counter>0?'RIGHT':'LEFT'}, by about ${Math.abs(counter)} degrees, to counter a sideways drift.`;
  }
  const intros=['Edit only the head pose in this original photograph.','Take a new realistic photograph of this exact person with a subtle controlled head movement.','Change only the orientation of the head, keeping this portrait otherwise identical.'];
  // Direction words in the gaze instruction can compete with the head action.
  // Keep gaze relative to the camera without asking for an opposite movement.
  const gaze='irises visible and gaze directed at the camera without changing the head tilt';
  const legacyPrompt=`${intros[(attempt-1)%intros.length]} ${movement} ${correction} Keep the eye line level: no lean toward either shoulder. Eyes fully OPEN, ${gaze}. Lips fully CLOSED and relaxed. Preserve the exact identity, facial proportions, skin, hairstyle, original camera, scale, framing, neck base, shoulders, lighting and medium gray background. Photorealistic.`;
  let prompt=instructionPolicy?poseInstruction({axis,direction,command,correction,attempt,instructionPolicy}):legacyPrompt;
  const feedback={schema:'queen.native-pose-feedback.v3',axis,targetDegrees:sign*desired,commandedAxisDegrees:command,counterAxisDegrees:counter,measuredDelta:quality.delta,coverageScale};
  if([ADAPTIVE_POSE_INSTRUCTION_POLICY,PERSPECTIVE_POSE_INSTRUCTION_POLICY,CARDINAL_POSE_INSTRUCTION_POLICY].includes(instructionPolicy))Object.assign(feedback,{schema:'queen.native-pose-feedback.v4',commandRange:{minimum:4,maximum:maximumCommand},proposedCommandedAxisDegrees:proposedCommand,commandSaturated:proposedCommand<4||proposedCommand>maximumCommand});
  if(perspectivePolicy){
    // Only a correctly directed, purely insufficient yaw has evidence for this
    // cue. One fixed retry slot prevents repeated qualitative guesses. The
    // existing three-attempt budget, pose gates and coverage remain unchanged.
    const usePerspective=attempt===1&&axis==='yaw'&&observed>3&&quality.accepted===false&&
      quality.reasons?.length===1&&quality.reasons[0]==='wrong-or-insufficient-yaw';
    // The downward cue has separate photographic evidence. It uses only the
    // first existing slot, after a correctly directed, isolated pitch refusal.
    const useBow=instructionPolicy===CARDINAL_POSE_INSTRUCTION_POLICY&&attempt===1&&axis==='pitch'&&sign>0&&observed>0&&quality.accepted===false&&
      quality.reasons?.length===1&&quality.reasons[0]==='wrong-or-insufficient-pitch';
    const qualitative=usePerspective||useBow;
    Object.assign(feedback,{schema:instructionPolicy===CARDINAL_POSE_INSTRUCTION_POLICY?'queen.native-pose-feedback.v6':'queen.native-pose-feedback.v5',instructionPolicy,
      instructionKind:usePerspective?'nose-cheek-perspective':useBow?'bowed-head-perspective':'numeric-head-and-gaze',
      numericFeedbackBasis:qualitative?null:afterQualitative?'target-after-qualitative':'numeric-response'});
    if(qualitative){
      prompt=useBow?bowedHeadInstruction():perspectiveYawInstruction(direction);
      Object.assign(feedback,{commandedAxisDegrees:null,counterAxisDegrees:0,commandRange:null,
        proposedCommandedAxisDegrees:null,commandSaturated:null});
    }
  }
  return {request:{pointId:target.pointId,yaw:target.yaw,pitch:target.pitch,prompt},feedback};
}
