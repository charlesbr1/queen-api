import copy
import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import lower_incisal_2d as lower
from upper_incisal_2d import measure


class UpperIncisalTests(unittest.TestCase):
    def setUp(self):
        self.annotation = dict(xRange=[599, 625], yRange=[845, 855],
                               probeX=[608, 616], interincisalGapX=[611, 613])

    def photo(self):
        rgb = np.empty((1254, 1254, 3), np.uint8)
        rgb[:] = [180, 156, 143]
        rgb[850:] = [40, 22, 19]
        return rgb

    def test_negative_edge_localizes_and_preserves_native_rgb(self):
        rgb = self.photo()
        before = rgb.copy()
        result = measure(rgb, self.annotation)
        self.assertTrue(result['qualifiedNumerically'])
        self.assertLessEqual(abs(result['point'][1] - 849.5), .8125)
        self.assertEqual(result['point'][0], 612)
        self.assertEqual(result['contrastDirection'], 'negative')
        point = result['probes'][0]['neighbours'][2]
        self.assertGreater(point['aboveRGB'][0], point['belowRGB'][0])
        np.testing.assert_array_equal(rgb, before)
        self.assertFalse(result['oldCrownGateRequalified'])

    def test_opposite_polarity_is_not_an_upper_edge(self):
        self.assertFalse(measure(255 - self.photo(), self.annotation)['qualifiedNumerically'])
        self.assertTrue(lower.measure(255 - self.photo(), self.annotation)['qualifiedNumerically'])
        self.assertFalse(lower.measure(self.photo(), self.annotation)['qualifiedNumerically'])

    def test_coordinates_match_explicit_contrast_sign_identity(self):
        upper = measure(self.photo(), self.annotation)
        inverted = lower.measure(255 - self.photo(), self.annotation)
        self.assertEqual(upper['point'], inverted['point'])
        self.assertEqual([p['y'] for p in upper['curve']], [p['y'] for p in inverted['curve']])
        self.assertEqual(upper['policy'], inverted['policy'])

    def test_one_visible_central_edge_does_not_invent_the_other(self):
        rgb = self.photo()
        rgb[:, 613:] = [180, 156, 143]
        result = measure(rgb, self.annotation)
        self.assertFalse(result['qualifiedNumerically'])
        self.assertIsNone(result['point'])

    def test_competing_negative_edges_are_refused(self):
        rgb = self.photo()
        rgb[:] = 200
        rgb[848:] = 130
        rgb[852:] = 60
        self.assertFalse(measure(rgb, self.annotation)['qualifiedNumerically'])

    def test_flat_region_and_outside_edge_are_refused(self):
        rgb = self.photo()
        rgb[:] = 100
        self.assertFalse(measure(rgb, self.annotation)['qualifiedNumerically'])
        annotation = copy.deepcopy(self.annotation)
        annotation['yRange'] = [855, 865]
        self.assertFalse(measure(self.photo(), annotation)['qualifiedNumerically'])


if __name__ == '__main__':
    unittest.main()
