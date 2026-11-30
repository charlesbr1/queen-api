"""Closed native measurement disagreement, independent pixels and source binding."""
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
sys.path.insert(0, str(ROOT / 'lib/portrait-authoring/python'))
from closed_head_contour import reconcile, load_measurements, contact_centres, MODEL_SHA256

FIXTURE = ROOT / 'tests/fixtures/closed-head-contours'
DATA = json.loads((FIXTURE / 'cases.json').read_text())


def inputs(case):
    image = Image.new('RGB', (768, 768))
    if 'crop' in case:
        image.paste(Image.open(FIXTURE / case['crop']), tuple(case['cropBox'][:2]))
    mp = np.zeros((478, 3))
    mp[DATA['mouthIndices']] = case['mouthLandmarks']
    return copy.deepcopy(case['vision']), mp, image


def record(path):
    data = path.read_bytes()
    return dict(path=str(path), bytes=len(data), sha256=hashlib.sha256(data).hexdigest())


class ClosedHeadContour(unittest.TestCase):
    def test_real_agreement_controls_and_actual_open_mouth_are_unchanged(self):
        unchanged = [case for case in DATA['cases'] if not case['changed']]
        self.assertEqual(len(unchanged), 27)
        self.assertTrue(any('open' in c['id'] for c in unchanged))
        for case in unchanged:
            with self.subTest(case=case['id']):
                vision, mp, image = inputs(case)
                result, audit = reconcile(vision, mp, image)
                self.assertFalse(audit['changed'])
                self.assertEqual(result, vision)

    def test_real_closed_disagreements_follow_photographed_seam_and_keep_all_other_controls(self):
        cases = [case for case in DATA['cases'] if case['changed']]
        self.assertEqual({c['id'] for c in cases}, {'amara-2', 'amara-4', 'solenne-3', 'solenne-4'})
        for case in cases:
            with self.subTest(case=case['id']):
                vision, mp, image = inputs(case)
                original = copy.deepcopy(vision)
                result, audit = reconcile(vision, mp, image)
                self.assertTrue(audit['changed'])
                self.assertEqual(vision, original)
                self.assertEqual({k: len(v) for k, v in result['regions'].items()},
                                 {k: len(v) for k, v in vision['regions'].items()})
                np.testing.assert_allclose(result['regions']['innerLips'], case['expectedInner'], atol=1e-10)
                self.assertEqual(audit['medianAliases'], [{'medianIndex': 6, 'innerIndex': 1},
                                                         {'medianIndex': 7, 'innerIndex': 4}])
                for region, points in vision['regions'].items():
                    if region not in ['innerLips', 'medianLine']:
                        self.assertEqual(result['regions'][region], points)
                for i, point in enumerate(vision['regions']['medianLine']):
                    if i not in [6, 7]:
                        self.assertEqual(result['regions']['medianLine'][i], point)
                self.assertEqual(result['regions']['medianLine'][6], result['regions']['innerLips'][1])
                self.assertEqual(result['regions']['medianLine'][7], result['regions']['innerLips'][4])
                self.assertEqual(reconcile(vision, mp, image)[0], result)

    def test_unobservable_or_ambiguous_support_is_refused_not_invented(self):
        case = next(c for c in DATA['cases'] if c['id'] == 'solenne-4')
        vision, mp, _ = inputs(case)
        for color in [(0, 0, 0), (128, 128, 128), (230, 80, 110)]:
            with self.assertRaisesRegex(ValueError, 'seam not observable'):
                reconcile(vision, mp, Image.new('RGB', (768, 768), color))
        bad = mp.copy()
        bad[80] = bad[78]
        with self.assertRaisesRegex(ValueError, 'single-valued'):
            reconcile(vision, bad, inputs(case)[2])
        bad = mp.copy()
        bad[13, 0] = np.nan
        with self.assertRaisesRegex(ValueError, 'Finite native'):
            reconcile(vision, bad, inputs(case)[2])

    def test_independent_exposed_enamel_is_never_closed_by_the_correction(self):
        case = next(c for c in DATA['cases'] if c['id'] == 'solenne-4')
        vision, mp, image = inputs(case)
        from unittest.mock import patch
        # Pixel classifier has its own real photographed enamel regression set.
        with patch('closed_head_contour.pixels', return_value={'exposedEnamel': True}):
            result, audit = reconcile(vision, mp, image)
        self.assertFalse(audit['changed'])
        self.assertEqual(audit['reason'], 'real-enamel-opening-retained')
        self.assertEqual(result, vision)

    def test_missing_photographic_support_at_frame_edge_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'leaves the native photograph'):
            contact_centres(Image.new('RGB', (768, 768)), np.array([.1, .1, 1, 0]),
                            np.array([1., 0.]), np.array([0., 1.]),
                            np.arange(6.), np.zeros(6), np.ones(6),
                            np.column_stack((np.arange(6.), np.zeros(6))), 2.)

    def test_cache_requires_exact_photo_model_measurement_and_row(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            photo, bank, mapping, measured = [folder / name for name in ['native.png', 'bank.json', 'mapping.json', 'mp.json']]
            Image.new('RGB', (768, 768)).save(photo)
            rgb = record(photo)
            rows = [dict(pointId=0, rgb=rgb)]
            bank.write_text(json.dumps(dict(nodes=rows)))
            mp = inputs(next(c for c in DATA['cases'] if c['id'] == 'solenne-4'))[1]
            doc = dict(schema='queen.native-pose.measurements.v1', modelSha256=MODEL_SHA256,
                       mediapipeVersion='0.10.21', sourceRgbEdited=False,
                       rows=[dict(id='native', imageSha256=rgb['sha256'], faces=1, landmarks=mp.tolist())])

            def save(document=doc):
                measured.write_text(json.dumps(document))
                payload = dict(schema='queen.head.closed-measurements.v1', sourceBankSha256=record(bank)['sha256'],
                               rows=[dict(pointId=0, rgbSha256=rgb['sha256'], measurement=record(measured), rowId='native')])
                mapping.write_text(json.dumps(payload))
                return payload

            save()
            self.assertEqual(load_measurements(mapping, bank, rows)[0]['value']['landmarks'], mp.tolist())
            for mutate in [lambda d: d.update(modelSha256='0'*64),
                           lambda d: d.update(mediapipeVersion='other'),
                           lambda d: d['rows'][0].update(imageSha256='0'*64),
                           lambda d: d['rows'][0].update(id='parent1024'),
                           lambda d: d['rows'].append(copy.deepcopy(d['rows'][0]))]:
                bad = copy.deepcopy(doc)
                mutate(bad)
                save(bad)
                with self.assertRaises(ValueError):
                    load_measurements(mapping, bank, rows)
            save()
            measured.write_text(measured.read_text() + ' ')
            with self.assertRaisesRegex(ValueError, 'evidence changed'):
                load_measurements(mapping, bank, rows)
            payload = save()
            payload['rows'] = []
            mapping.write_text(json.dumps(payload))
            with self.assertRaisesRegex(ValueError, 'Complete hash-bound'):
                load_measurements(mapping, bank, rows)
            payload = save()
            payload['sourceBankSha256'] = '0'*64
            mapping.write_text(json.dumps(payload))
            with self.assertRaisesRegex(ValueError, 'Complete hash-bound'):
                load_measurements(mapping, bank, rows)
            save()
            photo.write_bytes(photo.read_bytes() + b'changed')
            with self.assertRaisesRegex(ValueError, 'evidence changed'):
                load_measurements(mapping, bank, rows)


if __name__ == '__main__':
    unittest.main()
