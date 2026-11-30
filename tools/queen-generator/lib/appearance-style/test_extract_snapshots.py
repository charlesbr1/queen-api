import hashlib
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np
from PIL import Image
from input_snapshot import read_snapshot,digest_bytes


class ReviewedImageSnapshotTests(unittest.TestCase):
    def test_an_explicit_null_digest_never_disables_input_verification(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'input.bin';data = b'original bytes';path.write_bytes(data)
            self.assertEqual(read_snapshot(path), data)
            self.assertEqual(read_snapshot(path, digest_bytes(data)), data)
            for invalid in [None, '', '0'*64]:
                with self.subTest(digest=invalid), self.assertRaises(ValueError):
                    read_snapshot(path, invalid)

    def run_extract(self, root, source, edited, mask, swap):
        def png(pixels):
            data = io.BytesIO()
            Image.fromarray(pixels).save(data, format='PNG')
            return data.getvalue()
        source_path, edited_path, mask_path = [root/name for name in ['base.png', 'edited.png', 'mask.png']]
        for path, pixels in [(source_path, source), (edited_path, edited), (mask_path, mask)]:
            path.write_bytes(png(pixels))
        request = root/'request.json'
        request.write_text(json.dumps(dict(encoding='lossless', report=str(root/'report.json'), images=[dict(
            group='portrait', index=0, source=str(source_path), edited=str(edited_path), mask=str(mask_path),
            imageSha256=hashlib.sha256(edited_path.read_bytes()).hexdigest(),
            maskSha256=hashlib.sha256(mask_path.read_bytes()).hexdigest(), size=[4, 4], output=str(root/'patch.webp'))])))
        original_read = Path.read_bytes
        swapped = False
        def read_and_replace(path):
            nonlocal swapped
            data = original_read(path)
            if not swapped and path.name == swap[0]:
                swapped = True
                path.write_bytes(png(swap[1]))
            return data
        script = Path(__file__).with_name('extract_patches.py')
        with mock.patch.object(Path, 'read_bytes', read_and_replace), mock.patch.object(sys, 'argv', [str(script), str(request)]):
            runpy.run_path(str(script), run_name='__main__')
        self.assertTrue(swapped)

    def test_export_uses_the_exact_reviewed_pixels_even_if_the_editor_replaces_the_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = np.full((4, 4, 4), [90, 60, 40, 255], np.uint8)
            edited = source.copy(); edited[1, 1] = [180, 25, 65, 255]
            replacement = edited.copy(); replacement[1, 1] = [15, 220, 30, 255]
            mask = np.zeros((4, 4), np.uint8); mask[1, 1] = 255
            self.run_extract(root, source, edited, mask, ('edited.png', replacement))
            result = np.array(Image.open(root/'patch.webp').convert('RGBA'))
            self.assertTrue(np.array_equal(result[0, 0], edited[1, 1]))

    def test_a_mask_replaced_after_hashing_cannot_authorize_unreviewed_pixels(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = np.full((4, 4, 4), [90, 60, 40, 255], np.uint8)
            edited = source.copy(); edited[1, 1:3] = [180, 25, 65, 255]
            mask = np.zeros((4, 4), np.uint8); mask[1, 1] = 255
            replacement = mask.copy(); replacement[1, 2] = 255
            with self.assertRaisesRegex(AssertionError, 'outside reviewed support'):
                self.run_extract(root, source, edited, mask, ('mask.png', replacement))


if __name__ == '__main__':
    unittest.main()
