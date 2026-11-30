import json
from pathlib import Path
import sys
import unittest
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'python'), str(ROOT/'lib/portrait-build/python')]
from head_geometry import certified_target_adjustment
from observed_bank import certify_simplex_fields


class HairTargetTests(unittest.TestCase):
    def setUp(self):
        self.d = json.loads((ROOT/'tests/fixtures/alba-hair-target.json').read_text())

    def test_real_alba_folds_are_bounded_over_the_entire_interpolation_domain(self):
        d = self.d
        gain, target, audit = certified_target_adjustment(d, d, d['delta'])
        self.assertGreater(gain, .7)
        self.assertLess(gain, .8)
        self.assertLess(audit['requestedMinimumArea'], 0)
        self.assertGreater(audit['minimumArea'], .01)
        np.testing.assert_array_equal(target[0], np.array(d['target'], np.float32).reshape(target.shape)[0])
        reports = certify_simplex_fields(target, np.array(d['indices']).reshape(-1,3), np.array(d['controlTriangles']), 768)
        self.assertTrue(all(r['minimumArea'] > .01 for r in reports))
        # The accepted deformation remains a single coherent fit at every view.
        expected = (np.array(d['target'],np.float32).reshape(target.shape) + gain*np.array(d['delta'])).astype(np.float32)
        np.testing.assert_array_equal(target, expected)

    def test_valid_correction_and_neutral_support_remain_unchanged(self):
        d = self.d
        delta = np.array(d['delta'])*.1
        gain, _, _ = certified_target_adjustment(d, d, delta)
        self.assertEqual(gain, 1.)
        delta[0,0,0] = .001
        with self.assertRaises(ValueError):
            certified_target_adjustment(d, d, delta)


if __name__ == '__main__':
    unittest.main()
