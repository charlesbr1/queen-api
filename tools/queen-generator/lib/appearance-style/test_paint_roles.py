"""Shared source charts must retain independently editable material roles."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image


class SharedChartPaintingTests(unittest.TestCase):
    def check_pipeline(self, category):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            scripts = Path(__file__).resolve().parent
            def write_image(name, pixels):
                path = root / name
                Image.fromarray(pixels).save(path)
                return path
            def record(path):
                return dict(file=str(path), sha256=hashlib.sha256(path.read_bytes()).hexdigest())
            def write_json(name, value):
                path = root / name
                path.write_text(json.dumps(value))
                return path
            y, x = np.mgrid[:20, :20]
            rgba = np.empty((20, 20, 4), np.uint8)
            rgba[:, :, :3] = np.stack([120+x+y, 90+x+y, 75+x+y], axis=2)
            rgba[:, :, 3] = 255
            source = write_image('shared.png', rgba)
            reference = write_image('reference.png', rgba + np.array([6, 0, 0, 0], np.uint8))
            inventory = dict(schema='queen.makeup.inventory.v1', baseSha256='a'*64,
                images=[dict(group=g, index=0, **record(source)) for g in ['portrait', 'expressions']])
            inventory_path = write_json('inventory.json', inventory)
            images = []
            protected = write_image('protected.png', np.zeros((20, 20), np.uint8))
            weights = np.zeros((20, 20, 3), np.uint8)
            weights[:10, :, 0] = 255
            weights[10:, :, 1] = 255
            calibration_mask = write_image('calibration.png', weights)
            for index, group in enumerate(['portrait', 'expressions']):
                mask = weights.copy()
                if index:
                    mask[:, :10] = 0
                else:
                    mask[:, 10:] = 0
                images.append(dict(group=group, index=0,
                    mask=record(write_image(group+'.png', mask)), protected=record(protected)))
            recipe = dict(inventory=str(inventory_path), images=images, reference=record(reference))
            if category == 'mouth':
                recipe.update(schema='queen.makeup.mouth-paint.v1',
                    referenceMask=record(calibration_mask), calibrationMask=record(calibration_mask))
            else:
                calibration = write_json('calibration.json', dict(baseSha256='a'*64,
                    referenceSha256=record(reference)['sha256'], deltaLAB=[[-6, 1, -2], [-3, 1, -1], [0, 0, 0]]))
                recipe.update(schema='queen.makeup.eyes-paint.v1', baseSha256='a'*64,
                    calibration=record(calibration))
            recipe_path = write_json('recipe.json', recipe)
            edited = root/'edited'
            subprocess.run([sys.executable, str(scripts/('paint_'+category+'.py')),
                            '--recipe', str(recipe_path), '--out', str(edited)],
                           check=True, capture_output=True)
            self.assertEqual({p.name for p in edited.glob('*.png')}, {'portrait-0.png', 'expressions-0.png'})
            a = np.array(Image.open(edited/'portrait-0.png'))
            b = np.array(Image.open(edited/'expressions-0.png'))
            self.assertFalse(np.array_equal(a, b))
            self.assertTrue(np.array_equal(a[:, 10:], rgba[:, 10:]))
            self.assertTrue(np.array_equal(b[:, :10], rgba[:, :10]))
            request = write_json('draft.request.json', dict(inventory=inventory,
                inventoryDirectory=str(root), edited=str(edited), reference=str(reference),
                id='shared-roles', name='Shared roles', category=category, out=str(root/'draft')))
            subprocess.run([sys.executable, str(scripts/'draft_edits.py'), str(request)],
                           check=True, capture_output=True)
            edits = json.loads((root/'draft/edits.json').read_text())['images']
            self.assertEqual([(e['group'], e['index']) for e in edits], [('portrait', 0), ('expressions', 0)])
            self.assertEqual(record(source)['sha256'], inventory['images'][0]['sha256'])

    def test_eye_paint_and_review_keep_roles_with_shared_source(self):
        self.check_pipeline('eyes')

    def test_lip_paint_and_review_keep_roles_with_shared_source(self):
        self.check_pipeline('mouth')


if __name__ == '__main__':
    unittest.main()
