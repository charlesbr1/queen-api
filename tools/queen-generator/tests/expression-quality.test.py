import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'python'))
from expression_measurements import require_blink, measure_manifest, assess_blink
from measure_native_expressions import MODEL_SHA256, MEDIAPIPE_VERSION


class NativeBlinkRetries(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = json.loads((ROOT/'tests/fixtures/aster-blink-quality.json').read_text())

    def test_real_aster_requires_second_retry_without_changing_acceptance_limits(self):
        f = self.fixture
        for index, frame in enumerate(f['frames']):
            secondary = f['anchorMediapipe'], frame['mediapipe']
            if index < 2:
                with self.assertRaisesRegex(ValueError, 'does not match both'):
                    require_blink(f['anchor'], frame['vision'], 1, secondary)
            else:
                self.assertTrue(require_blink(f['anchor'], frame['vision'], 1, secondary)['accepted'])

    def test_daphnee_diagnostics_preserve_every_historic_verdict(self):
        fixture = json.loads((ROOT/'tests/fixtures/daphnee-blink-diagnostics.json').read_text())
        self.assertEqual(len(fixture['rows']), 9)
        for row in fixture['rows']:
            result = assess_blink(row['anchor'], row['expression'], 1, row['secondary'])
            self.assertEqual(result['accepted'], row['accepted'], (row['id'], row['attempt']))
            diagnosis = result['diagnosis']
            self.assertFalse(diagnosis['diagnosticChangesAcceptance'])
            self.assertFalse(diagnosis['sourceRgbEdited'])
            self.assertEqual(diagnosis['corroboration']['independentStatus'], 'measured')
            if row['id'] == 'left-blink':
                self.assertFalse(result['accepted'])
                self.assertEqual(diagnosis['cause'], 'measurement-or-photograph')
                self.assertFalse(diagnosis['visionEyes'][0]['checks']['absoluteClosure'])
                # MediaPipe's second contour also fails its own existing cap;
                # a plausible thumbnail is not independent closure evidence.
                self.assertFalse(diagnosis['corroboration']['independentEyes'][1]['checks']['absoluteClosure'])

    def test_secondary_evidence_is_visible_even_when_primary_accepts(self):
        fixture = json.loads((ROOT/'tests/fixtures/daphnee-blink-diagnostics.json').read_text())
        row = next(r for r in fixture['rows'] if r['id']=='right-blink' and r['attempt']==2)
        result = assess_blink(row['anchor'], row['expression'], 1, row['secondary'])
        self.assertTrue(result['accepted'])
        self.assertTrue(result['diagnosis']['primaryAccepted'])
        self.assertFalse(result['diagnosis']['corroboration']['corroborates'])
        self.assertIsNone(result['diagnosis']['cause'])

    def test_measurement_cli_binds_the_actual_images_and_independent_measurements(self):
        f = self.fixture
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def write(name, value):
                p = root/name
                p.write_text(json.dumps(value))
                return dict(path=str(p), sha256=hashlib.sha256(p.read_bytes()).hexdigest())
            rgb = write('image.png', 'opaque fixture bytes')
            anchor = write('anchor.json', f['anchor'])
            expression = write('expression.json', f['frames'][2]['vision'])
            secondary = write('independent.json', dict(schema='queen.native-eyelids.measurements.v1',
                modelSha256=MODEL_SHA256, mediapipeVersion=MEDIAPIPE_VERSION, sourceRgbEdited=False,
                rows=[{**f['anchorMediapipe'], 'id': 'head-3', 'imageSha256': rgb['sha256']},
                      {**f['frames'][2]['mediapipe'], 'id': 'eye', 'imageSha256': rgb['sha256']}]))
            manifest = write('input.json', dict(schema='queen.expression-quality.input.v1',
                eyelidMeasurements=secondary, frames=[dict(id='eye', anchor=3, channel='blink',
                    amount=1, rgb=rgb, anchorRgb=rgb, landmarks=expression, anchorLandmarks=anchor)]))
            self.assertTrue(measure_manifest(manifest['path'])['accepted'])
            Path(rgb['path']).write_text('changed image')
            with self.assertRaisesRegex(ValueError, 'input changed'):
                measure_manifest(manifest['path'])


if __name__ == '__main__':
    unittest.main()
