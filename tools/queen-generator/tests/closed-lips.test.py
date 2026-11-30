"""Visible false closures versus wet, puckered, and dark real closed lips."""
import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'lib/portrait-authoring/python'))
from closed_lips import pixels, measure
from oral_mask import recipe_for, MASK_MODE
from retry_prompts import prompt_for


class ClosedLips(unittest.TestCase):
    def test_real_false_closures_and_puckered_lips(self):
        root = ROOT/'tests/fixtures/closed-lips'
        cases = json.loads((root/'cases.json').read_text())
        self.assertEqual(sum(c['exposedEnamel'] for c in cases), 4)
        for c in cases:
            with self.subTest(photo=c['id']):
                image = Image.open(root/c['image']).convert('RGB')
                q = pixels(image, c['inner'], c['frame'], c['width'])
                self.assertEqual(q['exposedEnamel'], c['exposedEnamel'])

    def test_enamel_needs_broad_dental_edges_not_glints_or_pink_tissue(self):
        inner = [[10, 15], [35, 15], [60, 15], [60, 35], [35, 35], [10, 35]]
        image = np.zeros((50, 80, 3), dtype=np.uint8)
        image[20:23, 20:50] = [145, 132, 126]
        args = (inner, [35, 25, 70, 0], 80)
        self.assertTrue(pixels(image, *args)['exposedEnamel'])
        image[20:23, 20:50] = [215, 90, 115]
        self.assertFalse(pixels(image, *args)['exposedEnamel'])
        image[:] = 0
        image[20, 20:50:4] = 240
        self.assertFalse(pixels(image, *args)['exposedEnamel'])
        # Repeated glints in the same columns cannot inflate horizontal support.
        for y in [18, 23, 28]:
            image[y:y+2, 34:37] = 240
        self.assertFalse(pixels(image, *args)['exposedEnamel'])

    def test_real_photograph_and_independent_geometry_are_bound(self):
        root = ROOT/'tests/fixtures/closed-lips'
        case = next(c for c in json.loads((root/'cases.json').read_text()) if c['id']=='aster-up-wide-closed')
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            image = Image.new('RGB', (768, 768))
            image.paste(Image.open(root/case['image']), (0, 0))
            image.save(folder/'fixture.png')
            vision = dict(imageSize=[768,768], regions=dict(innerLips=case['inner']))
            (folder/'vision.json').write_text(json.dumps(vision))
            def record(path):
                data = path.read_bytes()
                return dict(path=str(path), bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
            row = dict(rgb=record(folder/'fixture.png'), vision=dict(**record(folder/'vision.json'), **vision),
                       mouth=dict(frame=case['frame'], outerWidthPx=case['width']))
            self.assertTrue(measure(row)['exposedEnamel'])
            wrong = copy.deepcopy(row)
            wrong['vision']['regions']['innerLips'][0][0] += 1
            with self.assertRaisesRegex(ValueError, 'geometry changed'):
                measure(wrong)
            with (folder/'fixture.png').open('ab') as handle:
                handle.write(b'changed')
            with self.assertRaisesRegex(ValueError, 'evidence changed'):
                measure(row)

    def test_closed_retries_use_measured_mask_and_closed_prompt(self):
        for width in [-1, 1]:
            job = dict(kind='grid', angle='up', frame=dict(prompt='original',expression=dict(jawOpen=0,mouthWidth=width)))
            self.assertNotIn('inputMode', recipe_for({}, job, 1))
            for attempt in [2, 3]:
                self.assertEqual(recipe_for({}, job, attempt)['inputMode'], MASK_MODE)
                self.assertIn('MMM', prompt_for(job, attempt))
                self.assertIn('No visible teeth', prompt_for(job, attempt))
                self.assertNotIn('lowered jaw', prompt_for(job, attempt))
        with self.assertRaises(ValueError):
            recipe_for({}, job, 4)


if __name__ == '__main__':
    unittest.main()
