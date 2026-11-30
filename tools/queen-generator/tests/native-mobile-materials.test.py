"""Native mobile lip observable and its atlas endpoints, without model calls."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from reviewed_lip_boundaries import load_reviewed_boundary, apply_reviewed_angular_boundaries
import lip_boundaries as lips
import mouth_chart as chart


class NativeMobileMaterials(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.root = Path(self.temp.name).resolve(); self.counter = 0
        p = self.root/'native.png'; Image.new('RGB', (768, 768), (121, 65, 73)).save(p)
        self.native = self.record(p); helper = self.write({'helper': True}); overlay = self.write({'overlay': True})
        self.trace = dict(kind='observed-native-mobile-labial-boundary-v1', native=self.native,
            sourceRgbSha256=self.native['sha256'], size=[768, 768], coordinateConvention='pixel-centres',
            pointDefinition='mobile-lip-oral-contents-occlusion', interpolation='piecewise-linear', contact=False,
            upper=[[290, 500], [320, 495], [350, 494], [380, 496], [410, 500]],
            lower=[[290, 500], [320, 524], [350, 532], [380, 526], [410, 500]],
            uncertaintyNativePx=2, commissureUncertaintyNativePx=3)
        self.review = dict(kind='observed-native-mobile-labial-review-v1', native=self.native,
            pointDefinition=self.trace['pointDefinition'], fullWidthVisuallyReviewed=True,
            commissuresVisuallyReviewed=True, supportAlphaUsedAsAnatomy=False,
            uncertaintyNativePx=2, commissureUncertaintyNativePx=3, overlay=overlay)
        normal = self.write(dict(schema='queen.assisted-photo-normalization.v1', operation='square-lanczos-to-768-v1',
            source=self.native, output=self.native, originalPreserved=True, creativeRetouch=False, helper=helper))
        self.row = dict(opening=1, width=0, reference=False, rgb=self.native,
            observedMobileLabialBoundary=dict(kind='reviewed-native-mobile-labial-chart-v1',
                sourceRgbSha256=self.native['sha256'], trace=None, review=None, normalization=normal,
                nativeSize=[768, 768], upper768=self.trace['upper'], lower768=self.trace['lower']))
        self.bind(self.row, self.trace, self.review)

    def tearDown(self):
        self.temp.cleanup()

    def record(self, p):
        b = p.read_bytes(); return dict(path=str(p), bytes=len(b), sha256=hashlib.sha256(b).hexdigest())

    def write(self, value):
        p = self.root/(str(self.counter)+'.json'); self.counter += 1; p.write_text(json.dumps(value)); return self.record(p)

    def bind(self, row, trace, review):
        boundary = row['observedMobileLabialBoundary']; boundary['trace'] = self.write(trace)
        reviewed = copy.deepcopy(review); reviewed['trace'] = boundary['trace']; boundary['review'] = self.write(reviewed)

    def test_native_replay_keeps_raw_photograph_and_measurement_exact(self):
        before = copy.deepcopy(self.row); raw = Path(self.native['path']).read_bytes()
        upper, lower = load_reviewed_boundary(self.row)
        np.testing.assert_array_equal(upper, self.trace['upper']); np.testing.assert_array_equal(lower, self.trace['lower'])
        self.assertEqual(self.row, before); self.assertEqual(Path(self.native['path']).read_bytes(), raw)
        for key, value in [('reference', True), ('opening', 0)]:
            row = copy.deepcopy(self.row); row[key] = value
            with self.assertRaises(ValueError): load_reviewed_boundary(row)

    def test_closed_native_contact_is_shared_exactly_including_the_reference_tile(self):
        trace = copy.deepcopy(self.trace); trace['contact'] = True
        trace['lower'] = copy.deepcopy(trace['upper'])
        row = copy.deepcopy(self.row); row['opening'] = 0; row['reference'] = True
        row['observedMobileLabialBoundary']['lower768'] = copy.deepcopy(trace['lower'])
        self.bind(row, trace, self.review)
        upper, lower = load_reviewed_boundary(row)
        np.testing.assert_array_equal(upper, lower)
        # A contact annotation cannot conceal even a small residual aperture.
        trace['lower'][2][1] += .001; self.bind(row, trace, self.review)
        with self.assertRaises(ValueError): load_reviewed_boundary(row)

    def test_alpha_relabelling_crossing_and_unreviewed_corners_are_refused(self):
        for change in [lambda t: t.__setitem__('pointDefinition', 'alpha-support'),
                       lambda t: t['lower'][2].__setitem__(1, 490),
                       lambda t: t['lower'][0].__setitem__(0, 291),
                       lambda t: t['upper'][2].__setitem__(0, 319),
                       lambda t: t.__setitem__('uncertaintyNativePx', 0)]:
            row = copy.deepcopy(self.row); trace = copy.deepcopy(self.trace); change(trace); self.bind(row, trace, self.review)
            with self.assertRaises(ValueError): load_reviewed_boundary(row)
        for key, value in [('supportAlphaUsedAsAnatomy', True), ('commissuresVisuallyReviewed', False)]:
            row = copy.deepcopy(self.row); review = copy.deepcopy(self.review); review[key] = value; self.bind(row, self.trace, review)
            with self.assertRaises(ValueError): load_reviewed_boundary(row)
        row = copy.deepcopy(self.row); row['observedMobileLabialBoundary']['upper768'][2][1] += .01
        with self.assertRaises(ValueError): load_reviewed_boundary(row)

    def test_texture_endpoints_use_the_mobile_transition_and_skip_photometric_guess(self):
        outer = np.array([[-.5, 0], *[(x, -.2) for x in np.linspace(-.4, .4, 9)], [.5, 0], *[(x, .4) for x in np.linspace(.4, -.4, 9)]])
        frame = np.array([350, 500, 120, 0]); inner = np.array([[-.5, 0], [-.25, -.1], [0, -.1], [.25, -.1], [.5, 0], [.25, .2], [0, .2], [-.25, .2]])
        reference = dict(frame=frame, outer20=outer, inner8=inner, canthalFrame=[350, 400, 200, 0])
        row = copy.deepcopy(self.row); row['vision'] = {'regions': {'outerLips': [[350, 500] for _ in range(14)], 'innerLips': chart.to_pixels(inner[[1, 2, 3, 5, 6, 7]], frame).tolist()}}
        landmarks = np.zeros((478, 3))
        landmarks[[33, 133], :2] = [250/768, 400/768]
        landmarks[[263, 362], :2] = [450/768, 400/768]
        row['landmarks'] = landmarks.tolist()
        row['vision']['regions']['outerLips'][13] = [290, 500]; row['vision']['regions']['outerLips'][7] = [410, 500]
        row['mouth'] = {'outer20': {'points': chart.to_pixels(outer, frame).tolist()}}
        image = np.full((768, 768, 3), [121, 65, 73], np.uint8)
        with patch.object(lips, 'audit_native_mobile_boundary', return_value={'diagnosticOnly': True}), patch.object(lips, 'refine', side_effect=AssertionError('No colour search may replace a reviewed native lip')):
            rgba, f, _, upper, lower, diagnostic = lips.lip_material(image, row, reference, reference)
        self.assertFalse(diagnostic['innerRefineApplied']); self.assertIn('reviewedNativeMobileBoundary', diagnostic)
        np.testing.assert_array_equal(rgba[:, :, :3], np.broadcast_to([121, 65, 73], rgba[:, :, :3].shape))
        for transition, branch in [(upper, self.trace['upper']), (lower, self.trace['lower'])]:
            pixels = chart.to_pixels(transition, f); source = np.asarray(branch)
            np.testing.assert_allclose(pixels[:, 1], np.interp(pixels[:, 0], source[:, 0], source[:, 1]), atol=1e-10)
        for col in (0, 255): self.assertEqual(upper[col, 1], lower[col, 1])

    def test_legacy_noop_is_exact_and_an_incomplete_new_input_cannot_override_raw_rows(self):
        raw = [{'rows': []} for _ in range(5)]
        self.assertIs(apply_reviewed_angular_boundaries(raw, None, None), raw)
        with self.assertRaises(ValueError): apply_reviewed_angular_boundaries(raw, {}, {})


    def test_reviewed_physical_coverage_keeps_real_subpixel_tissue_and_removes_detached_flanks(self):
        thickness = np.full(256, 3.)
        valid = np.zeros(256, bool); valid[28:229] = True
        thickness[29] = 0.  # A real terminal, with a disconnected flank at28.
        thickness[32] = 1.8004778717132017  # Native tissue, formerly colour-rejected.
        before = thickness.copy()
        alpha, interval = lips.continuous_native_coverage(thickness, valid)
        self.assertEqual(interval, [30, 228])
        self.assertEqual(int(alpha[28]), 0)
        self.assertEqual(int(alpha[29]), 0)  # No invented bridge.
        self.assertEqual(int(alpha[32]), 243)  # Fractional, never forced opaque.
        self.assertEqual(int(alpha[128]), 255)
        np.testing.assert_array_equal(thickness, before)
        self.assertTrue(np.all(alpha[~valid] == 0))

    def test_zero_central_tissue_cannot_be_repaired_by_covering_a_gap(self):
        thickness = np.full(256, 3.); thickness[128] = .5
        with self.assertRaises(ValueError):
            lips.continuous_native_coverage(thickness, np.ones(256, bool))
        thickness[128] = -2.  # A crossed edge cannot become positive through norm().
        with self.assertRaises(ValueError):
            lips.continuous_native_coverage(thickness, np.ones(256, bool))


if __name__ == '__main__': unittest.main()
