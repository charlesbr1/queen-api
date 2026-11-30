"""Native common-chart contracts, independent of any subject photograph."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import photographic_oral_scene as scene


class NativeOralSceneTests(unittest.TestCase):
    def test_native_chart_identity_includes_each_sampling_transform(self):
        args = [np.array([380., 300., 180., 5.]), np.array([384., 310., 190., 0.]), np.array([384., 540., 110., 1.]), (1254, 1254, 3)]
        proof, digest = scene.native_chart_binding(*args)
        self.assertEqual(scene.native_chart_binding(*copy.deepcopy(args)), (proof, digest))
        for index in range(3):
            changed = copy.deepcopy(args); changed[index][0] += .001
            self.assertNotEqual(scene.native_chart_binding(*changed)[1], digest)
        changed = copy.deepcopy(args); changed[3] = (1024, 1024, 3)
        self.assertNotEqual(scene.native_chart_binding(*changed)[1], digest)

    def test_anatomical_frame_and_native_sampling_ignore_gaze(self):
        landmarks = np.zeros((478, 3))
        landmarks[33, :2], landmarks[133, :2] = [200/768, 300/768], [280/768, 320/768]
        landmarks[263, :2], landmarks[362, :2] = [400/768, 340/768], [480/768, 360/768]
        landmarks[468, :2], landmarks[473, :2] = [.31, .4], [.57, .45]
        row = dict(landmarks=landmarks.tolist())
        eyes = scene.canthal_frame(row)
        np.testing.assert_array_equal(eyes, [340., 330., 200., 40.])
        # Both irises and their contour points may move without translating,
        # rotating or resizing teeth/tongue in the anatomical common chart.
        shifted = copy.deepcopy(row)
        for i in range(468, 478):
            shifted['landmarks'][i][:2] = [.75 + (i-468)*.001, .6]
        moved = scene.canthal_frame(shifted)
        np.testing.assert_array_equal(moved, eyes)
        source = np.array([[330., 450.], [350., 470.]])
        np.testing.assert_array_equal(
            scene.head_points(source, eyes, self.frame, self.frame),
            scene.head_points(source, moved, self.frame, self.frame))
        original = self.extract(source_eyes=eyes)
        changed = self.extract(source_eyes=moved)
        np.testing.assert_array_equal(original[0], changed[0])
        np.testing.assert_array_equal(original[1], changed[1])
        self.assertEqual(original[2], changed[2])

    def test_canthal_frame_requires_observable_anatomical_corners(self):
        row = dict(landmarks=np.zeros((478, 3)).tolist())
        row['landmarks'][468][:2], row['landmarks'][473][:2] = [.3, .4], [.7, .4]
        with self.assertRaisesRegex(ValueError, 'Unobservable interocular'):
            scene.canthal_frame(row)

    def setUp(self):
        self.frame = np.array([384., 384., 100., 0.])
        self.rgb = np.zeros((768, 768, 3), dtype=np.uint8)
        self.rgb[:] = [91, 147, 213]
        self.mask = np.zeros((768, 768), dtype=np.float32)
        self.mask[373:396, 369:400] = 1
        self.mask[375:379, 371:376] = .25
        self.mask[381:387, 381:387] = 0

    def extract(self, **overrides):
        values = dict(native_rgb=self.rgb, measured_mask=self.mask,
                      source_eyes=self.frame, reference_eyes=self.frame,
                      head_frame=self.frame, source_frame=self.frame, grid_step=.01)
        values.update(overrides)
        return scene.extract_native_chart(**values)

    def test_coverage_holes_color_and_premultiplication_are_preserved(self):
        rgba, premultiplied, stats = self.extract()
        self.assertEqual(stats['nonzeroAlphaPixels'], int((self.mask > 0).sum()))
        self.assertEqual(stats['partialAlphaPixels'], 20)
        bounds = stats['bounds']
        for iy in range(rgba.shape[0]):
            for ix in range(rgba.shape[1]):
                # External bounds locate texel centres without a hidden offset.
                x = round(384 + 100 * (bounds[0] + (ix + .5) * .01))
                y = round(384 + 100 * (bounds[1] + (iy + .5) * .01))
                self.assertEqual(int(rgba[iy, ix, 3]), round(float(self.mask[y, x]) * 255))
                np.testing.assert_array_equal(rgba[iy, ix, :3], [91, 147, 213])
        np.testing.assert_array_equal(premultiplied[:, :, 3], rgba[:, :, 3])
        self.assertTrue(np.all(premultiplied[:, :, :3] <= premultiplied[:, :, 3:4]))
        self.assertTrue(np.all(premultiplied[rgba[:, :, 3] == 0] == 0))
        self.assertTrue(np.all(rgba[0, :, 3] == 0) and np.all(rgba[-1, :, 3] == 0))
        self.assertTrue(np.all(rgba[:, 0, 3] == 0) and np.all(rgba[:, -1, 3] == 0))
        self.assertAlmostEqual(bounds[2] - bounds[0], rgba.shape[1] * .01)
        self.assertAlmostEqual(bounds[3] - bounds[1], rgba.shape[0] * .01)

    def test_native_high_frequency_pixels_are_not_taken_from_normalized_image(self):
        native = np.zeros((1536, 1536, 3), dtype=np.uint8)
        native[:, ::2] = [0, 20, 40]
        native[:, 1::2] = [200, 220, 240]
        rgba, _, stats = self.extract(native_rgb=native)
        # Every integer measured coordinate maps to native 2*x+.5: the
        # interpolated colour is exactly the average of these native pairs.
        np.testing.assert_array_equal(rgba[:, :, :3], np.broadcast_to([100, 120, 140], rgba[:, :, :3].shape))
        self.assertAlmostEqual(stats['nativePixelsPerTexel'], 2.)

    def test_common_frame_removes_source_translation_rotation_and_scale(self):
        source_eyes = np.array([200., 300., 0., 120.])
        reference_eyes = np.array([400., 350., 150., 0.])
        head = np.array([400., 500., 100., 0.])
        # Source point 60 pixels to the left is .5 below the eye in its
        # rotated frame. Reference point is [400,425], i.e. head [0,-.75].
        mapped = scene.head_points(np.array([140., 300.]), source_eyes, reference_eyes, head)
        np.testing.assert_allclose(mapped, [0., -.75], atol=1e-14)
        np.testing.assert_allclose(scene.source_points(mapped, source_eyes, reference_eyes, head), [140., 300.])

    def test_invalid_coverage_frames_and_unbounded_allocations_fail(self):
        for change in [dict(grid_step=0), dict(grid_step=float('nan')), dict(grid_step=1e-8),
                       dict(source_eyes=np.zeros(4)), dict(measured_mask=np.full((768, 768), np.nan)),
                       dict(measured_mask=np.zeros((768, 768))), dict(native_rgb=self.rgb.astype(float))]:
            with self.subTest(change=list(change)), self.assertRaises(ValueError):
                self.extract(**change)

    def test_partition_binding_grid_and_lateral_crossings_are_explicit(self):
        p = dict(kind='observed-oral-partition-input-v1', space='neutral-head',
                 coordinateFrameKind=scene.COORDINATE_KIND,
                 sourceRgbSha256='a' * 64, baseRgbSha256='b' * 64,
                 upper=[[-.1, .2], [0., .1], [.1, .2]], lower=[[-.1, .1], [0., .3], [.1, .1]])
        self.assertEqual(scene.validate_partition(p, 'a' * 64, 'b' * 64)['lower'], p['lower'])
        for key, value in [('sourceRgbSha256', 'c' * 64), ('coordinateFrameKind', 'iris-registered-mouth-chart-v1'), ('lower', [[-.1, .1], [.01, .3], [.1, .1]]),
                           ('upper', [[-.1, .2], [0., float('nan')], [.1, .2]])]:
            candidate = copy.deepcopy(p)
            candidate[key] = value
            with self.assertRaises(ValueError):
                scene.validate_partition(candidate, 'a' * 64, 'b' * 64)

    def test_attachment_targets_require_evidence_and_acquired_states(self):
        view = dict(pose=[0, 0], canonicalObservation='teeth', upperAttachment=[0, .1],
                    upperAttachmentEvidenceSha256='e' * 64,
                    lowerAttachmentSamples=[dict(opening=.5, point=[0, .2], evidenceSha256='e' * 64),
                                            dict(opening=1, point=[0, .35], evidenceSha256='e' * 64)],
                    tissueTrack=dict(control='tongueTip', samples=[dict(command=0, observation='neutral'),
                                     dict(command=.65, observation='tip')]))
        scene.validate_views([view], ['teeth', 'neutral', 'tip'], {'e' * 64})
        for mutate in [lambda v: v.update(canonicalObservation='invented'),
                       lambda v: v.update(upperAttachmentEvidenceSha256='f' * 64),
                       lambda v: v['lowerAttachmentSamples'].reverse(),
                       lambda v: v['tissueTrack']['samples'][1].update(command=float('nan'))]:
            bad = copy.deepcopy(view)
            mutate(bad)
            with self.assertRaises(ValueError):
                scene.validate_views([bad], ['teeth', 'neutral', 'tip'], {'e' * 64})

    def test_source_files_are_hash_bound_and_outputs_cannot_be_overwritten(self):
        with tempfile.TemporaryDirectory(dir=os.environ['QUEEN_OFFLINE_STAGE_ROOT']) as directory:
            file = Path(directory) / 'input.json'
            scene.write(file, {'measurement': 1})
            bound = scene.record(file)
            self.assertEqual(scene.checked(bound), file.resolve())
            with self.assertRaises(FileExistsError):
                scene.write(file, {'measurement': 2})
            file.write_text(json.dumps({'measurement': 2}))
            with self.assertRaises(ValueError):
                scene.checked(bound)

    def test_oral_cavity_requires_photo_specific_review_and_two_dimensional_chart(self):
        rgba = np.zeros((3, 3, 4), np.uint8)
        args = [dict(bounds=[0, 0, .03, .03]), {}, {}, self.frame, self.frame, self.frame, 768]
        with self.assertRaisesRegex(ValueError, 'reviewed cavity boundary'):
            scene.restrict_reviewed_cavity(rgba, *args)
        for shape in [(1, 3, 4), (3, 1, 4)]:
            with self.assertRaisesRegex(ValueError, 'two texel centres'):
                scene.restrict_reviewed_cavity(np.zeros(shape, np.uint8), *args)

    def test_native_incisal_datum_keeps_observed_points_in_the_common_frame(self):
        native = dict(path='/observed-native.png', sha256='n' * 64, bytes=123)
        points = [[758., 800.], [774., 804.]]
        # Native1536 centre766,802 maps to measured382.75,400.75.
        expected = [-.0125, .1675]
        entry = dict(sourceRgbSha256='s' * 64, generationSha256='g' * 64,
                     status='observed-central-incisal-datum-only', nativePoint=[766., 802.], point=expected)
        evidence = dict(kind='native-lower-central-incisal-edge-candidate-v1', native=native,
                        qualifiedNumerically=True, oldCrownGateRequalified=False, failures=[],
                        point=[766., 802.], probes=[dict(point=p, admitted=True,
                        neighbours=[dict(admitted=True)]) for p in points])
        def validate(e=entry, proof=evidence):
            return scene.validate_lower_incisal_datum(e, proof, native, 's' * 64, 'g' * 64,
                self.frame, self.frame, self.frame, 1536)
        np.testing.assert_allclose(validate(), expected, atol=1e-14)
        for mutate in [lambda d: d.update(sourceRgbSha256='f' * 64),
                       lambda d: d.update(generationSha256='f' * 64),
                       lambda d: d.update(point=[0., .2]),
                       lambda d: d.update(nativePoint=[767., 802.])]:
            bad = copy.deepcopy(entry); mutate(bad)
            with self.assertRaises(ValueError):
                validate(bad)
        for mutate in [lambda d: d.update(qualifiedNumerically=False),
                       lambda d: d.update(oldCrownGateRequalified=True),
                       lambda d: d['probes'][0].update(admitted=False),
                       lambda d: d['probes'][1]['neighbours'][0].update(admitted=False)]:
            bad = copy.deepcopy(evidence); mutate(bad)
            with self.assertRaises(ValueError):
                validate(proof=bad)

    def test_upper_position_does_not_infer_crown_height_and_keeps_contrast_gate(self):
        edge = dict(points=[dict(sourceFrameLocal=[x, y], negativeLumaSlope=s) for x, y, s in
                    [(-.12, .12, -12), (-.06, .15, -8), (0., .17, -15), (.06, .16, -9), (.12, .13, -11)]])
        np.testing.assert_allclose(scene.upper_incisal_point(edge), [0., .15])
        # No crown height/base input exists: this only proves position.
        for mutate in [lambda e: e['points'].reverse(),
                       lambda e: e['points'].pop(),
                       lambda e: [p.update(negativeLumaSlope=-4.99) for p in e['points']],
                       lambda e: e['points'][2].update(negativeLumaSlope=float('nan'))]:
            bad = copy.deepcopy(edge); mutate(bad)
            with self.assertRaises(ValueError):
                scene.upper_incisal_point(bad)

    def test_lower_evidence_is_recomputed_from_pixels_not_acceptance_flags(self):
        native = np.empty((1254, 1254, 3), dtype=np.uint8)
        native[:] = [110, 55, 50]; native[850:] = [160, 121, 113]
        annotation = dict(xRange=[599,625], yRange=[845,855], probeX=[608,616], interincisalGapX=[611,613])
        evidence = scene.lower_incisal_2d.measure(native, annotation)
        self.assertTrue(scene.replay_lower_incisal(native, evidence)['qualifiedNumerically'])
        changed = native.copy(); changed[850:] = [110,55,50]
        with self.assertRaises(ValueError):
            scene.replay_lower_incisal(changed, evidence)
        altered = copy.deepcopy(evidence)
        altered['curve'][3]['directPixelContrastPerReferencePixel'] += 1
        with self.assertRaises(ValueError):
            scene.replay_lower_incisal(native, altered)

    def test_lower_jaw_samples_cannot_borrow_another_acquired_view(self):
        catalog_hash = 'c' * 64
        binding = lambda ident: dict(catalog=dict(sha256=catalog_hash), rowId=ident)
        observations = [dict(id='normal', lowerIncisal2D=binding('n')),
                        dict(id='apical', lowerIncisal2D=binding('a'))]
        rows = [dict(id='n', pose=[0,0], opening=1, point=[0,.3], articulator=False),
                dict(id='a', pose=[0,0], opening=1, point=[0,.31], articulator=True),
                dict(id='half', pose=[0,0], opening=.5, point=[0,.2], articulator=False),
                dict(id='foreign', pose=[-1,0], opening=.5, point=[.1,.22], articulator=False)]
        view = dict(pose=[0,0], canonicalObservation='normal',
                    tissueTrack=dict(samples=[dict(observation='normal'),dict(observation='apical')]),
                    lowerAttachmentSamples=[dict(opening=.5,point=[0,.2],evidenceSha256=catalog_hash)])
        scene.validate_lower_view_samples(observations,[view],catalog_hash,dict(rows=rows))
        borrowed = copy.deepcopy(view); borrowed['lowerAttachmentSamples'][0]['point'] = [.1,.22]
        with self.assertRaises(ValueError):
            scene.validate_lower_view_samples(observations,[borrowed],catalog_hash,dict(rows=rows))
        wrong_photo = copy.deepcopy(rows); wrong_photo[1]['pose'] = [-1,0]
        with self.assertRaises(ValueError):
            scene.validate_lower_view_samples(observations,[view],catalog_hash,dict(rows=wrong_photo))


if __name__ == '__main__':
    unittest.main()
