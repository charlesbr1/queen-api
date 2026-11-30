import sys
import unittest
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from head_matting import refine_gray_shadow_alpha


class GrayShadowMattingTests(unittest.TestCase):
    def test_gray_spill_touching_a_side_does_not_become_foreground_interior(self):
        image = np.full((768, 768, 3), 140, np.uint8)
        alpha = np.ones((768, 768), np.float32)
        refined = refine_gray_shadow_alpha(image, alpha)
        self.assertEqual(float(refined[767, 0]), 0.)
        self.assertEqual(float(refined[700, -1]), 0.)

    def test_gray_spill_is_cleaned_at_the_last_row_as_well_as_higher_up(self):
        image = np.full((768, 768, 3), 140, np.uint8)
        alpha = np.zeros((768, 768), np.float32)
        alpha[:, 200:600] = 1
        refined = refine_gray_shadow_alpha(image, alpha)
        np.testing.assert_array_equal(refined[500], refined[767])
        self.assertEqual(float(refined[767, 200]), 0.)

    def test_a_body_continuing_below_the_frame_is_not_faded(self):
        image = np.full((768, 768, 3), 140, np.uint8)
        alpha = np.ones((768, 768), np.float32)
        refined = refine_gray_shadow_alpha(image, alpha)
        self.assertEqual(float(refined[-1, 384]), 1.)
        self.assertEqual(float(refined[384, 384]), 1.)

    def test_dark_hair_and_chromatic_skin_keep_their_original_alpha(self):
        alpha = np.linspace(0, 1, 768, dtype=np.float32)[None, :].repeat(768, axis=0)
        for bgr in ([20, 20, 20], [130, 165, 205]):
            image = np.empty((768, 768, 3), np.uint8)
            image[:] = bgr
            np.testing.assert_array_equal(refine_gray_shadow_alpha(image, alpha), alpha)


if __name__ == '__main__':
    unittest.main()
