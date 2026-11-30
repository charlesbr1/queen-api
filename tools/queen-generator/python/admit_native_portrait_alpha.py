"""Bind a reviewed neural alpha estimate to independent native semantic ownership.

Admission is local and provisional. Neither an estimator nor its review is a
claim of ground-truth alpha or acceptance of the eventual renderer.
"""
import argparse,json,os
from pathlib import Path
import numpy as np
from PIL import Image
from fit_observed_hair_outline import checked,record,need
from estimate_native_portrait_alpha import MODEL_SHA,CODE_COMMIT,CODE_FILES


def prepare(file,output):
    file,output=Path(file).resolve(),Path(output).resolve()
    scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh offline admission output required')
    spec=json.loads(file.read_text())
    need(spec['kind']=='queen.reviewed-native-portrait-alpha-input.v1','Explicit reviewed estimate input required')
    estimate=json.loads(checked(spec['estimate']).read_text())
    semantic=json.loads(checked(spec['semanticPreparation']).read_text())
    review=json.loads(checked(spec['nativeReview']).read_text())
    need(estimate['kind']=='queen.native-portrait-alpha-estimate.v1' and estimate['estimateIsGroundTruth'] is False and estimate['sourceRgbEdited'] is False and estimate['photosUploaded'] is False and estimate['productionAccepted'] is False,'Unqualified local estimate required')
    need(estimate['model']['sha256']==MODEL_SHA,'Pinned photographic model required');checked(estimate['model'])
    code=json.loads(checked(estimate['codeReceipt']).read_text())
    need(code['commit']==CODE_COMMIT and code['repository']=='https://github.com/ZHKKKe/MODNet' and code['license']=='Apache-2.0','Pinned official code provenance differs')
    need(len(estimate['codeFiles'])==len(CODE_FILES),'Complete model code required')
    for relative,digest in CODE_FILES.items():
        rows=[r for r in estimate['codeFiles'] if r['path'].endswith('/'+relative)]
        need(len(rows)==1 and rows[0]['sha256']==digest,'Pinned model source differs')
        checked({k:rows[0][k]for k in ['path','sha256','bytes']})
    for key in ['input','tool','nativeAlpha','nativeRgba']:checked(estimate[key])
    need(semantic['kind']=='queen.native-observed-hair-matte.v1' and semantic['sourceNormalized']==estimate['sourceNormalized'] and semantic['sourceRgbEdited'] is False,'Independent native semantic source differs')
    for key in ['input','tool','parserCode','parserWeights','nativeLabels']:checked(semantic[key])
    need(review['kind']=='queen.native-portrait-alpha-local-review.v1' and review['estimate']==spec['estimate'] and review['semanticPreparation']==spec['semanticPreparation'] and review['darkAndLightBackgroundsReviewed'] is True and review['nativeHairMassAndFineEdgesReviewed'] is True and review['decision']=='candidate-for-local-hair-coverage' and review['estimateIsGroundTruth'] is False and review['actualRendererReviewed'] is False and review['productionAccepted'] is False,'Bound provisional native review required')
    for board in review['comparisons']:checked(board)
    need(len(review['comparisons'])>0,'Native visual comparison required')
    rgb=np.array(Image.open(checked(estimate['sourceNormalized'])).convert('RGB'))
    rgba=np.array(Image.open(checked(estimate['nativeRgba'])))
    alpha=np.array(Image.open(checked(estimate['nativeAlpha'])))
    labels=np.array(Image.open(checked(semantic['nativeLabels'])))
    need(rgb.shape==(768,768,3) and rgba.shape==(768,768,4) and alpha.shape==labels.shape==(768,768),'Native aligned source required')
    need(np.array_equal(rgba[:,:,:3],rgb) and np.array_equal(rgba[:,:,3],alpha),'Native RGB or estimated alpha changed')
    need(labels.dtype==np.uint8 and labels.max()<=18,'Native semantic classes differ')
    output.mkdir();(output/'admission-snapshot.py').write_bytes(Path(__file__).read_bytes())
    result=dict(kind='queen.reviewed-native-portrait-alpha.v1',input=record(file),tool=record(output/'admission-snapshot.py'),estimate=spec['estimate'],semanticPreparation=spec['semanticPreparation'],nativeReview=spec['nativeReview'],sourceNormalized=estimate['sourceNormalized'],nativeAlpha=estimate['nativeAlpha'],nativeRgba=estimate['nativeRgba'],nativeLabels=semantic['nativeLabels'],sourceRgbEdited=False,alphaModifiedAfterEstimation=False,semanticLabelsModifyAlpha=False,estimateIsGroundTruth=False,actualRendererReviewed=False,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(result,indent=2)+'\n');return result

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--input',required=True);p.add_argument('--output',required=True);a=p.parse_args();print(json.dumps(prepare(a.input,a.output)))
