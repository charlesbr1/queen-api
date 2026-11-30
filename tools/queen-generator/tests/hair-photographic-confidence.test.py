"""Native offline unit checks for angular strand correspondence."""
import importlib.util
from pathlib import Path
import unittest
import numpy as np

file=Path(__file__).resolve().parents[1]/'lib/portrait-build/python/appearance_materials.py'
spec=importlib.util.spec_from_file_location('appearance_materials',file)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class HairPhotographicConfidence(unittest.TestCase):
    def setUp(self):
        y,x=np.mgrid[:96,:96];light=105+30*np.sin(x*.55)+15*np.sin((x+y*.25)*.19)
        self.photo=np.repeat(light[...,None],3,axis=2).astype(np.float32)

    def test_same_strands_survive_exposure_and_contrast_change(self):
        result=module.hair_photographic_confidence(self.photo,self.photo*1.12+9)
        self.assertTrue(np.all(result[16:-16,16:-16]>.99))

    def test_misaligned_and_opposite_strands_cannot_create_double_ridges(self):
        inverse=210-self.photo
        shifted=np.roll(self.photo,6,axis=1)
        self.assertLess(module.hair_photographic_confidence(self.photo,inverse).max(),1e-6)
        self.assertLess(module.hair_photographic_confidence(self.photo,shifted)[16:-16,16:-16].mean(),.02)

    def test_flat_texture_is_not_evidence_and_bounds_are_finite(self):
        flat=np.full_like(self.photo,120)
        result=module.hair_photographic_confidence(flat,flat)
        self.assertEqual(result.max(),0)
        result=module.hair_photographic_confidence(self.photo,self.photo)
        self.assertTrue(np.isfinite(result).all())
        self.assertTrue(np.all((result>=0)&(result<=1)))
        with self.assertRaises(ValueError):module.hair_photographic_confidence(self.photo,self.photo[:32])

if __name__=='__main__':unittest.main()
