"""Photographic calibration boundary tests; synthetic measurements, no inference.

Only the pixel measurement functions are doubled. Review/provenance admission,
serialization, legacy geometry registration and the JS consumer stay real.
"""
import copy
from contextlib import ExitStack
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'tools/queen-generator/lib/portrait-build/python'))
import photographic_calibration as calibration
from lower_registration import lower_registration
from oral_measurement_error import OralMeasurementFailure


class PhotographicCalibrationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.out = self.root / 'authoring'
        self.out.mkdir()
        self.photo = self.root / 'source.png'
        self.photo.write_bytes(b'synthetic source identity; never an image ingredient')
        self.source = dict(subject='synthetic', source=dict(sha256=calibration.digest(self.photo)),
                           photographicOral=dict(kind='photographic-oral-observation-inputs-v1', observations=[]))
        self.grids = []
        review_rows = []
        for anchor, angle in enumerate(['front', 'left', 'up', 'right', 'down']):
            rows = []
            for index, (width, opening) in enumerate((w, o) for w in [-1, 0, 1] for o in [0, .5, 1]):
                source_hash = hashlib.sha256(f'photo-{anchor}-{index}'.encode()).hexdigest()
                generation = hashlib.sha256(f'generation-{anchor}-{index}'.encode()).hexdigest()
                row = dict(id=f'{angle}-{index}', width=width, opening=opening, reference=(width, opening) == (0, 0),
                           rgb=dict(path=str(self.out / 'photos' / (source_hash + '.png')), sha256=source_hash),
                           assistedEvidence=dict(toolOutput=dict(sha256=generation)))
                rows.append(row)
                if opening:
                    # The lower row is visibly present even if later pixel
                    # registration cannot qualify it; review is not a gate.
                    review_rows.append(dict(sourceRgbSha256=source_hash, generationSha256=generation,
                        visibility=dict(upperTeeth=True, lowerTeeth=True, tongue=index % 2 == 0, palate=False)))
            self.grids.append((angle, dict(rows=rows)))
        self.review = dict(schema='queen.photographic-oral-visibility-review.v1', visualAccepted=True,
                           sourcePhotoSha256=self.source['source']['sha256'], observations=review_rows)
        self.review_file = self.root / 'visibility.json'
        self.bind_review()
        self.arch = dict(incisalY=.12, visibleHeight=.04, cutY=.11)
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.measure_seam = self.stack.enter_context(patch.object(calibration, 'measure_seam', return_value={}))
        self.measure_incisal = self.stack.enter_context(patch.object(calibration, 'measure_incisal',
            return_value=dict(medianNegativeLumaSlope=-20., medianIncisalYInSourceMouthFrame=.01)))
        self.upper_crown = self.stack.enter_context(patch.object(calibration, 'upper_crown', return_value=dict(heightInMouthFrame=.05)))
        self.lower_arch = self.stack.enter_context(patch.object(calibration, 'lower_arch', return_value=self.arch))
        self.upper_attachment = self.stack.enter_context(patch.object(calibration, 'native_upper_attachment', return_value=dict(
            kind='native-incisal-position-v1', sourceSha256=self.grids[0][1]['rows'][4]['rgb']['sha256'],
            upperIncisalY=.01, frame=[384, 384, 100, 0], edge={'native': 'selected edge'}, materialUse=False)))

    def bind_review(self):
        self.review_file.write_text(json.dumps(self.review))
        digest = calibration.digest(self.review_file)
        self.source['photographicOral']['observations'] = [dict(copy.deepcopy(row), evidenceSha256=digest)
                                                          for row in self.review['observations']]

    def run_calibration(self):
        calibration.calibrate(self.source, self.grids, self.review_file, self.out, [])

    def test_review_survives_authoring_and_current_build_consumers(self):
        before = copy.deepcopy(self.source['photographicOral'])
        self.run_calibration()
        result = json.loads((self.out / 'calibration.json').read_text())
        self.assertEqual(result['photographicOral'], before)
        self.assertEqual(result['photographicVisibilityReview']['sha256'], calibration.digest(self.review_file))
        self.assertEqual(result['lowerOralObservations'], [])
        self.assertNotIn('oralDonor', result)
        self.assertEqual(len(result['upperDentalRegistration']['sourceY']), 5)
        self.assertEqual(result['upperAttachmentObservation']['kind'], 'native-incisal-position-v1')
        self.assertEqual(result['lowerArchEvidence'], self.arch)
        legacy = lower_registration(result['lowerArchEvidence'])
        self.assertFalse(legacy['sourceCrownResized'])
        fixture = self.root / 'consumer.json'
        fixture.write_text(json.dumps(dict(photo=str(self.photo), authoring=str(self.out / 'inputs.json'),
            mandibularPlane=dict(kind='shared-native-mandible-v1', splitY=self.arch['cutY'] - .65 / 127,
                lowerY=legacy['lowerY'], openingAttachmentY=legacy['openingAttachmentY']))))
        child = subprocess.run(['/opt/homebrew/bin/node', str(ROOT / 'tools/queen-generator/tests/helpers/check-photographic-calibration.mjs'), str(fixture)],
                               capture_output=True, text=True, check=False)
        self.assertEqual(child.returncode, 0, child.stdout + child.stderr)
        self.assertEqual(json.loads(child.stdout), dict(authoringAccepted=True, tiles=45, oralObservations=30))

    def test_review_must_be_explicitly_accepted_and_bound_to_subject(self):
        for mutation in [dict(visualAccepted=False), dict(sourcePhotoSha256='f' * 64), dict(schema='unknown')]:
            with self.subTest(mutation=mutation):
                original = copy.deepcopy(self.review)
                self.review.update(mutation)
                self.bind_review()
                with self.assertRaisesRegex(ValueError, 'subject-bound'):
                    self.run_calibration()
                self.review = original
        self.measure_seam.assert_not_called()
        self.assertFalse((self.out / 'calibration.json').exists())

    def test_exposed_wide_crown_keeps_neutral_failure_and_unchanged_support_gate(self):
        failure = OralMeasurementFailure('thin transported crown', 'lower-crown', minimumPixels=2.5)
        self.lower_arch.side_effect = [failure, self.arch]
        self.run_calibration()
        result = json.loads((self.out / 'calibration.json').read_text())
        selection = result['lowerArchSelection']
        self.assertEqual([r['width'] for r in selection['attempts']], [0, 1])
        self.assertEqual(selection['attempts'][0]['evidence']['minimumPixels'], 2.5)
        self.assertEqual(result['lowerArchEvidence'], self.arch)
        self.assertFalse(selection['thresholdsChanged'])
        self.assertFalse(selection['materialUse'])
        for call in self.lower_arch.call_args_list:
            self.assertTrue(call.args[1]['reference'])

    def test_unseen_lower_crown_is_never_a_fallback(self):
        for row in self.review['observations']:
            if row['sourceRgbSha256'] == self.grids[0][1]['rows'][8]['rgb']['sha256']:
                row['visibility']['lowerTeeth'] = False
        self.bind_review()
        failure = OralMeasurementFailure('thin crown', 'lower-crown')
        self.lower_arch.side_effect = [failure, self.arch]
        self.run_calibration()
        result = json.loads((self.out / 'calibration.json').read_text())
        self.assertEqual([r['status'] for r in result['lowerArchSelection']['attempts']],
                         ['unobservable', 'not-visible', 'measured'])
        self.assertEqual([call.args[0]['width'] for call in self.lower_arch.call_args_list], [0, -1])

    def test_unexpected_measurement_errors_do_not_trigger_source_substitution(self):
        self.lower_arch.side_effect = RuntimeError('broken measurement')
        with self.assertRaisesRegex(RuntimeError, 'broken measurement'):
            self.run_calibration()
        self.assertEqual(self.lower_arch.call_count, 1)

    def test_compatibility_crown_uses_the_qualified_attachment_photo_and_edge(self):
        full = self.grids[0][1]['rows'][5]
        self.upper_attachment.return_value['sourceSha256'] = full['rgb']['sha256']
        self.run_calibration()
        call = self.upper_crown.call_args_list[-1]
        self.assertIs(call.args[0], full)
        self.assertIs(call.args[1], self.upper_attachment.return_value['edge'])

    def test_changed_review_bytes_cannot_keep_old_evidence_hash(self):
        self.review_file.write_text(self.review_file.read_text() + '\n')
        with self.assertRaisesRegex(ValueError, 'actual visibility review'):
            self.run_calibration()
        self.measure_seam.assert_not_called()

    def test_visibility_and_generation_cannot_change_after_review(self):
        observations = self.source['photographicOral']['observations']
        for key, replacement in [('visibility', dict(upperTeeth=True, lowerTeeth=False, tongue=False, palate=False)),
                                 ('generationSha256', 'f' * 64)]:
            with self.subTest(key=key):
                original = observations[0][key]
                observations[0][key] = replacement
                with self.assertRaisesRegex(ValueError, 'differs from review'):
                    self.run_calibration()
                observations[0][key] = original
        self.measure_seam.assert_not_called()

    def test_reviewed_generation_must_match_the_measured_source_receipt(self):
        self.review['observations'][0]['generationSha256'] = 'f' * 64
        self.bind_review()
        with self.assertRaisesRegex(ValueError, 'another generation'):
            self.run_calibration()
        self.measure_seam.assert_not_called()

    def test_nonboolean_visibility_cannot_be_laundered_by_review(self):
        self.review['observations'][0]['visibility']['lowerTeeth'] = 1
        self.bind_review()
        with self.assertRaisesRegex(ValueError, 'visibility'):
            self.run_calibration()
        self.measure_seam.assert_not_called()

    def test_missing_foreign_or_duplicate_photographs_fail_before_measurement(self):
        for mode in ['missing', 'foreign', 'duplicate']:
            with self.subTest(mode=mode):
                original = copy.deepcopy(self.grids)
                rows = self.grids[0][1]['rows']
                if mode == 'missing':
                    rows.pop()
                elif mode == 'foreign':
                    rows[1]['rgb']['sha256'] = 'f' * 64
                else:
                    rows[1]['rgb']['sha256'] = rows[2]['rgb']['sha256']
                with self.assertRaises(ValueError):
                    self.run_calibration()
                self.grids = original
        self.measure_seam.assert_not_called()

    def test_anchor_order_and_existing_geometry_gates_remain_mandatory(self):
        self.grids[1], self.grids[2] = self.grids[2], self.grids[1]
        with self.assertRaisesRegex(ValueError, 'ordered'):
            self.run_calibration()
        self.grids[1], self.grids[2] = self.grids[2], self.grids[1]
        self.measure_incisal.return_value['medianNegativeLumaSlope'] = -4.9
        with self.assertRaisesRegex(ValueError, 'existing contrast gate'):
            self.run_calibration()
        self.measure_incisal.return_value['medianNegativeLumaSlope'] = -20.
        failure = OralMeasurementFailure('thin observed lower crown', 'lower-crown', heightPixels=2.4, minimumPixels=2.5)
        self.lower_arch.side_effect = failure
        with self.assertRaises(OralMeasurementFailure) as caught:
            self.run_calibration()
        self.assertIs(caught.exception, failure)
        self.assertFalse((self.out / 'calibration.json').exists())


if __name__ == '__main__':
    unittest.main()
