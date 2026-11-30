import {readJson,fileRecord,canonical} from '../photo-pipeline/lib/files.mjs';
import {validateAssistedPhoto,validateAssistedRoot,checkedAssisted} from '../assisted-imagegen.mjs';
const need=(ok,message)=>{if(!ok)throw Error(message);};

/** Explicit authoring input: never a native-observation cache entry. */
export async function readOralDonor(file,sourcePhotoSha256){
 const bound=await readJson(file),d=bound.value,records=[bound.record];
 need(d.schema==='queen.oral-material-donor.v1'&&d.status==='extracted-awaiting-consumer-checks'&&d.geometryDonor===false&&d.sourcePixelGatesUnchanged===true,'Unsupported extracted oral donor');
 need(d.sourcePhoto?.sha256===sourcePhotoSha256,'Oral donor belongs to another original photograph');
 for(const key of ['sourcePhoto','sourceRgb','generatedRgb','generation','preparation','photoPreparation','measurement','evidence','model','vision','helper'])records.push(await fileRecord(d[key].path,{expected:d[key]}));
 const generation=(await readJson(d.generation.path,{expected:d.generation})).value;
 const prep=(await readJson(d.preparation.path,{expected:d.preparation})).value;
 if(prep.schema==='queen.assisted-oral-material-source.v1'){
  need(d.acquisitionKind==='assistant-managed-imagegen-v1'&&prep.sourcePhoto.sha256===sourcePhotoSha256&&prep.imageEvidence.output.sha256===d.generation.sha256,'Assisted oral donor source differs');
  await validateAssistedRoot(prep.sourcePhoto,prep.rootPhoto,prep.photoPreparation);
  const p=await validateAssistedPhoto(prep.imageEvidence,sourcePhotoSha256,prep.rootPhoto.sha256);
  need(p.output.image.sha256===d.generatedRgb.sha256&&p.normalization.output.sha256===d.sourceRgb.sha256,'Assisted oral donor image differs');
  const measured=JSON.parse(await checkedAssisted(prep.measurement)),rows=measured.rows.filter(r=>r.id===prep.rowId);
  need(measured.acquisitionKind==='assistant-managed-imagegen-v1'&&rows.length===1&&rows[0].rgb.sha256===d.sourceRgb.sha256&&rows[0].opening===1,'Assisted donor measurement differs');
  const extracted=(await readJson(d.measurement.path,{expected:d.measurement})).value;
  need(canonical(extracted)===canonical(rows[0])&&d.photoPreparation.sha256===prep.photoPreparation.sha256,'Assisted extracted donor evidence differs');
 }else need(generation.schema==='queen.dental-crop-generation.v1'&&generation.status==='complete'&&generation.acquisition==='derived-mouth-crop-edit'&&generation.preparation.sha256===d.preparation.sha256&&generation.image.sha256===d.generatedRgb.sha256&&prep.source.sha256===d.sourceRgb.sha256,'Oral donor generation binding differs');
 const original=(await readJson(d.photoPreparation.path,{expected:d.photoPreparation})).value;
 need(original.inputs.input.sha256===sourcePhotoSha256,'Oral donor original preparation differs');
 const evidence=(await readJson(d.evidence.path,{expected:d.evidence})).value;
 const measurement=(await readJson(d.measurement.path,{expected:d.measurement})).value;
 need(evidence.upperCrown.sourceSha256===measurement.rgb.sha256,'Oral donor measurements differ');records.push(await fileRecord(measurement.rgb.path,{expected:measurement.rgb}));
 need(Object.keys(d.layers).sort().join(',')==='lower,tissue,upper','Exactly three separate oral materials required');
 for(const r of Object.values(d.layers))records.push(await fileRecord(r.path,{expected:r}));
 return {record:bound.record,records,evidence,measuredRow:measurement,layerRecords:d.layers,provenance:{kind:'generated-oral-donor-v1',sourcePhotoSha256,sourceRgbSha256:d.sourceRgb.sha256,generatedRgbSha256:d.generatedRgb.sha256,generationSha256:d.generation.sha256,evidenceSha256:bound.record.sha256}};
}
