"""Native reviewed coverage, independent of the previous landmark mask."""
from pathlib import Path
import sys
import unittest
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import native_cavity_chart
import mouth_chart


class NativeCavityChartTests(unittest.TestCase):
    def setUp(self):
        self.rgb = np.empty((768, 768, 3), np.uint8)
        y, x = np.meshgrid(np.arange(768), np.arange(768), indexing='ij')
        self.rgb[..., 0] = x % 256
        self.rgb[..., 1] = y % 256
        self.rgb[..., 2] = (x + y) % 256
        self.frame = np.array([384., 384., 100., 0.])
        self.upper = np.array([[310., 384.], [340., 365.], [420., 365.], [458., 384.]])
        self.lower = np.array([[310., 384.], [340., 405.], [420., 405.], [458., 384.]])

    def extract(self, **change):
        args = dict(native_rgb=self.rgb, source_eyes=self.frame, reference_eyes=self.frame,
            head_frame=self.frame, source_frame=self.frame, grid_step=.01,
            upper=self.upper, lower=self.lower)
        args.update(change)
        return native_cavity_chart.extract(**args)

    def test_native_rgb_coverage_and_transparent_border(self):
        rgba, premultiplied, mask, info = self.extract()
        self.assertFalse(info['legacyLandmarkAlphaUsed'])
        self.assertFalse(info['commissureFrameClampApplied'])
        h, w = rgba.shape[:2]
        a, b, _, _ = info['bounds']
        x = a+(np.arange(w)+.5)*.01
        y = b+(np.arange(h)+.5)*.01
        native = mouth_chart.to_pixels(np.stack(np.meshgrid(x, y), -1), self.frame)
        np.testing.assert_array_equal(rgba[..., :3], mouth_chart.remap(self.rgb, native))
        np.testing.assert_array_equal(rgba[..., 3], mask)
        np.testing.assert_array_equal(premultiplied[..., 3], mask)
        self.assertTrue(np.all(premultiplied[..., :3] <= mask[..., None]))
        for edge in [mask[0], mask[-1], mask[:, 0], mask[:, -1]]:
            self.assertFalse(edge.any())
        # Photographed material beyond the obsolete +/- .5 mouth-frame range
        # must survive when the reviewed contour admits it.
        self.assertTrue(np.any((np.abs(x)[None, :] > .5) & (mask == 255)))

    def test_native_colour_is_sampled_once_at_the_declared_centres(self):
        rgb = np.empty((1536, 1536, 3), np.uint8)
        rgb[:, ::2] = [20, 40, 60]
        rgb[:, 1::2] = [220, 240, 160]
        upper, lower = (p*2+.5 for p in (self.upper, self.lower))
        rgba, _, _, info = self.extract(native_rgb=rgb, upper=upper, lower=lower)
        np.testing.assert_array_equal(rgba[..., :3], np.broadcast_to([120, 140, 110], rgba[..., :3].shape))
        self.assertAlmostEqual(info['nativePixelsPerTexel'], 2.)

    def test_common_grid_stays_fixed_when_contour_extent_grows(self):
        small = self.extract()
        upper, lower = self.upper.copy(), self.lower.copy()
        upper[0, 0] -= 4; lower[0, 0] -= 4
        large = self.extract(upper=upper, lower=lower)
        for result in (small, large):
            bounds = result[3]['bounds']
            self.assertAlmostEqual((bounds[0]+.005)/.01, round((bounds[0]+.005)/.01))
            self.assertAlmostEqual((bounds[1]+.005)/.01, round((bounds[1]+.005)/.01))
        self.assertLess(large[3]['bounds'][0], small[3]['bounds'][0])

    def test_subpixel_commissure_stays_inside_texture_after_alpha_trim(self):
        upper = np.array([[301.4, 384.], [310., 383.99], [340., 365.], [458., 384.]])
        lower = np.array([[301.4, 384.], [310., 384.01], [340., 405.], [458., 384.]])
        rgba, _, mask, info = self.extract(upper=upper, lower=lower)
        self.assertLessEqual(info['bounds'][0], (301.4-384.)/100.)
        self.assertFalse(mask[:, 0].any())
        np.testing.assert_array_equal(rgba[..., 3], mask)

    def test_invalid_frames_grid_and_allocation_limits_fail(self):
        for change in [dict(source_eyes=np.zeros(4)), dict(grid_step=float('nan')),
                dict(grid_step=1e-9), dict(grid_step=np.nextafter(0., 1.)),
                dict(native_rgb=self.rgb.astype(float)),
                dict(head_frame=np.array([10000., 10000., 100., 0.]))]:
            with self.subTest(change=list(change)), self.assertRaises(ValueError):
                self.extract(**change)


if __name__ == '__main__':
    unittest.main()
