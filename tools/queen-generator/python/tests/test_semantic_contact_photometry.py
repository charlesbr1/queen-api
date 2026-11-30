import sys,tempfile,unittest
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fit_observed_hair_outline import record
from source_photometry import transform
from prepare_observed_contact_photo import native_skin_contact_confidence
from prepare_observed_inner_hairline import native_skin_contact_confidence as inner_confidence

class SemanticContactTests(unittest.TestCase):
    def test_native_hair_and_ears_own_material_but_old_hair_and_neck_do_not(self):
        actual=np.full((64,64),1,np.uint8);source=actual.copy()
        actual[32:]=14;source[32:]=14
        actual[:,0:10]=17
        source[:,54:]=17
        source[12:20,20:25]=7
        policy=dict(kind='observed-hair-ear-contact-ownership-v2',fullContactPixels=0,preserveInteriorPixels=4)
        p=native_skin_contact_confidence(actual,source,policy)
        self.assertEqual(p[40,5],0) # obsolete rendered lock over native neck
        self.assertEqual(p[31,32],0) # skin/neck is not a photographic contact
        self.assertEqual(p[16,22],1) # native ear
        self.assertEqual(p[40,60],1) # native hair
        self.assertTrue(np.all((p>=0)&(p<=1)))
        np.testing.assert_array_equal(p,inner_confidence(actual,source,policy))
        with self.assertRaises(ValueError):native_skin_contact_confidence(actual,source,dict(policy,preserveInteriorPixels=24))

    def test_semantic_photometry_keeps_unselected_skin_rgb_and_bound_labels(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve();labels=np.full((64,64),1,np.uint8);labels[:,40:]=17
            file=root/'labels.png';Image.fromarray(labels).save(file)
            rgb=np.full((64,64,3),[120,100,80],np.uint8)
            group=dict(classes=[17],gains=[.8,1,1.2],preserveLuminance=True)
            policy=dict(kind='linear-srgb-semantic-diagonal-v1',labels=record(file),featherPixels=2,groups=[group])
            out=transform(rgb,policy)
            np.testing.assert_array_equal(out[:,:20],rgb[:,:20]);self.assertTrue(np.any(out[:,55:]!=rgb[:,55:]))
            with self.assertRaises(ValueError):transform(rgb,dict(policy,groups=[group,group]))
            with self.assertRaises(ValueError):transform(rgb,dict(policy,groups=[dict(group,gains=['1',1,1])]))
            with self.assertRaises(ValueError):transform(rgb.astype(float),policy)
            labels[0,0]=17;Image.fromarray(labels).save(file)
            with self.assertRaises(ValueError):transform(rgb,policy)

    def test_independent_skin_exposure_does_not_use_hair_chroma(self):
        with tempfile.TemporaryDirectory() as d:
            file=Path(d).resolve()/'labels.png';Image.fromarray(np.full((64,64),14,np.uint8)).save(file)
            rgb=np.full((64,64,3),128,np.uint8)
            policy=dict(kind='linear-srgb-semantic-diagonal-v1',labels=record(file),featherPixels=2,groups=[dict(classes=[1,7,8,14],gains=[.5,.5,.5],preserveLuminance=False)])
            out=transform(rgb,policy);self.assertTrue(np.all(out==92))

if __name__=='__main__':unittest.main()
