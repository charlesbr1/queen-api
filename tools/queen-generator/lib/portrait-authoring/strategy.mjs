export const SEPARATE_ORAL_STRATEGY = 'separate-oral-materials-v1';
export function separateOralStrategy(value) {
 if(value===undefined||value==='joint-native-materials-v1')return false;
 if(value!==SEPARATE_ORAL_STRATEGY)throw Error('Unknown oral acquisition strategy');
 return true;
}
/** A pose is usable while its independent material task remains pending.
 * Neither the historical decision nor any of its thresholds is overwritten. */
export function qualifiedSeparatePose(quality) {
 const c=quality?.components;
 if(c?.pose?.status!=='accepted'||c.pose.reasons?.length!==0)return false;
 if(!['accepted','rejected'].includes(quality.status))return false;
 const reasons=quality.reasons;
 if(!Array.isArray(reasons))return false;
 if(quality.status==='accepted')return reasons.length===0;
 return c.material?.status==='rejected'&&reasons.length>0&&
   JSON.stringify(reasons)===JSON.stringify(c.material.reasons);
}
