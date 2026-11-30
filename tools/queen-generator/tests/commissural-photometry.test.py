import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
from commissural_tissue import exposed_rgb


class ExteriorExposure(unittest.TestCase):
    def test_identity_retains_all_eight_bit_codes_and_black(self):
        pixels = np.repeat(np.arange(256, dtype=np.uint8)[:, None, None], 3, axis=2)
        np.testing.assert_array_equal(exposed_rgb(pixels, [1, 1, 1]), pixels)
        np.testing.assert_array_equal(exposed_rgb(np.zeros((1, 1, 3), np.uint8), [.5, .7, .9]), 0)

    def test_exposure_acts_in_linear_light_and_preserves_channel_order(self):
        # Half linear exposure of code128 is code92, not code64.
        np.testing.assert_array_equal(exposed_rgb(np.full((1, 1, 3), 128, np.uint8), [.5, 1, .25]), [[[92, 128, 66]]])

    def test_clipping_is_refused_instead_of_flattening_acquired_highlights(self):
        with self.assertRaisesRegex(ValueError, 'clip'):
            exposed_rgb(np.full((1, 1, 3), 255, np.uint8), [1.01, 1, 1])


if __name__ == '__main__':
    unittest.main()
