import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from compose_observed_pose_displacements import compose
from fit_observed_hair_outline import record


class ObservedSupportCompositionTests(unittest.TestCase):
    def fixture(self, root, singular=False):
        observations = []
        matrix = [[1, 0], [1, 0] if singular else [.25, .75]]
        for i in range(2):
            field = np.array([[.01 + i * .01, 0], [.02, 0]], dtype='<f4')
            field.tofile(root / f'field{i}.f32')
            np.array([1, 1 if i == 0 else 0], np.uint8).tofile(root / f'mask{i}.u8')
            (root / f'projection{i}.json').write_text(json.dumps(dict(supportWeights=matrix[i])))
            observation = dict(kind='queen.observed-hair-side-displacement.v1',
                               sourceRgbImported=False, skinVolumeFit=False,
                               projection=record(root / f'projection{i}.json'),
                               field=record(root / f'field{i}.f32'), eligibleMask=record(root / f'mask{i}.u8'))
            (root / f'observation{i}.json').write_text(json.dumps(observation))
            observations.append(record(root / f'observation{i}.json'))
        file = root / 'input.json'
        file.write_text(json.dumps(dict(kind='queen.observed-displacement-composition-input.v1',
                                        nodes=[0, 1], observations=observations)))
        return file

    def test_overlapping_sites_reconstruct_and_intersect_semantic_locks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = self.fixture(root)
            with patch.dict(os.environ, QUEEN_OFFLINE_STAGE_ROOT=tmp):
                result = compose(manifest, root / 'out')
            fields = np.array([np.fromfile(n['field']['path'], dtype='<f4').reshape(-1, 2) for n in result['nodes']])
            self.assertLess(result['reconstructionMaximumPixels'], 1e-4)
            np.testing.assert_allclose(np.array(result['supportMatrix']) @ fields[:, 0, 0], [.01, .02], atol=1e-8)
            np.testing.assert_array_equal(fields[:, 1], 0)
            self.assertFalse(result['productionAccepted'])

    def test_duplicate_observed_sites_are_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = self.fixture(root, singular=True)
            with patch.dict(os.environ, QUEEN_OFFLINE_STAGE_ROOT=tmp):
                with self.assertRaisesRegex(ValueError, 'independently conditioned'):
                    compose(manifest, root / 'out')
            self.assertFalse((root / 'out').exists())


if __name__ == '__main__':
    unittest.main()
