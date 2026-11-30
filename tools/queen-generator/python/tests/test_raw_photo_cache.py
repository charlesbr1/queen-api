"""Input provenance and cache invalidation, without loading FLUX or MLX."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import generate_raw_photo_views as raw


class RawPhotoCacheTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        photo = self.root / 'original.png'
        Image.new('RGB', (1024, 1024), (127, 128, 129)).save(photo)
        self.source = dict(path=str(photo), sha256=raw.fixed.sha256(photo), role='original-head-photo')
        self.frames = [dict(pointId=9, yaw=0, pitch=-10, prompt='A centered upward nod.')]
        self.manifest = dict(schema=raw.SCHEMA, source=self.source, frames=self.frames)
        self.recipe = raw.generation_recipe()
        self.out = self.root / 'output'
        self.out.mkdir()
        file = self.out / raw.filename(self.frames[0])
        Image.new('RGB', (768, 768), 'gray').save(file)
        self.row = dict(**self.frames[0], rgb=str(file), sha256=raw.fixed.sha256(file),
                       sourceSha256=self.source['sha256'], requestKey=raw.frame_key(self.recipe, self.source, self.frames[0]))
        self.report = dict(recipe=self.recipe, sourceSha256=self.source['sha256'], frames=[self.row])
        self.save()

    def save(self):
        (self.out / 'receipt.json').write_text(json.dumps(self.report))

    def test_same_inputs_reuse_without_model(self):
        _, frames = raw.validate_manifest(self.manifest)
        _, seen = raw.cached_frames(self.out, self.recipe, self.source, frames)
        self.assertEqual(list(seen), [9])
        self.assertNotIn('mflux', sys.modules)

    def test_changed_prompt_or_pose_refuses_cache(self):
        for changes in [dict(prompt='A downward nod.'), dict(pitch=-20), dict(pointId=10)]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                raw.cached_frames(self.out, self.recipe, self.source, [{**self.frames[0], **changes}])

    def test_changed_original_or_recipe_refuses_cache(self):
        with self.assertRaises(ValueError):
            raw.cached_frames(self.out, self.recipe, {**self.source, 'sha256': 'f'*64}, self.frames)
        with self.assertRaises(ValueError):
            raw.cached_frames(self.out, {**self.recipe, 'seed': 87}, self.source, self.frames)
        Path(self.source['path']).write_bytes(b'changed')
        with self.assertRaises(ValueError):
            raw.validate_manifest(self.manifest)

    def test_corrupt_or_linked_output_refuses_cache(self):
        file = Path(self.row['rgb'])
        file.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            raw.cached_frames(self.out, self.recipe, self.source, self.frames)
        file.unlink()
        file.symlink_to(self.source['path'])
        with self.assertRaises(ValueError):
            raw.cached_frames(self.out, self.recipe, self.source, self.frames)

    def test_receipt_cannot_move_output_or_hide_changed_prompt(self):
        for key, value in [('rgb', self.source['path']), ('prompt', 'altered'), ('sourceSha256', 'f'*64)]:
            self.report['frames'] = [{**self.row, key: value}]
            self.save()
            with self.subTest(key=key), self.assertRaises(ValueError):
                raw.cached_frames(self.out, self.recipe, self.source, self.frames)

    def test_frames_cannot_supply_warped_or_secondary_input(self):
        for key in ['guide', 'inputs', 'image_paths']:
            bad = copy.deepcopy(self.manifest)
            bad['frames'][0][key] = self.source['path']
            with self.subTest(key=key), self.assertRaises(ValueError):
                raw.validate_manifest(bad)
        bad = copy.deepcopy(self.manifest)
        bad['source']['role'] = 'generated-neutral'
        with self.assertRaises(ValueError):
            raw.validate_manifest(bad)

    def test_invalid_request_or_duplicate_refuses(self):
        for value in [float('nan'), True, 40]:
            bad = copy.deepcopy(self.manifest)
            bad['frames'][0]['yaw'] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                raw.validate_manifest(bad)
        bad = copy.deepcopy(self.manifest)
        bad['frames'] *= 2
        with self.assertRaises(ValueError):
            raw.validate_manifest(bad)


if __name__ == '__main__':
    unittest.main()
