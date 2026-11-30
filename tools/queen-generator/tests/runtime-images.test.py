"""Export policy: visible RGBA survives lossless encoding; metadata does not."""
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageCms

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
spec = importlib.util.spec_from_file_location(
    'runtime_images', Path(__file__).parents[1] / 'lib/portrait-build/python/encode_runtime_images.py')
encoder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(encoder)


class RuntimeImageTests(unittest.TestCase):
    def test_registered_master_keeps_uncompressed_pixels_and_rejects_lossy_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rgba = np.random.default_rng(18).integers(0, 256, (32, 32, 4), dtype=np.uint8)
            rgba[0, :, 3] = 0
            Image.fromarray(rgba).save(root / 'input.png')
            row = dict(key='portrait', role='photo', source=str(root / 'input.png'),
                       master=str(root / 'master.png'), output=str(root / 'out.webp'))
            request = dict(mode='webp90', strictWebp90=True, images=[row], report=str(root / 'report.json'))
            request_file = root / 'request.json'
            request_file.write_text(json.dumps(request))
            encoder.encode(request_file)
            self.assertTrue(np.array_equal(np.array(Image.open(row['master'])), rgba))
            self.assertTrue(np.array_equal(np.array(Image.open(row['output']))[:, :, 3], rgba[:, :, 3]))
            self.assertFalse(encoder.is_lossless_source(Path(row['output']).read_bytes()))
            request['images'] = [dict(row, source=row['output'], master=str(root / 'fake.png'))]
            request_file.write_text(json.dumps(request))
            with self.assertRaisesRegex(ValueError, 'Missing lossless input'):
                encoder.encode(request_file)
            self.assertFalse((root / 'fake.png').exists())

    def test_extended_lossless_input_is_exported_without_redundant_canvas_wrapper(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rgba = np.full((32, 32, 4), [120, 80, 60, 255], dtype=np.uint8)
            rgba[:, :8, 3] = 128
            raw = io.BytesIO()
            Image.fromarray(rgba).save(raw, format='WEBP', lossless=True, exact=True)
            simple = raw.getvalue()
            self.assertEqual(simple[12:16], b'VP8L')
            canvas = b'VP8X' + (10).to_bytes(4, 'little') + bytes([16, 0, 0, 0]) + (31).to_bytes(3, 'little') * 2
            extended = b'RIFF' + (len(simple) - 8 + len(canvas)).to_bytes(4, 'little') + b'WEBP' + canvas + simple[12:]
            self.assertTrue(np.array_equal(np.array(Image.open(io.BytesIO(extended)).convert('RGBA')), rgba))
            self.assertFalse(encoder.reusable_webp(extended))
            (root/'source.webp').write_bytes(extended)
            report = encoder.encode_baseline(dict(key='photo', role='photo', source=str(root/'source.webp'), output=str(root/'output.webp')), 'lossless')
            output = (root/'output.webp').read_bytes()
            self.assertEqual(output[12:16], b'VP8L')
            self.assertEqual(report['visibleRgbRMSE'], 0)
            self.assertTrue(np.array_equal(np.array(Image.open(io.BytesIO(output)).convert('RGBA')), rgba))

    def test_worker_count_follows_requested_cpu_rule(self):
        for cpus, expected in ((1,2),(2,2),(3,2),(10,9),(None,2)):
            with self.subTest(cpus=cpus):
                self.assertEqual(encoder.image_worker_count(cpus),expected)

    def test_parallel_baselines_are_byte_identical_and_keep_report_order(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            rng=np.random.default_rng(77)
            images=[]
            for index in range(8):
                rgba=rng.integers(0,256,(48,48,4),dtype=np.uint8)
                rgba[:8,:,3]=0
                source=root/(str(index)+'.png')
                Image.fromarray(rgba).save(source)
                images.append(dict(key=str(index),role='photo',source=str(source)))
            for mode in ('lossless','webp90'):
                reports=[]
                for workers in (1,4):
                    dest=root/(mode+'-'+str(workers));dest.mkdir()
                    rows=[dict(row,output=str(dest/(row['key']+'.webp'))) for row in images]
                    request=dict(mode=mode,images=rows,report=str(dest/'report.json'))
                    (dest/'request.json').write_text(json.dumps(request))
                    with patch.object(encoder,'image_worker_count',return_value=workers):
                        encoder.encode(dest/'request.json')
                    reports.append(json.loads((dest/'report.json').read_text()))
                self.assertEqual(reports[0],reports[1])
                self.assertEqual([row['key'] for row in reports[1]],[row['key'] for row in images])
                for row in images:
                    self.assertEqual((root/(mode+'-1')/(row['key']+'.webp')).read_bytes(),
                                     (root/(mode+'-4')/(row['key']+'.webp')).read_bytes())

    def test_worker_failure_propagates_without_a_final_report(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            request=dict(mode='webp90',report=str(root/'report.json'),images=[dict(
                key='missing',role='photo',source=str(root/'missing.png'),output=str(root/'out.webp'))])
            (root/'request.json').write_text(json.dumps(request))
            with self.assertRaises(FileNotFoundError):
                encoder.encode(root/'request.json')
            self.assertFalse((root/'report.json').exists())

    def test_metadata_removed_with_alpha_and_visible_colours_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rgba = np.zeros((32, 32, 4), dtype=np.uint8)
            rgba[:, :, :3] = [120, 70, 180]
            rgba[:, :, 3] = np.arange(32, dtype=np.uint8)[None, :] * 8
            profile = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
            Image.fromarray(rgba).save(
                root / 'source.webp', format='WEBP', lossless=True, exact=True,
                icc_profile=profile, exif=b'Exif\x00\x00test', xmp=b'<xmp>description</xmp>')
            request = dict(mode='lossless', report=str(root / 'report.json'), images=[
                dict(key='texture', role='photo', source=str(root / 'source.webp'),
                     output=str(root / 'output.webp'))])
            (root / 'request.json').write_text(json.dumps(request))
            encoder.encode(root / 'request.json')
            output = Image.open(root / 'output.webp')
            self.assertTrue({'icc_profile', 'exif', 'xmp'}.isdisjoint(output.info))
            pixels = np.array(output.convert('RGBA'))
            self.assertTrue(np.array_equal(pixels[:, :, 3], rgba[:, :, 3]))
            visible = rgba[:, :, 3] > 0
            self.assertTrue(np.array_equal(pixels[visible], rgba[visible]))
            self.assertTrue(encoder.reusable_webp((root / 'output.webp').read_bytes()))
            self.assertFalse(encoder.reusable_webp((root / 'source.webp').read_bytes()))

    def test_numeric_masks_keep_exact_channels(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            mask = np.arange(64, dtype=np.uint8).reshape(8, 8)
            Image.fromarray(mask).save(root / 'rim.png')
            request = dict(mode='webp90', report=str(root / 'report.json'), images=[
                dict(key='rim', role='rim', source=str(root / 'rim.png'),
                     output=str(root / 'rim.bin'))])
            (root / 'request.json').write_text(json.dumps(request))
            encoder.encode(root / 'request.json')
            self.assertEqual((root / 'rim.bin').read_bytes(), mask.tobytes())

    def test_prepared_oral_material_is_encoded_instead_of_recycling_small_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # Source has no teeth. Preparation recovered a supported crown;
            # its shape must survive either export without resegmentation.
            source = np.zeros((256, 256, 4), dtype=np.uint8)
            source[:, :, :] = [20, 5, 5, 255]
            Image.fromarray(source).save(root/'source.webp', lossless=True)
            prepared = source.copy()
            prepared[155:185, 75:185, :3] = [180, 170, 155]
            prepared[:128, :, :] = [60, 30, 30, 128]
            (root/'prepared.rgba').write_bytes(prepared.tobytes())
            for mode in ['lossless', 'webp90']:
                request = dict(mode=mode,report=str(root/(mode+'.json')),images=[dict(
                    key='mouth-5',role='photo',source=str(root/'source.webp'),
                    premultipliedRgba=str(root/'prepared.rgba'),output=str(root/(mode+'.webp')))])
                (root/'request.json').write_text(json.dumps(request))
                encoder.encode(root/'request.json')
                image=np.array(Image.open(root/(mode+'.webp')).convert('RGBA'))
                self.assertTrue(np.array_equal(image[:,:,3],prepared[:,:,3]))
                self.assertGreater(int(image[170,100,1]),150)
                self.assertLess(int(image[200,100,1]),15)
                if mode=='lossless':
                    premult=np.floor(image[:,:,:3].astype(float)*image[:,:,3:4]/255+.5).astype(np.uint8)
                    self.assertTrue(np.array_equal(premult,prepared[:,:,:3]))


if __name__ == '__main__':
    unittest.main()
