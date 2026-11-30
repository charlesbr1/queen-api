from pathlib import Path
import sys
import tempfile
import unittest
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
from incisal_edge import measure


class IncisalProbeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'source.png'
        image = np.full((128, 128, 3), 35, np.uint8)
        image[30:45] = [220, 210, 190]
        image[:, 64] = [55, 30, 20]  # unobservable interdental column
        Image.fromarray(image).save(self.path)
        self.row = dict(id='native', rgb=dict(path=str(self.path)),
                        vision=dict(regions=dict(innerLips=[[10, 30], [64, 30], [115, 30]])))
        self.seam = dict(frame=[64, 35, 100, 0], sourceDarkSplitY=.3, sourceLowerY=.4)

    def tearDown(self):
        self.tmp.cleanup()

    def test_observed_neighbour_keeps_other_contacts_and_native_rgb(self):
        before = self.path.read_bytes()
        fixed = measure(self.row, self.seam)
        selected = measure(self.row, self.seam, probe_columns=[52, 58, 65, 70, 76])
        self.assertEqual([p['pixel'][0] for p in fixed['points']], [52, 58, 64, 70, 76])
        for i in [0, 1, 3, 4]:
            for key in ['pixel', 'rgbAbove', 'rgbBelow', 'negativeLumaSlope']:
                self.assertEqual(fixed['points'][i][key], selected['points'][i][key])
        point = selected['points'][2]
        self.assertEqual(point['pixel'], [65., 44.5])
        self.assertEqual(point['rgbAbove'], [220., 210., 190.])
        self.assertEqual(point['rgbBelow'], [35., 35., 35.])
        self.assertEqual(self.path.read_bytes(), before)

    def test_selection_cannot_expand_span_reorder_or_interpolate_columns(self):
        for columns in [[51, 58, 65, 70, 76], [52, 58, 65, 70, 77],
                        [52, 65, 58, 70, 76], [52, 58, 65.5, 70, 76], [52, 65, 76]]:
            with self.assertRaises(ValueError):
                measure(self.row, self.seam, probe_columns=columns)


if __name__ == '__main__':
    unittest.main()
