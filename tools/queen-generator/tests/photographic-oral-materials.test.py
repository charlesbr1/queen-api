import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import photographic_oral_materials as photo
from oral_measurement_error import OralMeasurementFailure


class PhotographicOralMaterials(unittest.TestCase):
    def visibility(self, upper=True, lower=True):
        return dict(upperTeeth=upper, lowerTeeth=lower, tongue=True, palate=False)

    def edge(self):
        return dict(medianNegativeLumaSlope=-22., medianIncisalYInSourceMouthFrame=.02,
                    points=[dict(sourceFrameLocal=[x, .02]) for x in [-.1, 0, .1]])

    def test_oral_rgb_is_only_the_original_photo_resampling(self):
        yy, xx = np.mgrid[:768, :768]
        source = np.stack([xx % 256, yy % 256, (xx + 3 * yy) % 256], -1).astype(np.uint8)
        frame = np.array([384., 384., 120., 0.])
        x = np.linspace(-.65, .65, 256)
        upper = np.column_stack([x, np.full(256, -.1)])
        lower = np.column_stack([x, np.full(256, .3)])
        pixels, bounds = photo.oral_photo(source, frame, x, upper, lower)
        expected = photo.chart.remap(source, photo.chart.to_pixels(photo.LOCAL, frame))
        np.testing.assert_array_equal(pixels[:, :, :3], expected)
        self.assertGreater(np.count_nonzero(pixels[:, :, 3]), 1000)
        self.assertTrue(np.all(pixels[:, :20, 3] == 0))
        self.assertTrue(np.all(pixels[:15, :, 3] == 0))
        self.assertGreaterEqual(bounds[0], -.5)
        self.assertLessEqual(bounds[2], .5)

    def test_dental_bands_keep_measured_crown_heights(self):
        edge = self.edge()
        with patch.object(photo, 'measure_seam', return_value={}), \
             patch.object(photo, 'measure_incisal', return_value=edge), \
             patch.object(photo, 'upper_crown', return_value=dict(heightInMouthFrame=.06)), \
             patch.object(photo, 'lower_arch', return_value=dict(incisalY=.2, visibleHeight=.04)):
            registration, evidence = photo.measured_registration({}, self.visibility(), [-.5, -.2, .5, .35])
        np.testing.assert_allclose(registration['upper'], [0, -.04, .02])
        np.testing.assert_allclose(registration['lower'], [0, .2, .24])
        self.assertEqual(evidence['upper']['status'], 'measured')
        self.assertEqual(evidence['lower']['status'], 'measured')

    def test_failed_measurement_does_not_relabel_visible_teeth(self):
        visibility = self.visibility()
        failure = OralMeasurementFailure('Lower crown is too small to register',
            'lower-crown', heightPixels=1.8, minimumPixels=2.5)
        with patch.object(photo, 'measure_seam', return_value={}), \
             patch.object(photo, 'measure_incisal', return_value=self.edge()), \
             patch.object(photo, 'upper_crown', return_value=dict(heightInMouthFrame=.06)), \
             patch.object(photo, 'lower_arch', side_effect=failure):
            registration, evidence = photo.measured_registration({}, visibility, [-.5, -.2, .5, .35])
        self.assertTrue(visibility['lowerTeeth'])
        self.assertIsNone(registration['lower'])
        self.assertIsNotNone(registration['upper'])
        self.assertEqual(evidence['lower']['status'], 'registrationUnavailable')
        self.assertEqual(evidence['lower']['evidence'], failure.evidence)
        self.assertFalse(evidence['lower']['thresholdChanged'])

    def test_unseen_rows_are_never_measured_or_invented(self):
        with patch.object(photo, 'measure_seam') as seam, patch.object(photo, 'lower_arch') as arch:
            registration, evidence = photo.measured_registration({}, self.visibility(False, False), [-.5, -.2, .5, .35])
        seam.assert_not_called()
        arch.assert_not_called()
        self.assertEqual(registration, dict(upper=None, lower=None))
        self.assertEqual(evidence['upper']['status'], 'not-visible')

    def test_band_outside_support_is_not_clamped_into_new_enamel(self):
        with patch.object(photo, 'measure_seam', return_value={}), \
             patch.object(photo, 'measure_incisal', return_value=self.edge()), \
             patch.object(photo, 'upper_crown', return_value=dict(heightInMouthFrame=.6)):
            registration, evidence = photo.measured_registration({}, self.visibility(True, False), [-.5, -.2, .5, .35])
        self.assertIsNone(registration['upper'])
        self.assertEqual(evidence['upper']['evidence']['stage'], 'photographic-registration-support')
        self.assertLess(evidence['upper']['evidence']['band'][1], -.2)

    def test_crossed_measured_bands_remain_raw_evidence(self):
        with patch.object(photo, 'measure_seam', return_value={}), \
             patch.object(photo, 'measure_incisal', return_value=self.edge()), \
             patch.object(photo, 'upper_crown', return_value=dict(heightInMouthFrame=.06)), \
             patch.object(photo, 'lower_arch', return_value=dict(incisalY=.01, visibleHeight=.04)):
            registration, evidence = photo.measured_registration({}, self.visibility(), [-.5, -.2, .5, .35])
        self.assertEqual(registration, dict(upper=None, lower=None))
        self.assertEqual(evidence['upper']['status'], 'measured')
        self.assertEqual(evidence['joint']['status'], 'registrationUnavailable')

    def review_fixture(self):
        inputs, rows = [], []
        for index in range(30):
            source, generation = format(index + 1, '064x'), format(index + 101, '064x')
            inputs.append(dict(sourceRgbSha256=source, generationSha256=generation,
                               evidenceSha256='f' * 64, visibility=self.visibility()))
            rows.append(dict(opening=.5, rgb=dict(sha256=source),
                             assistedEvidence=dict(toolOutput=dict(sha256=generation))))
        return dict(photographicOral=dict(kind=photo.INPUT_KIND, observations=inputs)), [dict(rows=rows)]

    def test_generation_and_visibility_review_cannot_be_rebound(self):
        calibration, measurements = self.review_fixture()
        self.assertEqual(len(photo.checked_inputs(calibration, measurements)), 30)
        wrong = copy.deepcopy(calibration)
        wrong['photographicOral']['observations'][0]['generationSha256'] = 'e' * 64
        with self.assertRaisesRegex(ValueError, 'another generation'):
            photo.checked_inputs(wrong, measurements)
        wrong = copy.deepcopy(calibration)
        wrong['photographicOral']['observations'][0]['visibility']['lowerTeeth'] = 1
        with self.assertRaisesRegex(ValueError, 'visibility'):
            photo.checked_inputs(wrong, measurements)
        wrong = copy.deepcopy(calibration)
        wrong['photographicOral']['observations'][1] = wrong['photographicOral']['observations'][0]
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            photo.checked_inputs(wrong, measurements)

    def test_new_route_dispatch_does_not_enter_historical_material_builder(self):
        from oral_materials import build
        sentinel = object()
        with patch.object(photo, 'build', return_value=sentinel) as new_build:
            result = build([], [], dict(oralStrategy=photo.STRATEGY), '/not-created', 'a' * 64)
        self.assertIs(result, sentinel)
        new_build.assert_called_once()

    def test_native_generation_replays_normalization_without_relabelling_legacy_evidence(self):
        from photographic_oral_scene import record
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def save(name, value):
                p = root / name
                p.write_text(json.dumps(value))
                return record(p)
            Image.new('RGB', (1024, 1024), (180, 120, 90)).save(root/'native.png')
            native = record(root/'native.png')
            with Image.open(native['path']) as image:
                image.resize((768, 768), Image.Resampling.LANCZOS).save(root/'rgb.png')
            rgb = record(root/'rgb.png')
            reference = save('reference.json', {'source': 'approved test reference'})
            prompt = save('prompt.txt', 'mouth edit')
            request = save('request.json', dict(schema='queen.imagegen-native-acquisition-request.v1',
                mode='builtin-imagegen-only', prompt=prompt, references=[reference]))
            normal = save('normal.json', dict(schema='queen.assisted-photo-normalization.v1',
                operation='square-lanczos-to-768-v1', source=native, output=rgb,
                originalPreserved=True, creativeRetouch=False))
            output = save('output.json', dict(schema='queen.imagegen-native-acquisition-output.v1',
                backend='built-in image_gen', preservedNativeCopy=native,
                originalBuiltInOutput=native, nativeBytesUnmodified=True, nativeSquareOutput=True,
                request=request, prompt=prompt, referencedInputs=[reference]))
            row = dict(rgb=rgb, opening=.5, nativeAcquisitionEvidence=dict(
                toolOutput=output, request=request, prompt=prompt, normalization=normal))
            calibration, measurements = self.review_fixture()
            measurements[0]['rows'][0] = row
            calibration['photographicOral']['observations'][0].update(
                sourceRgbSha256=rgb['sha256'], generationSha256=output['sha256'])
            self.assertEqual(len(photo.checked_inputs(calibration, measurements)), 30)
            self.assertNotIn('assistedEvidence', row)
            ambiguous = dict(row, assistedEvidence=dict(toolOutput=output))
            with self.assertRaisesRegex(ValueError, 'Ambiguous'):
                photo.generation_evidence(ambiguous)
            wrong = copy.deepcopy(row)
            wrong['rgb']['sha256'] = 'e'*64
            with self.assertRaisesRegex(ValueError, 'normalization differs'):
                photo.generation_evidence(wrong)
            Image.new('RGB', (768, 768), (181, 120, 90)).save(root/'retouched.png')
            altered = copy.deepcopy(row)
            altered['rgb'] = record(root/'retouched.png')
            altered['nativeAcquisitionEvidence']['normalization'] = save('altered-normal.json',
                dict(json.loads(Path(normal['path']).read_text()), output=altered['rgb']))
            with self.assertRaisesRegex(ValueError, 'normalization pixels differ'):
                photo.generation_evidence(altered)
            (root/'reference.json').write_text('changed')
            with self.assertRaisesRegex(ValueError, 'changed'):
                photo.generation_evidence(row)


if __name__ == '__main__':
    unittest.main()
