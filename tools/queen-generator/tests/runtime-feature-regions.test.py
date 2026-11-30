import hashlib, json, random, subprocess, sys, tempfile, unittest
from pathlib import Path
from PIL import Image

HELPER = Path(__file__).resolve().parents[1] / 'lib/portrait-build/python/encode_feature_regions.py'


class FeatureRegions(unittest.TestCase):
    def test_required_regions_remain_regions_even_when_lossless_is_larger(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory)
            image = Image.frombytes('RGB', (32, 32), random.Random(4).randbytes(32*32*3))
            image.save(p/'source.webp', quality=1)
            source = (p/'source.webp').read_bytes()
            row = dict(key='expression-0', source=str(p/'source.webp'), sourceSha256=hashlib.sha256(source).hexdigest(),
                       sourceSize=[32, 32], rectangles=[[0, 0, 10, 10], [20, 20, 30, 30]], output=str(p/'regions.webp'))
            (p/'request.json').write_text(json.dumps(dict(rows=[row], report=str(p/'report.json'))))
            subprocess.run([sys.executable, str(HELPER), str(p/'request.json')], check=True)
            result = json.loads((p/'report.json').read_text())['rows'][0]
            self.assertEqual(result['selected'], 'lossless-regions')
            self.assertGreater(result['bytes'], len(source))
            native, atlas = Image.open(p/'source.webp').convert('RGBA'), Image.open(p/'regions.webp').convert('RGBA')
            for region in result['regions']:
                x, y, w, h = region['source']; dx, dy = region['destination']
                self.assertEqual(atlas.crop((x, y, x+w, y+h)).tobytes(), native.crop((dx, dy, dx+w, dy+h)).tobytes())
            self.assertTrue(result['regionPixelsExact'])


if __name__ == '__main__':
    unittest.main()
