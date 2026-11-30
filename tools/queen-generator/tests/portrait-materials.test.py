"""Photographic regressions: pink reflections are not teeth; hair is not skin."""
import json
import sys
import unittest
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lib/portrait-build/python'))
from calibrate import lower_arch, lower_floor
from enamel import classify
from portrait_matte import studio_trimap
from appearance_materials import supported_hair_colour, hair_chart_confidence


class Materials(unittest.TestCase):
    def observation(self, name):
        root = ROOT / 'tests/fixtures/oral-enamel'
        row = json.loads((root / (name + '.json')).read_text())
        row['rgb']['path'] = str(root / row['rgb']['path'])
        return row

    def test_wet_pink_reflection_cannot_qualify_as_lower_teeth(self):
        with self.assertRaisesRegex(ValueError, 'enamel|crown'):
            lower_arch(self.observation('pink-highlight'))

    def test_observed_lower_enamel_remains_usable(self):
        measured = lower_floor(self.observation('lower-enamel'))
        self.assertGreaterEqual(measured['validColumns'], measured['columns'] / 2)
        self.assertGreater(measured['separationPixels'], 1)

    def test_shadowed_enamel_keeps_its_colour_but_pink_glints_do_not(self):
        reference = dict(chroma=[.10, .13], green=190)
        self.assertEqual(classify([[120,108,104], [174,144,137], [230,151,160]], reference).tolist(), [True,False,False])

    def test_hair_trimap_protects_skin_and_white_strands(self):
        rgb = np.full((128,128,3), 128, np.uint8)
        alpha = np.zeros((128,128), np.uint8)
        labels = np.zeros_like(alpha)
        rgb[20:115,30:100] = [225,217,196]
        alpha[20:115,30:100] = 255
        labels[20:115,30:100] = 17
        # Skin deliberately matches the background: semantics must protect it.
        rgb[50:95,50:85] = 128
        labels[50:95,50:85] = 1
        trimap, eligible, _ = studio_trimap(rgb, alpha, labels)
        self.assertFalse(eligible[65,65])
        self.assertEqual(trimap[65,65], 1)
        self.assertEqual(trimap[35,60], 1)
        self.assertEqual(trimap[10,10], 0)

    def test_opaque_thin_hair_keeps_evidence_while_real_background_gap_is_removed(self):
        rgb = np.full((128, 128, 3), 160, np.uint8)
        alpha = np.zeros((128, 128), np.uint8)
        labels = np.zeros_like(alpha)
        alpha[30:115, 20:85] = 255
        labels[alpha > 0] = 17
        rgb[alpha > 0] = 25
        # A photographed crown tip narrower than the previous 9px erosion.
        alpha[37:41, 85:102] = 255
        labels[37:41, 85:102] = 17
        rgb[37:41, 85:102] = 30
        # An overinclusive native matte contains a genuine studio-colour gap
        # connected to the exterior; retaining the tip must not fill this gap.
        alpha[65:72, 80:90] = 255
        labels[65:72, 80:90] = 17
        rgb[65:72, 80:90] = 160
        trimap, eligible, _ = studio_trimap(rgb, alpha, labels)
        self.assertTrue(eligible[38, 96])
        self.assertEqual(trimap[38, 96], 1)
        self.assertEqual(trimap[68, 83], 0)
        self.assertEqual(trimap[10, 10], 0)

    def test_background_estimate_does_not_absorb_a_soft_gray_strand(self):
        rgb = np.full((128, 128, 3), 160, np.uint8)
        alpha = np.zeros((128, 128), np.uint8)
        labels = np.zeros_like(alpha)
        alpha[30:115, 20:85] = 255
        labels[alpha > 0] = 17
        rgb[alpha > 0] = 25
        # A gray strand blends with the studio background at the dark edge.
        # Blurring the whole photograph into the empty sample falsely called
        # this exact boundary background; it must remain a solver unknown.
        alpha[40:90, 85:87] = 200
        labels[40:90, 85:87] = 17
        rgb[40:90, 85:87] = 135
        trimap, _, _ = studio_trimap(rgb, alpha, labels)
        self.assertEqual(trimap[60, 86], .5)
        self.assertEqual(trimap[60, 95], 0)

    def test_unobserved_angular_rgb_cannot_reappear_in_rear_hair(self):
        fixture=json.loads((ROOT/'tests/fixtures/alba-rear-hair.json').read_text())
        source=np.array([r['frontal'] for r in fixture['pixels']],np.uint8)[None,:,:]
        angular=np.array([r['angular'] for r in fixture['pixels']],np.uint8)[None,:,:]
        result=supported_hair_colour(source,angular)
        self.assertTrue(np.array_equal(result,source[:,:,:3]))
        # Bright backdrop colours were present under zero angular confidence.
        self.assertGreater(float(np.mean(angular[:,:,:3].astype(float)-result)),60)
        # A supported bright strand must retain its own colour, including white hair.
        angular[:,:,3]=255
        self.assertTrue(np.array_equal(supported_hair_colour(source,angular),angular[:,:,:3]))

    def test_actual_braid_chart_rejects_streaks_and_retains_observed_detail(self):
        with np.load(ROOT/'tests/fixtures/amara-hair-chart.npz') as fixture:
            labels=fixture['labels']==17
            bad=hair_chart_confidence(fixture['bad'],labels)
            good=hair_chart_confidence(fixture['good'],labels)
        self.assertLess(float(bad.mean()),.03)
        self.assertGreater(float(good.mean()),.5)

    def test_hair_chart_requires_real_correspondence_not_similar_colour(self):
        yy,xx=np.mgrid[:80,:80].astype(np.float32)
        uv=np.dstack([xx+80,yy+80])
        hair=np.ones((256,256),bool)
        self.assertGreater(hair_chart_confidence(uv,hair)[40,40],.99)
        hair[100:140,100:140]=False
        self.assertEqual(hair_chart_confidence(uv,hair)[40,40],0)
        for invalid in [np.dstack([200-xx,yy+80]),np.dstack([xx*4+20,yy*.25+80]),uv+1000,uv*np.nan]:
            self.assertEqual(float(hair_chart_confidence(invalid,np.ones_like(hair)).max()),0)


if __name__ == '__main__':
    unittest.main()
