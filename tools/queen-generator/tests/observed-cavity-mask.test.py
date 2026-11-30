"""A cavity trace excludes photographed vermilion without inventing material."""
import copy
from pathlib import Path
import sys
import unittest
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
from observed_cavity_mask import validate_contour, restrict_alpha


class ObservedCavityMaskTests(unittest.TestCase):
    def setUp(self):
        self.native = dict(path='/native.png', sha256='a'*64, bytes=100)
        self.contour = dict(kind='observed-native-cavity-contour-v1', native=self.native,
            sourceRgbSha256='b'*64, size=[32, 32], coordinateConvention='pixel-centres',
            interpolation='piecewise-linear', upper=[[3, 14], [14, 8], [28, 14]],
            lower=[[3, 14], [14, 24], [28, 14]], uncertaintyPx=1,
            annotationMethod='visual-native-boundary-trace')
        self.rgba = np.empty((32, 32, 4), np.uint8)
        self.rgba[:] = [173, 99, 111, 255]
        self.rgba[13:19, 9:17, :3] = [223, 214, 194]  # observed enamel
        self.rgba[16, 20, 3] = 77
        self.rgba[14, 12, 3] = 0
        self.centres = np.stack(np.meshgrid(np.arange(32), np.arange(32)), -1)

    def apply(self, value=None, **kwargs):
        u, l = validate_contour(value or self.contour, self.native, 'b'*64, [32, 32])
        return restrict_alpha(self.rgba, self.centres, np.eye(2), u, l, **kwargs)

    def test_only_alpha_changes_and_foreign_lip_is_excluded(self):
        out, premult, mask = self.apply()
        np.testing.assert_array_equal(out[..., :3], self.rgba[..., :3])
        self.assertTrue(np.all(out[..., 3] <= self.rgba[..., 3]))
        self.assertEqual(int(out[5, 14, 3]), 0)
        np.testing.assert_array_equal(out[13:19, 9:17], self.rgba[13:19, 9:17])
        self.assertEqual(int(out[16, 20, 3]), 77)
        self.assertEqual(int(out[14, 12, 3]), 0)
        self.assertTrue(np.any((mask > 0) & (mask < 255)))
        np.testing.assert_array_equal(premult[..., 3], out[..., 3])
        self.assertTrue(np.all(premult[..., :3] <= premult[..., 3:4]))

    def test_rotated_chart_footprint_has_the_same_native_coverage(self):
        u, l = validate_contour(self.contour, self.native, 'b'*64, [32, 32])
        a = restrict_alpha(self.rgba, self.centres, np.eye(2), u, l)[0]
        # Transposing the chart exchanges its two physical sampling steps.
        b = restrict_alpha(self.rgba.transpose(1, 0, 2).copy(), self.centres.transpose(1, 0, 2),
            np.array([[0., 1.], [1., 0.]]), u, l)[0]
        np.testing.assert_array_equal(a, b.transpose(1, 0, 2))

    def test_wrong_source_unreviewed_convention_and_invalid_geometry_fail(self):
        changes = [lambda c: c.update(sourceRgbSha256='c'*64),
            lambda c: c['native'].update(sha256='d'*64),
            lambda c: c.update(size=[31, 32]),
            lambda c: c.update(coordinateConvention='corner'),
            lambda c: c.update(interpolation='invented-fill'),
            lambda c: c.update(uncertaintyPx=float('nan')),
            lambda c: c.update(uncertaintyPx=True),
            lambda c: c['upper'][1].__setitem__(1, 26),
            lambda c: c['upper'][1].__setitem__(0, 2),
            lambda c: c['lower'][0].__setitem__(1, 15),
            lambda c: c['lower'][1].__setitem__(1, float('inf'))]
        for mutate in changes:
            c = copy.deepcopy(self.contour); mutate(c)
            with self.subTest(contour=c), self.assertRaises(ValueError):
                self.apply(c)

    def test_degenerate_or_nonfinite_sampling_fails(self):
        u, l = validate_contour(self.contour, self.native, 'b'*64, [32, 32])
        for centres, steps in [(self.centres, np.zeros((2, 2))),
                (np.full_like(self.centres, np.nan, dtype=float), np.eye(2))]:
            with self.assertRaises(ValueError):
                restrict_alpha(self.rgba, centres, steps, u, l)


if __name__ == '__main__':
    unittest.main()
