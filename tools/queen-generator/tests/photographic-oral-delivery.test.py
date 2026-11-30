"""Exact delivery of acquired whole-mouth RGBA; no model/inference is used."""
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
spec = importlib.util.spec_from_file_location('photographic_delivery_encoder', Path(__file__).parents[1] / 'lib/portrait-build/python/encode_runtime_images.py')
encoder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(encoder)


class PhotographicOralDeliveryTests(unittest.TestCase):
    def create_tile(self, root):
        rng = np.random.default_rng(142)
        alpha = rng.integers(0, 256, (256, 256, 1), dtype=np.uint8)
        straight = rng.integers(0, 256, (256, 256, 3), dtype=np.uint8)
        premult = np.concatenate((np.floor(straight.astype(float) * alpha / 255 + .5).astype(np.uint8), alpha), axis=2)
        source = np.full((256, 256, 4), [20, 10, 5, 255], dtype=np.uint8)
        Image.fromarray(source).save(root / 'source.webp', lossless=True, exact=True)
        (root / 'prepared.rgba').write_bytes(premult.tobytes())
        row = dict(key='mouth-4', role='oral-photo', source=str(root / 'source.webp'),
                   premultipliedRgba=str(root / 'prepared.rgba'), output=str(root / 'encoded.webp'))
        return row, premult

    def test_production_webp90_request_preserves_every_premultiplied_channel(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            row, original = self.create_tile(root)
            report = encoder.encode_baseline(row, 'webp90')
            self.assertEqual(report['selected'], 'lossless')
            self.assertEqual(report['visibleRgbRMSE'], 0)
            self.assertTrue(report['alphaExact'])
            decoded = np.array(Image.open(row['output']).convert('RGBA'))
            restored = decoded.copy()
            restored[:, :, :3] = np.floor(decoded[:, :, :3].astype(float) * decoded[:, :, 3:4] / 255 + .5).astype(np.uint8)
            self.assertTrue(np.array_equal(restored, original))
            self.assertEqual(report['encodedSha256'], encoder.sha256(Path(row['output']).read_bytes()).hexdigest())

    def test_oral_role_refuses_nonmouth_and_wrong_dimensions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            row, _ = self.create_tile(root)
            with self.assertRaises(ValueError):
                encoder.encode_baseline(dict(row, key='portrait'), 'webp90')
            Image.new('RGBA', (64, 64), (50, 25, 10, 255)).save(root / 'small.png')
            with self.assertRaises(ValueError):
                encoder.encode_baseline(dict(key='mouth-4', role='oral-photo', source=str(root / 'small.png'), output=str(root / 'bad.webp')), 'webp90')

    def test_watermark_dispatch_skips_oral_and_keeps_other_photo_eligible(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            oral, original = self.create_tile(root)
            photo = dict(key='portrait', role='photo', source=oral['source'], output=str(root / 'portrait.webp'))
            calls = []

            class MarkerDouble:
                def __init__(self, config):
                    pass

                def mark(self, baseline, **kwargs):
                    calls.append(kwargs['source'].shape)
                    return baseline, dict(status='already-present', decoded=True)

            request = dict(mode='webp90', watermark={'enabled': True}, images=[oral, photo], report=str(root / 'report.json'))
            (root / 'request.json').write_text(json.dumps(request))
            with patch.object(encoder, 'RuntimeWatermarker', MarkerDouble):
                encoder.encode(root / 'request.json')
            reports = json.loads((root / 'report.json').read_text())
            self.assertEqual(len(calls), 1)
            self.assertEqual(reports[0]['key'], 'mouth-4')
            self.assertNotIn('watermark', reports[0])
            self.assertIn('watermark', reports[1])
            self.assertEqual(reports[0]['visibleRgbRMSE'], 0)
            decoded = np.array(Image.open(oral['output']).convert('RGBA'))
            restored = np.floor(decoded[:, :, :3].astype(float) * decoded[:, :, 3:4] / 255 + .5).astype(np.uint8)
            self.assertTrue(np.array_equal(restored, original[:, :, :3]))


if __name__ == '__main__':
    unittest.main()
