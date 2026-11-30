import {fileRecord,readJson} from '../photo-pipeline/lib/files.mjs';
import {validateObservedHairCrown} from '../../../../packages/queen-client/src/head/stable-appearance/observed-hair-crown.mjs';
const need=(ok,message)=>{if(!ok)throw Error(message);};

/** Authenticate the two silhouette observations and the pose report that
 * accompanied their alignment to the reader's existing head. */
export async function readObservedHairCrown(file,base,silhouettes){
 const {record,value}=await readJson(file);
 const descriptor={...value.descriptor,evidenceSha256:record.sha256};
 need(value.kind==='queen.observed-bilateral-hair-crown-input-v1'&&validateObservedHairCrown(descriptor,base.sources)&&
  Array.isArray(value.observations)&&value.observations.length===2,'Invalid reviewed bilateral hair crown');
 const [bank,poses,measurements]=await Promise.all([
  readJson(value.headBank.path,{expected:value.headBank}),readJson(value.poseMeasurements.path,{expected:value.poseMeasurements}),
  readJson(value.measurements.path,{expected:value.measurements})]);
 const records=[record,bank.record,poses.record,measurements.record];
 for(const [j,v] of descriptor.views.entries()){
  const i=v.index,o=value.observations[j],p=poses.value.rows[i],original=bank.value.nodes[i];
  const [native,rgb,matte]=await Promise.all(['native','rgb','matte'].map(key=>fileRecord(o[key].path,{expected:o[key]})));
  need(o.index===i&&rgb.sha256===v.sourceRgbSha256&&p.imageSha256===rgb.sha256&&
   original.rgb.sha256===rgb.sha256&&original.nativeImageGenEvidence.native.sha256===native.sha256&&
   silhouettes[i].sha256===matte.sha256&&Math.abs(v.angle-Math.abs(p.angles.yaw-poses.value.rows[0].angles.yaw))<1e-9&&
   JSON.stringify(o.anglesDegrees)===JSON.stringify(p.angles)&&measurements.value[j].i===i&&
   v.rows.every((r,k)=>r[0]===measurements.value[j].angles[k][0]),'Hair crown measurement differs from the native observations');
  records.push(native,rgb,matte);
 }
 return {descriptor,records,record};
}
