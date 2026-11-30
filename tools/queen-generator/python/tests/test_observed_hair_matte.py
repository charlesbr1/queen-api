import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prepare_observed_hair_matte import semantic_background_plate, semantic_trimap, observed_background_trimap


class NativeSemanticPlateTests(unittest.TestCase):
    def test_hair_in_margin_is_excluded_without_relaxing_gray_evidence(self):
        image = np.full((768, 768, 3), 150, np.uint8)
        labels = np.zeros((768, 768), np.uint8)
        image[100:600, :60] = [35, 75, 120]
        labels[100:600, :60] = 17
        distance, evidence = semantic_background_plate(image, labels)
        self.assertEqual(evidence['saturationP95'], 0)
        self.assertGreater(float(distance[300, 30]), 15)
        self.assertLess(float(distance[300, 300]), 1e-6)
        self.assertEqual(evidence['neutralityLimitUnchanged'], 30)

    def test_colored_background_is_still_refused(self):
        image = np.full((768, 768, 3), [30, 80, 160], np.uint8)
        with self.assertRaisesRegex(ValueError, 'not medium neutral gray'):
            semantic_background_plate(image, np.zeros((768, 768), np.uint8))

    def test_semantic_trimap_keeps_boundary_uncertain_and_body_continuation(self):
        labels = np.zeros((768, 768), np.uint8)
        labels[100:, 100:650] = 17
        trimap = semantic_trimap(labels)
        self.assertEqual(trimap[384, 384], 1)
        self.assertEqual(trimap[767, 384], 1)
        self.assertEqual(trimap[384, 100], .5)
        self.assertEqual(trimap[384, 80], .5)
        self.assertEqual(trimap[384, 50], 0)
        with self.assertRaisesRegex(ValueError, 'Unresolved native'):
            semantic_trimap(np.zeros_like(labels))

    def test_observed_colored_background_is_not_forced_into_opaque_hair_seeds(self):
        image=np.full((768,768,3),[160,150,140],np.uint8);labels=np.zeros((768,768),np.uint8)
        labels[70:700,100:680]=17;image[70:700,100:680]=[40,70,100]
        labels[200:600,240:520]=1;image[200:600,240:520]=[100,140,190]
        image[300:500,110:114]=[160,150,140]
        trimap,evidence=observed_background_trimap(image,labels)
        self.assertEqual(trimap[400,112],0)
        self.assertEqual(trimap[400,160],1)
        self.assertEqual(trimap[384,384],1)
        self.assertFalse(evidence['neutralGrayClaim'])

    def test_native_color_line_releases_opaque_constraint_to_unknown_not_background(self):
        from recover_observed_hair_foreground import srgb_to_linear,linear_to_srgb
        bg=np.array([160,150,140],float);fg=np.array([40,70,100],float)
        image=np.full((768,768,3),bg,np.uint8);labels=np.zeros((768,768),np.uint8)
        labels[70:700,100:680]=17;image[70:700,100:680]=fg
        labels[200:600,240:520]=1;image[200:600,240:520]=[100,140,190]
        mixed=np.uint8(np.rint(linear_to_srgb(.5*srgb_to_linear(bg/255)+.5*srgb_to_linear(fg/255))*255))
        image[300:500,110:114]=mixed
        trimap,evidence=observed_background_trimap(image,labels,True)
        self.assertEqual(trimap[400,112],.5)
        self.assertEqual(trimap[400,160],1)
        self.assertEqual(trimap[384,384],1)
        self.assertGreater(evidence['colorLinePixels'],0)
        self.assertTrue(evidence['alphaNotAssignedByColorLine'])


if __name__ == '__main__':
    unittest.main()
