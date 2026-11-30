/** Admission of a provisional native alpha estimate, never a truth-mask claim. */
const need=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>a?.path===b?.path&&a?.sha256===b?.sha256&&a?.bytes===b?.bytes;
export const NATIVE_ALPHA_MODEL_SHA='7c22235f0925deba15d4d63e53afcb654c47055bbcd98f56e393ab2584007ed8';
const COMMIT='28165a451e4610c9d77cfdf925a94610bb2810fb';
export const NATIVE_ALPHA_CODE=Object.freeze({
 'src/__init__.py':'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
 'src/models/__init__.py':'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
 'src/models/backbones/__init__.py':'28a5fb95f7dcf9e365edbf42c6d2e8ea0ca4839e51fd7f11bd0547d2359fcd96',
 'src/models/backbones/mobilenetv2.py':'e3cc8ad6a9933ba18a17a62d5f887c64e0721240871ea8b48742fb9a8a2c3199',
 'src/models/backbones/wrapper.py':'41197be7eb96b8a60dc034b55d8c9340dd682a41441dcf2ce67238955dfa5607',
 'src/models/modnet.py':'2f26f5f0915d28bd059a998462b53195dfd33d11e78bd536c632aa1bb8885004',
});
const CODE=NATIVE_ALPHA_CODE;
export async function validateObservedNeuralAlpha(matte,source,{checked,json,checkedCode=checked}) {
 need(matte.kind==='queen.reviewed-native-portrait-alpha.v1'&&same(matte.sourceNormalized,source)&&matte.sourceRgbEdited===false&&matte.alphaModifiedAfterEstimation===false&&matte.semanticLabelsModifyAlpha===false&&matte.estimateIsGroundTruth===false&&matte.actualRendererReviewed===false&&matte.productionAccepted===false,'Native neural alpha admission policy differs');
 for(const key of ['input','tool','nativeAlpha','nativeRgba','nativeLabels'])await checked(matte[key]);
 const estimate=await json(matte.estimate),semantic=await json(matte.semanticPreparation),review=await json(matte.nativeReview);
 need(estimate.kind==='queen.native-portrait-alpha-estimate.v1'&&same(estimate.sourceNormalized,source)&&estimate.sourceRgbEdited===false&&estimate.photosUploaded===false&&estimate.estimateIsGroundTruth===false&&estimate.productionAccepted===false&&[512,768].includes(estimate.referenceSize),'Native neural estimate policy differs');
 need(same(estimate.nativeAlpha,matte.nativeAlpha)&&same(estimate.nativeRgba,matte.nativeRgba),'Native neural alpha payload differs');
 for(const key of ['input','tool','model','nativeAlpha','nativeRgba'])await checked(estimate[key]);
 need(estimate.model.sha256===NATIVE_ALPHA_MODEL_SHA,'Native neural model is not the pinned photographic model');
 const code=await json(estimate.codeReceipt);
 need(code.repository==='https://github.com/ZHKKKe/MODNet'&&code.commit===COMMIT&&code.license==='Apache-2.0'&&Array.isArray(estimate.codeFiles)&&estimate.codeFiles.length===Object.keys(CODE).length,'Native neural code provenance differs');
 for(const [relative,digest]of Object.entries(CODE)){
  const rows=estimate.codeFiles.filter(r=>r.path.endsWith('/'+relative));
  need(rows.length===1&&rows[0].sha256===digest&&code.files.some(r=>same(r,rows[0])),'Native neural code snapshot differs');
  const {path,sha256,bytes}=rows[0];await checkedCode({path,sha256,bytes});
 }
 need(semantic.kind==='queen.native-observed-hair-matte.v1'&&same(semantic.sourceNormalized,source)&&same(semantic.nativeLabels,matte.nativeLabels)&&semantic.sourceRgbEdited===false,'Native neural semantic ownership differs');
 for(const key of ['input','tool','parserCode','parserWeights','nativeLabels'])await checked(semantic[key]);
 need(review.kind==='queen.native-portrait-alpha-local-review.v1'&&same(review.estimate,matte.estimate)&&same(review.semanticPreparation,matte.semanticPreparation)&&review.darkAndLightBackgroundsReviewed===true&&review.nativeHairMassAndFineEdgesReviewed===true&&review.decision==='candidate-for-local-hair-coverage'&&review.estimateIsGroundTruth===false&&review.actualRendererReviewed===false&&review.productionAccepted===false&&Array.isArray(review.comparisons)&&review.comparisons.length>0,'Native neural alpha needs its bound provisional visual review');
 for(const record of review.comparisons)await checked(record);
}
