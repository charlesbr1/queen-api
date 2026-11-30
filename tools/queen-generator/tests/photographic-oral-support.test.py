"""Reviewed support regions only restrict actual photographic pixels."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import photographic_oral_scene as scene


class NativeDentalAnatomyPreflightTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        native = self.root / 'native.png'
        scene.Image.new('RGB', (8, 8), 'white').save(native)
        self.native = scene.record(native)
        self.review = dict(kind='observed-native-dental-anatomy-review-v1',
            native=self.native, nativeRgbViewed=self.native,
            reviewBasis='unannotated-native-rgb', assessor='test human review fixture',
            reviewedAt='2020-01-01T00:00:00Z', conclusion='Fixture: native crown axes and forms inspected.',
            sourceAnatomyAccepted=True, sourceOnly=True, runtimeAccepted=False)

    def observation(self, review=None):
        path = self.root / 'review.json'
        path.write_text(json.dumps(self.review if review is None else review))
        return dict(native=self.native, nativeAnatomyReview=scene.record(path))

    def test_rgb_review_binds_exact_native_and_remains_source_only(self):
        observation = self.observation()
        self.assertEqual(scene.preflight_dental_anatomy(dict(kind=scene.CURRENT_INPUT_KIND,
            supportObservations=[observation])), [observation['nativeAnatomyReview']])
        Path(self.native['path']).write_bytes(b'changed native')
        with self.assertRaisesRegex(ValueError, 'input changed'):
            scene.checked_native_dental_anatomy(observation)

    def test_contour_tests_rejection_or_unreviewed_anatomy_cannot_admit_rgb(self):
        for changes in [dict(sourceAnatomyAccepted=False), dict(assessor=''),
                        dict(conclusion=''), dict(reviewBasis='contour-and-fit'),
                        dict(nativeRgbViewed={**self.native, 'sha256': 'a'*64}),
                        dict(reviewedAt='2999-01-01T00:00:00Z'), dict(runtimeAccepted=True)]:
            bad = {**self.review, **changes}
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                scene.checked_native_dental_anatomy(self.observation(bad))

    def test_failure_precedes_extraction_and_creating_output(self):
        input_path, output = self.root / 'input.json', self.root / 'output'
        input_path.write_text(json.dumps(dict(kind=scene.CURRENT_INPUT_KIND,
            supportObservations=[dict(native=self.native, contourReviewed=True, testsPassed=True)])))
        with patch.object(scene, 'extract_reviewed_cavity') as extraction:
            with self.assertRaisesRegex(ValueError, 'anatomy must be reviewed before extraction'):
                scene.prepare_scene(input_path, output)
            extraction.assert_not_called()
        self.assertFalse(output.exists())

    def test_historical_replay_is_explicit_and_cannot_bypass_v4_review(self):
        historical = dict(kind='photographic-oral-scene-input-v3', supportObservations=[])
        with self.assertRaisesRegex(ValueError, 'explicit legacy replay'):
            scene.preflight_dental_anatomy(historical)
        self.assertEqual(scene.preflight_dental_anatomy(historical, legacy_replay=True), [])
        with self.assertRaises(ValueError):
            scene.preflight_dental_anatomy(dict(kind=scene.CURRENT_INPUT_KIND,
                supportObservations=[dict(native=self.native)]), legacy_replay=True)

    def test_macro_anatomy_and_parent_pose_do_not_admit_wrong_perspective(self):
        parent = self.root / 'view-acquisition.png'
        scene.Image.new('RGB', (8, 8), 'gray').save(parent)
        reference = scene.record(parent)
        source = self.root / 'crop-source.json'
        source.write_text(json.dumps(dict(native=self.native, parent=reference)))
        perspective = dict(referenceNative=reference, nativeRgbViewed=self.native,
            reviewBasis='native-rgb-side-by-side', wholeArcadePerspectiveAccepted=True,
            occlusionAndPosteriorVisibilityAccepted=True,
            parentAnglesAreNotOutputMeasurement=True,
            conclusion='Whole arcade, crown proportions and both posterior occlusions compared with the view acquisition.')
        def observation(value):
            return dict(self.observation(value), cropSource=scene.record(source))
        accepted = {**self.review, 'perspectiveReview': perspective}
        scene.checked_native_dental_anatomy(observation(accepted))
        # Regression contract: the rejected old LEFT macro had acceptable
        # individual crown anatomy and a measured parent angle, yet changed
        # crown perspective/occlusion. Those facts cannot admit the macro.
        for change in [None, dict(wholeArcadePerspectiveAccepted=False),
                       dict(occlusionAndPosteriorVisibilityAccepted=False),
                       dict(parentAnglesAreNotOutputMeasurement=False),
                       dict(referenceNative=self.native),
                       dict(nativeRgbViewed=reference)]:
            bad = dict(self.review) if change is None else {
                **self.review, 'perspectiveReview': {**perspective, **change}}
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, 'perspective and occlusion'):
                scene.checked_native_dental_anatomy(observation(bad))
        parent.write_bytes(b'changed view acquisition')
        with self.assertRaisesRegex(ValueError, 'input changed'):
            scene.checked_native_dental_anatomy(observation(accepted))


class ObservedSupportTests(unittest.TestCase):
    def setUp(self):
        self.frame = np.array([384., 384., 100., 0.])
        self.rgba = np.empty((10, 10, 4), dtype=np.uint8)
        self.rgba[:] = [193, 102, 55, 255]
        self.rgba[3:6, 3:6, 3] = 0
        self.rgba[2, :, 3] = 128
        self.bounds = [-.05, -.05, .05, .05]
        self.region = dict(reviewed=True, plate='lower', polygon=[[381,381],[388,381],[388,388],[381,388]])

    def restrict(self, region=None):
        return scene.restrict_support_region(self.rgba, self.bounds, self.frame,
            self.frame, self.frame, 768, self.region if region is None else region)

    def test_region_can_only_remove_alpha_and_never_recolor_or_fill_a_hole(self):
        out, premultiplied, mask = self.restrict()
        np.testing.assert_array_equal(out[:, :, :3], self.rgba[:, :, :3])
        self.assertTrue(np.all(out[:, :, 3] <= self.rgba[:, :, 3]))
        self.assertTrue(np.all(out[self.rgba[:, :, 3] == 0, 3] == 0))
        self.assertTrue(np.any(out[:, :, 3] == 255))
        self.assertTrue(np.any(out[:, :, 3] < self.rgba[:, :, 3]))
        self.assertTrue(np.all(premultiplied[:, :, :3] <= premultiplied[:, :, 3:4]))
        np.testing.assert_array_equal(premultiplied[out[:, :, 3] == 255], out[out[:, :, 3] == 255])
        self.assertEqual(mask.shape, self.rgba.shape[:2])

    def test_unreviewed_invalid_or_unphotographed_regions_are_refused(self):
        for mutate in [lambda r:r.update(reviewed=False), lambda r:r.update(plate='tongue'),
                       lambda r:r.update(polygon=[[381,381],[388,388],[388,381],[381,388]]),
                       lambda r:r.update(polygon=[[0,0],[1,0],[0,1]]),
                       lambda r:r['polygon'][0].__setitem__(0,float('nan')),
                       lambda r:r['polygon'][0].__setitem__(0,768),
                       lambda r:r.update(polygon=[[381,381],[381,381],[388,381]])]:
            bad=copy.deepcopy(self.region);mutate(bad)
            with self.assertRaises(ValueError):self.restrict(bad)

    def test_support_must_match_the_explicit_acquired_view_and_plate(self):
        observations=[dict(id='patch',plate='lower',viewPose=[0,0])]
        views=[dict(pose=[0,0],support=dict(upper=None,lower='patch')),
               dict(pose=[-1,0],support=dict(upper=None,lower=None))]
        scene.validate_support_views(observations,views)
        for mutate in [lambda v:v[1]['support'].update(lower='patch'),
                       lambda v:v[0]['support'].update(upper='patch'),
                       lambda v:v[0]['support'].update(lower=None),
                       lambda v:v[0]['support'].update(extra=None),
                       lambda v:v[0].pop('support')]:
            bad=copy.deepcopy(views);mutate(bad)
            with self.assertRaises(ValueError):scene.validate_support_views(observations,bad)

    def test_native_support_keeps_its_explicit_acquisition_contract_and_rejects_changed_references(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')) as folder:
            root = Path(folder)
            def save(name, value):
                p = root/name
                p.write_bytes(value if isinstance(value, bytes) else json.dumps(value).encode())
                return scene.record(p)
            native = save('native.png', b'preserved native source bytes')
            original = save('original.png', b'preserved native source bytes')
            reference = save('reference.png', b'reference bytes')
            prompt = save('prompt.txt', b'raise only the upper lip')
            request = save('request.json', dict(schema='queen.imagegen-native-acquisition-request.v1',
                mode='builtin-imagegen-only', prompt=prompt, references=[reference]))
            normalization = save('normalization.json', dict(source=native))
            generation = dict(schema='queen.imagegen-native-acquisition-output.v1',
                backend='built-in image_gen', preservedNativeCopy=native,
                originalBuiltInOutput=original, nativeBytesUnmodified=True,
                nativeSquareOutput=True, request=request, prompt=prompt, referencedInputs=[reference])
            output = save('output.json', generation)
            observation = dict(native=native, generation=output, normalization=normalization)
            row = dict(nativeAcquisitionEvidence=dict(toolOutput=output, request=request,
                prompt=prompt, normalization=normalization))
            scene.validate_support_generation(observation, row, generation)
            self.assertNotIn('assistedEvidence', row)
            self.assertNotIn('image', generation)
            Path(original['path']).unlink()
            scene.validate_support_generation(observation, row, generation)
            for mutate in [lambda g:g.update(nativeBytesUnmodified=False),
                           lambda g:g.update(image={**native, 'sha256': '0'*64}),
                           lambda g:g.update(backend='other'),
                           lambda g:g.update(referencedInputs=[]),
                           lambda g:g['originalBuiltInOutput'].update(sha256='0'*64)]:
                bad=copy.deepcopy(generation);mutate(bad)
                with self.assertRaises(ValueError):scene.validate_support_generation(observation,row,bad)
            Path(reference['path']).write_bytes(b'changed reference bytes')
            with self.assertRaisesRegex(ValueError, 'input changed'):
                scene.validate_support_generation(observation,row,generation)

    def test_buccal_native_acquisition_reaches_region_review_without_legacy_relabelling(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')) as folder:
            root = Path(folder)
            def save(name, value):
                p = root/name
                p.write_bytes(value if isinstance(value, bytes) else json.dumps(value).encode())
                return scene.record(p)
            native = save('native.png', b'preserved source')
            rgb = save('rgb.png', b'normalized source')
            reference = save('reference.png', b'approved reference')
            prompt = save('prompt.txt', b'expose upper crowns')
            request = save('request.json', dict(schema='queen.imagegen-native-acquisition-request.v1',
                mode='builtin-imagegen-only', prompt=prompt, references=[reference]))
            normalization = save('normalization.json', dict(operation='square-lanczos-to-768-v1',
                source=native, output=rgb, originalPreserved=True, creativeRetouch=False))
            generation = save('generation.json', dict(schema='queen.imagegen-native-acquisition-output.v1',
                backend='built-in image_gen', preservedNativeCopy=native, originalBuiltInOutput=native,
                nativeBytesUnmodified=True, nativeSquareOutput=True, request=request,
                prompt=prompt, referencedInputs=[reference]))
            measurement = save('measurement.json', dict(rows=[dict(id='native', rgb=rgb,
                nativeAcquisitionEvidence=dict(toolOutput=generation, request=request,
                    prompt=prompt, normalization=normalization))]))
            observation = dict(native=native, generation=generation, normalization=normalization,
                measurement=measurement, rowId='native', regions=save('regions.json', {}),
                regionReview=save('review.json', {}))
            # Valid acquisition is still insufficient without anatomical review.
            with self.assertRaisesRegex(ValueError, 'Independent acquired soft-only region review'):
                scene.prepare_buccal_observation(observation, 0, root, None, None, None, .01)
            Path(reference['path']).write_bytes(b'changed reference')
            with self.assertRaisesRegex(ValueError, 'Photographic oral input changed'):
                scene.prepare_buccal_observation(observation, 0, root, None, None, None, .01)

    def test_historical_support_generation_still_requires_its_exact_native_and_evidence(self):
        native=dict(path='/native',sha256='1'*64,bytes=10)
        output=dict(path='/output',sha256='2'*64,bytes=20)
        observation=dict(native=native,generation=output)
        row=dict(assistedEvidence=dict(toolOutput=output))
        scene.validate_support_generation(observation,row,dict(image=native))
        with self.assertRaises(ValueError):
            scene.validate_support_generation(observation,dict(nativeAcquisitionEvidence=row['assistedEvidence']),dict(image=native))
        with self.assertRaises(ValueError):
            scene.validate_support_generation(observation,row,dict(image={**native,'sha256':'3'*64}))

    def test_buccal_reuses_reviewed_cavity_contour_without_relabelling_as_mobile_grid(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')) as folder:
            root = Path(folder)
            def save(name, value):
                p = root/name
                p.write_bytes(value if isinstance(value, bytes) else json.dumps(value).encode())
                return scene.record(p)
            native = save('native.png', b'preserved independent source')
            overlay = save('overlay.png', b'reviewed native overlay')
            contour = dict(kind='observed-native-cavity-contour-v1', native=native,
                sourceRgbSha256='1'*64, size=[100,100], coordinateConvention='pixel-centres',
                interpolation='piecewise-linear', upper=[[10,20],[50,15],[90,20]],
                lower=[[10,20],[50,70],[90,20]], uncertaintyPx=2,
                annotationMethod='visual-native-boundary-trace')
            contour_record = save('contour.json', contour)
            review = dict(kind='observed-native-cavity-boundary-review-v1',
                contour=contour_record, native=native, boundaryVisuallyReviewed=True,
                photographedEnamelPreserved=True, overlay=overlay)
            review_record = save('review.json', review)
            observation = dict(native=native, cavityBoundary=dict(contour=contour_record,review=review_record))
            row = dict(rgb=dict(sha256='1'*64), opening=.3228337318, reference=False)
            _, _, _, binding = scene.checked_cavity_boundary(observation,row,100)
            scene.validate_buccal_boundary_reference(dict(boundary=contour_record),binding)
            # The established mobile trace route keeps the same exact-reference check.
            scene.validate_buccal_boundary_reference(dict(boundary=contour_record),dict(trace=contour_record))
            for bad in [None, {**contour_record,'sha256':'2'*64}]:
                with self.assertRaisesRegex(ValueError,'Buccal source boundary differs'):
                    scene.validate_buccal_boundary_reference(dict(boundary=bad),binding)
            with self.assertRaises(ValueError):
                scene.checked_cavity_boundary(observation,dict(rgb=dict(sha256='2'*64)),100)
            review['boundaryVisuallyReviewed'] = False
            rejected = save('unreviewed.json', review)
            observation['cavityBoundary']['review'] = rejected
            with self.assertRaisesRegex(ValueError,'Cavity boundary review must bind'):
                scene.checked_cavity_boundary(observation,row,100)


if __name__ == '__main__':
    unittest.main()
