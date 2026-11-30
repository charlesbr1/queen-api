import unittest
import numpy as np
from source_subject_mask import merge_subject_support


class SourceSubjectMaskTest(unittest.TestCase):
    def test_recovers_hair_and_collar_without_erasing_strands_or_adding_detached_regions(self):
        alpha = np.zeros((120, 120), np.uint8)
        alpha[20:60, 35:85] = 255
        alpha[60:95, 35:85] = 24  # Real hair missed by the native segmentation.
        alpha[10:20, 60] = 120    # Fine strands outside parser support survive.
        labels = np.zeros_like(alpha)
        labels[20:95, 35:85] = 17
        labels[60:95, 35:85] = 16  # Hair/clothing seam must remain fully opaque.
        labels[65:100, 5:20] = 17  # Detached false hair cannot add coverage.
        labels[25:50, 90:110] = 1  # Detached parser foreground cannot add alpha.
        original = alpha.copy()
        refined, report = merge_subject_support(alpha, labels)
        self.assertEqual(refined[75, 60], 255)
        self.assertEqual(refined[12, 60], 120)
        self.assertEqual(refined[80, 10], 0)
        self.assertEqual(refined[35, 100], 0)
        self.assertTrue(np.array_equal(alpha, original))
        self.assertTrue(np.all(refined >= alpha))
        self.assertTrue(report['semanticBackgroundAlphaUnchanged'])
        self.assertEqual(report['acceptedSubjectComponents'], 1)

    def test_requires_aligned_valid_labels(self):
        alpha = np.zeros((50, 50), np.uint8)
        for labels in [np.zeros((51, 50), np.uint8), np.zeros((50, 50), float), np.full((50, 50), 19, np.uint8)]:
            with self.assertRaises(ValueError):
                merge_subject_support(alpha, labels)


if __name__ == '__main__':
    unittest.main()
