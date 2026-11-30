import importlib.util
from pathlib import Path
import unittest
import numpy as np
from PIL import Image

file = Path(__file__).resolve().parents[2]/'lib/photo-pipeline/python/prepare-head-photo.py'
spec = importlib.util.spec_from_file_location('head_bridge', file)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

class NativeMaskTests(unittest.TestCase):
    def test_grayscale_values_unchanged(self):
        pixels = np.array([[0, 1, 127, 254, 255]], dtype=np.uint8)
        for image in [Image.fromarray(pixels), Image.fromarray(np.repeat(pixels[..., None], 3, axis=2))]:
            self.assertTrue(np.array_equal(bridge.native_mask_pixels(image), pixels))

    def test_color_and_alpha_encodings_rejected(self):
        pixels = np.array([[[0, 127, 255]]], dtype=np.uint8)
        for image in [Image.fromarray(pixels), Image.new('RGBA', (1, 1), (128, 128, 128, 255))]:
            with self.assertRaises(ValueError):
                bridge.native_mask_pixels(image)
