import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fit_observed_hair_outline import record
from fit_observed_hair_sides import fit


class LateralNativeFitTests(unittest.TestCase):
    def fixture(self, root, error=0):
        image = root / 'native.png'
        Image.new('RGB', (768, 768), (90, 70, 40)).save(image)
        labels = np.full((768, 768), 17, np.uint8)
        labels[300:650, 280:480] = 1
        Image.fromarray(labels).save(root / 'labels.png')
        points = [[100, 500], [650, 500], [350, 500], [0, 500], [100, 200], [100, 765]]
        projection = dict(reference=points, front=points, controls=dict(roll=0))
        (root / 'projection.json').write_text(json.dumps(projection))
        measurement = dict(comparison=dict(irisUsed=False, sourceAnatomyWarp=False,
                           apparentAngleErrorsDegrees=dict(yaw=error, pitch=0),
                           source=record(image), actualCapture=record(image)),
                           actualLabels=record(root / 'labels.png'), measurementUncertaintyPixels=3,
                           profiles=[dict(semantic='hair', y=y, source=[80, 680], actual=[100, 650])
                                     for y in range(280, 741, 20)])
        (root / 'measurement.json').write_text(json.dumps(measurement))
        spec = dict(kind='queen.observed-hair-sides-input.v1',
                    projection=record(root / 'projection.json'), measurement=record(root / 'measurement.json'),
                    policy=dict(verticalWindowPixels=[280, 380, 700, 765], interiorSupportPixels=100,
                                exteriorSupportPixels=80, skinClearancePixels=[30, 60]))
        (root / 'input.json').write_text(json.dumps(spec))
        return root / 'input.json'

    def test_measured_sides_preserve_skin_vertical_and_chart_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = self.fixture(root)
            with patch.dict(os.environ, QUEEN_OFFLINE_STAGE_ROOT=tmp):
                result = fit(manifest, root / 'out')
            values = np.fromfile(result['field']['path'], dtype='<f4').reshape(-1, 2) * 768
            np.testing.assert_allclose(values[:2, 0], [-17, 27], atol=1e-5)
            np.testing.assert_array_equal(values[:, 1], 0)
            np.testing.assert_array_equal(values[2:], 0)
            self.assertFalse(result['productionAccepted'])

    def test_unmatched_reference_is_refused_before_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = self.fixture(root, error=.51)
            with patch.dict(os.environ, QUEEN_OFFLINE_STAGE_ROOT=tmp):
                with self.assertRaisesRegex(ValueError, 'angles do not match'):
                    fit(manifest, root / 'out')
            self.assertFalse((root / 'out').exists())

    def test_padding_moves_only_where_native_output_coverage_is_zero(self):
        for occupied in [False, True]:
            with self.subTest(occupied=occupied), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                manifest = self.fixture(root)
                native = []
                for i in range(5):
                    pixels = np.zeros((768, 768, 4), np.uint8)
                    if occupied and i == 0:
                        pixels[500, 0, 3] = 255
                    file = root / ('native-' + str(i) + '.png')
                    Image.fromarray(pixels).save(file)
                    native.append(record(file))
                prepared = dict(media=dict(native=[dict(file=Path(r['path']).name, sha256=r['sha256']) for r in native]))
                (root / 'prepared.json').write_text(json.dumps(prepared))
                projection = json.loads((root / 'projection.json').read_text())
                projection['sourceNativePrepared'] = record(root / 'prepared.json')
                (root / 'projection.json').write_text(json.dumps(projection))
                spec = json.loads(manifest.read_text())
                spec['projection'] = record(root / 'projection.json')
                spec['nativeCoverage'] = native[0]
                spec['policy']['exteriorPolicy'] = 'carry-native-transparent-padding'
                manifest.write_text(json.dumps(spec))
                with patch.dict(os.environ, QUEEN_OFFLINE_STAGE_ROOT=tmp):
                    result = fit(manifest, root / 'out')
                values = np.fromfile(result['field']['path'], dtype='<f4').reshape(-1, 2) * 768
                self.assertAlmostEqual(float(values[3, 0]), 0 if occupied else -17, places=5)


if __name__ == '__main__':
    unittest.main()
