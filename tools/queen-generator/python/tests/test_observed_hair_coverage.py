import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fit_observed_hair_outline import record
from prepare_observed_hair_coverage import prepare


class NativeHairCoverageTests(unittest.TestCase):
    def fixture(self, root):
        def save(name, data):
            path=root/name
            if isinstance(data,np.ndarray):Image.fromarray(data).save(path)
            else:path.write_text(json.dumps(data))
            return record(path)
        labels=np.zeros((768,768),np.uint8);labels[50:735,60:710]=17;labels[180:620,240:520]=1
        source=save('source.png',np.full((768,768,3),150,np.uint8))
        alpha=np.where(labels>0,255,0).astype(np.uint8)
        rgba=np.dstack([np.full((768,768,3),150,np.uint8),alpha])
        matte=save('matte.json',dict(sourceNormalized=source,nativeAlpha=save('alpha.png',alpha),nativeRgba=save('rgba.png',rgba)))
        semantic=save('labels.png',labels)
        # Four vertices cover the reference chart without any material warp.
        coords=[.5,.5,767.5,.5,767.5,767.5,.5,767.5]
        projection=save('projection.json',dict(reference=coords,front=coords,indices=[0,1,2,0,2,3]))
        comparison=save('comparison.json',dict(source=source,irisUsed=False,sourceAnatomyWarp=False,apparentAngleErrorsDegrees=dict(yaw=0,pitch=0),uniformDisplaySimilarity=[[1,0,0],[0,1,0]]))
        spec=dict(kind='queen.observed-hair-coverage-input.v1',projection=projection,canthalComparison=comparison,nativeMatte=matte,sourceNormalized=source,actualLabels=semantic,sourceAlignedLabels=semantic,baseLabels=semantic,verticalSupport=[250,330,700,765])
        save('input.json',spec)
        return spec

    def test_native_alpha_is_not_confidence_and_protected_skin_is_exact_zero(self):
        with tempfile.TemporaryDirectory() as directory,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':directory}):
            root=Path(directory).resolve();self.fixture(root);report=prepare(root/'input.json',root/'output')
            confidence=np.array(Image.open(root/'output/confidence.png'))
            self.assertFalse(confidence[180:620,240:520].any())
            self.assertEqual(confidence[450,100],255)
            self.assertGreater(confidence[450,55],0)
            x,y,w,h=report['crop'];pixels=np.fromfile(report['pixels']['path'],np.uint8).reshape(h,w,4)
            self.assertEqual(pixels[450-y,55-x,3],0)
            self.assertEqual(pixels[450-y,100-x,3],255)

    def test_native_skin_ownership_excludes_mislabeled_shoulder_without_changing_alpha(self):
        with tempfile.TemporaryDirectory() as directory,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':directory}):
            root=Path(directory).resolve();spec=self.fixture(root)
            skin=np.zeros((768,768),np.uint8);skin[640:700,80:150]=255
            Image.fromarray(skin).save(root/'skin.png')
            ownership=dict(kind='queen.observed-native-skin-ownership.v1',sourceNormalized=spec['sourceNormalized'],nativeMatte=spec['nativeMatte'],role='exclude-native-skin-from-observed-hair-confidence',mask=record(root/'skin.png'))
            (root/'ownership.json').write_text(json.dumps(ownership));spec['nativeSkinOwnership']=record(root/'ownership.json');(root/'input.json').write_text(json.dumps(spec))
            report=prepare(root/'input.json',root/'output');confidence=np.array(Image.open(root/'output/confidence.png'))
            self.assertFalse(confidence[640:700,80:150].any())
            self.assertGreater(confidence[650,180],0)
            x,y,w,h=report['crop'];pixels=np.fromfile(report['pixels']['path'],np.uint8).reshape(h,w,4)
            self.assertEqual(pixels[650-y,100-x,3],255)

    def test_foreign_rgb_matte_is_refused_before_output(self):
        with tempfile.TemporaryDirectory() as directory,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':directory}):
            root=Path(directory).resolve();spec=self.fixture(root);m=json.loads(Path(spec['nativeMatte']['path']).read_text())
            rgba=np.array(Image.open(root/'rgba.png'));rgba[450,100,0]+=1;Image.fromarray(rgba).save(root/'changed.png');m['nativeRgba']=record(root/'changed.png');(root/'matte-changed.json').write_text(json.dumps(m));spec['nativeMatte']=record(root/'matte-changed.json');(root/'input-changed.json').write_text(json.dumps(spec))
            with self.assertRaisesRegex(ValueError,'Native RGB/matte changed'):prepare(root/'input-changed.json',root/'output')
            self.assertFalse((root/'output').exists())


if __name__=='__main__':unittest.main()
