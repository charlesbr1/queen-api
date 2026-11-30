import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from oral_materials import floor_material, tongue_support, choose_tongue_source, atlas_partition

class OralFloorMaterial(unittest.TestCase):
    def candidate(self, colour, anchor=0, columns=64):
        pixels=np.zeros((128,256,4),dtype=np.uint8)
        pixels[72:82,128-columns//2:128+columns//2]=colour
        return dict(anchor=anchor,source=str(anchor),pixels=pixels,band=[.1,.18])

    def test_selects_observed_tissue_instead_of_an_empty_frontal_floor(self):
        dark=self.candidate([12,5,5,255]);tissue=self.candidate([110,60,58,255],anchor=1)
        donor,support=choose_tongue_source([dark,tissue])
        self.assertIs(donor,tissue);self.assertGreater(support,24)

    def test_preserves_good_frontal_material_on_equal_support(self):
        front=self.candidate([120,60,58,255]);side=self.candidate([105,55,53,255],anchor=1)
        self.assertIs(choose_tongue_source([front,side])[0],front)

    def test_rejects_missing_tissue_and_enamel(self):
        for colour in ([12,5,5,255],[220,210,195,255],[120,60,60,0]):
            with self.assertRaisesRegex(ValueError,'supported tissue'):
                choose_tongue_source([self.candidate(colour)])

    def test_filter_does_not_import_enamel_into_pink_tissue(self):
        raw=np.zeros((128,256,4),dtype=np.uint8);raw[60:90,90:160]=[110,50,45,255]
        raw[60:90,160:190]=[230,220,200,255]
        result=floor_material(raw)
        self.assertGreater(np.count_nonzero(result[:,:,3]>180),24)
        self.assertLessEqual(int(result[result[:,:,3]>180,:3].max()),110)

    def test_registered_lower_boundary_beyond_texture_preserves_measurement(self):
        measured = dict(splitY=.07924228880837131, lowerY=.4101115347138342,
                        cavityBand=[.08424228880837131,.3505550704508509])
        exported = atlas_partition(measured, -.25, .65)
        self.assertEqual(exported, dict(measured, lowerY=.4))
        self.assertEqual(measured['lowerY'], .4101115347138342)
        self.assertIsNot(exported['cavityBand'], measured['cavityBand'])

    def test_supported_partition_is_exact_including_atlas_boundary(self):
        for lower in [.14225292134963657, .4]:
            part = dict(splitY=.04413979756604215, lowerY=lower,
                        cavityBand=[.05,.14])
            self.assertEqual(atlas_partition(part,-.25,.65),part)

    def test_missing_split_tongue_or_lower_support_is_rejected(self):
        base = dict(splitY=.08,lowerY=.42,cavityBand=[.09,.35])
        for changed in [dict(splitY=-.251), dict(splitY=.401),
                        dict(splitY=.397), dict(lowerY=.084),
                        dict(cavityBand=[.09,.401]), dict(cavityBand=[-.251,.35]),
                        dict(cavityBand=[.09,.094]), dict(lowerY=float('nan'))]:
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                atlas_partition(dict(base,**changed),-.25,.65)

if __name__=='__main__':unittest.main()
