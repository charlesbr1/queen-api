import importlib.util
import io
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
import numpy as np
from PIL import Image

spec = importlib.util.spec_from_file_location('oral_images', Path(__file__).parents[1] / 'lib/portrait-build/python/encode_oral_scene_images.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class OralDelivery(unittest.TestCase):
    def fixture(self, root, rgba, role):
        source = root / 'source.png'
        Image.fromarray(rgba).save(source)
        raw = root / 'source.rgba'
        raw.write_bytes(module.premultiply(rgba).tobytes())
        return dict(key='mouth-0' if role == 'lip-region' else 'oral-0', role=role,
                    source=str(source), sourceSha256=sha256(source.read_bytes()).hexdigest(),
                    premultiplied=str(raw), premultipliedSha256=sha256(raw.read_bytes()).hexdigest(),
                    size=[rgba.shape[1], rgba.shape[0]], output=str(root / 'output.webp'))

    def test_all_alpha_values_preserve_acquired_premultiplied_pixels(self):
        with tempfile.TemporaryDirectory() as directory:
            rgba = np.random.default_rng(19).integers(0, 256, (7, 256, 4), dtype=np.uint8)
            rgba[:, :, 3] = np.arange(256, dtype=np.uint8)[None, :]
            row = self.fixture(Path(directory), rgba, 'oral-scene')
            result = module.encode_row(row)
            decoded = np.array(Image.open(row['output']).convert('RGBA'))
            self.assertTrue(np.array_equal(module.premultiply(decoded), module.premultiply(rgba)))
            self.assertTrue(np.array_equal(decoded[:, :, 3], rgba[:, :, 3]))
            self.assertTrue(result['premultipliedPixelsExact'])
            self.assertEqual(result['size'], [256, 7])

    def test_lip_storage_omits_bottom_half_without_resampling(self):
        with tempfile.TemporaryDirectory() as directory:
            rgba = np.random.default_rng(31).integers(0, 256, (256, 256, 4), dtype=np.uint8)
            row = self.fixture(Path(directory), rgba, 'lip-region')
            result = module.encode_row(row)
            decoded = np.array(Image.open(row['output']).convert('RGBA'))
            self.assertEqual(result['size'], [256, 128])
            self.assertTrue(np.array_equal(module.premultiply(decoded), module.premultiply(rgba[:128])))
            self.assertFalse(result['resampled'])

    def test_changed_pixels_and_wrong_roles_fail_before_delivery(self):
        with tempfile.TemporaryDirectory() as directory:
            row = self.fixture(Path(directory), np.full((4, 5, 4), 255, np.uint8), 'oral-scene')
            row['premultipliedSha256'] = '0' * 64
            with self.assertRaisesRegex(ValueError, 'Acquired oral pixels changed'):
                module.encode_row(row)
            self.assertFalse(Path(row['output']).exists())
            row['role'] = 'lip-region'
            with self.assertRaisesRegex(ValueError, '256px tile'):
                module.encode_row(row)

    def test_consistently_rehashed_wrong_raw_still_fails_png_binding(self):
        with tempfile.TemporaryDirectory() as directory:
            row = self.fixture(Path(directory), np.full((4, 5, 4), 255, np.uint8), 'oral-scene')
            raw = bytearray(Path(row['premultiplied']).read_bytes()); raw[0] = 254
            Path(row['premultiplied']).write_bytes(raw)
            row['premultipliedSha256'] = sha256(raw).hexdigest()
            with self.assertRaisesRegex(ValueError, 'Native PNG and acquired'):
                module.encode_row(row)
            self.assertFalse(Path(row['output']).exists())

    def test_webp90_compresses_colour_but_preserves_every_alpha_value(self):
        for role in ('oral-scene', 'lip-region', 'commissural'):
            with self.subTest(role=role), tempfile.TemporaryDirectory() as directory:
                rng = np.random.default_rng(17)
                rgba = np.full((256, 256, 4), [160, 100, 80, 255], np.uint8)
                rgba[:, :, :3] += rng.integers(0, 16, (256, 256, 3), dtype=np.uint8)
                rgba[:, :, 3] = np.arange(256, dtype=np.uint8)[None, :]
                row = self.fixture(Path(directory), rgba, role)
                if role == 'commissural':
                    row['key'] = 'commissural-0'
                result = module.encode_row(row, 'webp90')
                decoded = np.array(Image.open(row['output']).convert('RGBA'))
                height = 128 if role == 'lip-region' else 256
                self.assertEqual(result['encoding'], 'webp90')
                self.assertFalse(result['premultipliedPixelsExact'])
                self.assertGreater(result['visibleRgbRMSE'], 0)
                self.assertTrue(np.array_equal(decoded[:, :, 3], rgba[:height, :, 3]))
                self.assertEqual(result['size'], [256, height])
                self.assertFalse(result['resampled'])

    def test_webp90_keeps_source_binding_and_does_not_enlarge_simple_images(self):
        with tempfile.TemporaryDirectory() as directory:
            row = self.fixture(Path(directory), np.full((4, 5, 4), 255, np.uint8), 'oral-scene')
            result = module.encode_row(row, 'webp90')
            self.assertEqual(result['encoding'], 'lossless-webp')
            self.assertTrue(result['premultipliedPixelsExact'])
            Path(row['output']).unlink()
            row['premultipliedSha256'] = '0' * 64
            with self.assertRaisesRegex(ValueError, 'Acquired oral pixels changed'):
                module.encode_row(row, 'webp90')
            self.assertFalse(Path(row['output']).exists())
            with self.assertRaisesRegex(ValueError, 'Unknown final photo policy'):
                module.encode_row(row, 'webp10')


if __name__ == '__main__':
    unittest.main()
