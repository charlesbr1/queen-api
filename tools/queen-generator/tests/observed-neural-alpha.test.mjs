import test from 'node:test';
import assert from 'node:assert/strict';
import {validateObservedNeuralAlpha,NATIVE_ALPHA_MODEL_SHA,NATIVE_ALPHA_CODE} from '../lib/portrait-build/observed-neural-alpha.mjs';
function fixture(){
 const record=name=>({path:'/synthetic/'+name,sha256:'a'.repeat(64),bytes:1});
 const source=record('source'),alpha=record('alpha'),rgba=record('rgba'),labels=record('labels');
 const files=Object.entries(NATIVE_ALPHA_CODE).map(([p,sha256])=>({...record(p),sha256}));
 const code={repository:'https://github.com/ZHKKKe/MODNet',commit:'28165a451e4610c9d77cfdf925a94610bb2810fb',license:'Apache-2.0',files};
 const estimate={kind:'queen.native-portrait-alpha-estimate.v1',sourceNormalized:source,sourceRgbEdited:false,photosUploaded:false,estimateIsGroundTruth:false,productionAccepted:false,referenceSize:768,nativeAlpha:alpha,nativeRgba:rgba,input:record('estimate-input'),tool:record('estimate-tool'),model:{...record('model'),sha256:NATIVE_ALPHA_MODEL_SHA},codeReceipt:record('code'),codeFiles:structuredClone(files)};
 const semantic={kind:'queen.native-observed-hair-matte.v1',sourceNormalized:source,nativeLabels:labels,sourceRgbEdited:false,...Object.fromEntries(['input','tool','parserCode','parserWeights'].map(k=>[k,record('semantic-'+k)]))};
 const matte={kind:'queen.reviewed-native-portrait-alpha.v1',sourceNormalized:source,sourceRgbEdited:false,alphaModifiedAfterEstimation:false,semanticLabelsModifyAlpha:false,estimateIsGroundTruth:false,actualRendererReviewed:false,productionAccepted:false,nativeAlpha:alpha,nativeRgba:rgba,nativeLabels:labels,input:record('admission-input'),tool:record('admission-tool'),estimate:record('estimate'),semanticPreparation:record('semantic'),nativeReview:record('review')};
 const review={kind:'queen.native-portrait-alpha-local-review.v1',estimate:matte.estimate,semanticPreparation:matte.semanticPreparation,darkAndLightBackgroundsReviewed:true,nativeHairMassAndFineEdgesReviewed:true,decision:'candidate-for-local-hair-coverage',estimateIsGroundTruth:false,actualRendererReviewed:false,productionAccepted:false,comparisons:[record('board')]};
 const rows=new Map([['estimate',estimate],['semantic',semantic],['code',code],['review',review]].map(([k,v])=>['/synthetic/'+k,v]));
 const checkedRows=[];
 const io={checked:async r=>{assert.ok(r?.path&&r.sha256&&r.bytes);checkedRows.push(r.path);return r;},json:async r=>{await io.checked(r);assert.ok(rows.has(r.path));return rows.get(r.path);}};
 return {matte,source,estimate,semantic,code,review,checkedRows,run:()=>validateObservedNeuralAlpha(matte,source,io)};
}
test('reviewed neural alpha keeps independent semantic ownership and checks all pinned inputs',async()=>{
 const f=fixture();await f.run();for(const p of ['model','board','semantic-parserCode','semantic-parserWeights','src/models/modnet.py'])assert.ok(f.checkedRows.includes('/synthetic/'+p));
});
test('a foreign model, modified code or incomplete code list cannot inherit a review',async()=>{
 for(const change of [f=>f.estimate.model.sha256='b'.repeat(64),f=>f.estimate.codeFiles[0].sha256='b'.repeat(64),f=>f.estimate.codeFiles.pop(),f=>f.code.commit='wrong']){const f=fixture();change(f);await assert.rejects(f.run());}
});
test('source, alpha and semantic labels remain independently bound',async()=>{
 for(const change of [f=>f.estimate.nativeAlpha={...f.matte.nativeAlpha,sha256:'b'.repeat(64)},f=>f.semantic.sourceNormalized={...f.source,sha256:'b'.repeat(64)},f=>f.semantic.nativeLabels={...f.matte.nativeLabels,sha256:'b'.repeat(64)},f=>f.matte.alphaModifiedAfterEstimation=true]){const f=fixture();change(f);await assert.rejects(f.run());}
});
test('candidate admission cannot claim truth, renderer acceptance, or skip both-background review',async()=>{
 for(const change of [f=>f.matte.estimateIsGroundTruth=true,f=>f.review.actualRendererReviewed=true,f=>f.review.productionAccepted=true,f=>f.review.darkAndLightBackgroundsReviewed=false,f=>f.review.comparisons=[],f=>f.review.estimate={...f.matte.estimate,sha256:'b'.repeat(64)}]){const f=fixture();change(f);await assert.rejects(f.run());}
});
