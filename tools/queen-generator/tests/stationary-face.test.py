"""Actual Amara pose false positive, true motion and insufficient evidence."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-authoring/python'))
from stationary_face import measure, certified
from quality import assess


class StationaryFace(unittest.TestCase):
    def setUp(self):
        folder = ROOT/'tests/fixtures/amara-stationary-face'
        self.rows = json.loads((folder/'measurements.json').read_text())
        for row in self.rows.values():
            row['rgb']['path'] = str(folder/row['rgb']['path'])
        self.reference = self.rows['reference']

    def check(self, candidate, expected):
        report = measure(self.reference,candidate)
        self.assertEqual(certified(report,self.reference,candidate),expected)
        return report

    def test_real_masked_edit_preserves_head_despite_jaw_pose_bias(self):
        candidate = self.rows['stationary']
        self.assertGreater(abs(candidate['anglesDifferenceDegrees']['yaw']),4)
        self.assertIn('head-yaw-drift',[e['code'] for e in assess(candidate,self.reference,'grid')['reasons']])
        candidate['stationaryUpperFace'] = self.check(candidate,True)
        result = assess(candidate,self.reference,'grid')
        self.assertEqual(result['status'],'accepted',result['reasons'])
        self.assertTrue(result['features']['stationaryUpperFace']['certified'])
        # Passing pose evidence must never excuse a failed oral aperture.
        candidate['mouth']['centralOpeningPx'] = 0
        self.assertIn('mouth-not-open',[e['code'] for e in assess(candidate,self.reference,'grid')['reasons']])

    def test_real_head_change_fails_despite_stationary_hair(self):
        self.check(self.rows['moved'],False)

    def test_orbital_tracking_is_independent_of_iris_coordinates(self):
        # The native photographs stay unchanged: this tests the anatomical
        # frame, not permission to ignore actual pixel motion during gaze.
        for name, expected in [('stationary',True),('moved',False)]:
            candidate = self.rows[name]
            baseline = measure(self.reference,candidate)
            for dx,dy in [(-.015,0),(.015,0),(0,-.012),(0,.012),(-.03,.02)]:
                reference = copy.deepcopy(self.reference)
                for i in range(468,478):
                    reference['landmarks'][i][0] += dx
                    reference['landmarks'][i][1] += dy
                report = measure(reference,candidate)
                self.assertEqual(report['regions'],baseline['regions'])
                self.assertEqual(certified(report,reference,candidate),expected)
                # Even unchanged regional metrics cannot transfer provenance.
                with self.assertRaises(ValueError):
                    certified(baseline,reference,candidate)

    def test_iris_centred_certificate_cannot_be_reused(self):
        candidate = self.rows['stationary']
        report = self.check(candidate,True)
        report['method'] = 'three-region-forward-backward-lk-v1'
        with self.assertRaises(ValueError):
            certified(report,self.reference,candidate)
        candidate = copy.deepcopy(candidate)
        candidate['stationaryUpperFace'] = report
        with self.assertRaises(ValueError):
            assess(candidate,self.reference,'grid')

    def test_translation_nose_warp_and_flat_images_cannot_certify(self):
        a = np.asarray(Image.open(self.reference['rgb']['path']))
        yy,xx = np.mgrid[:768,:768].astype(np.float32)
        nose = np.asarray(self.reference['landmarks'][1][:2])*768
        weight = np.exp(-((xx-nose[0])**2+(yy-nose[1])**2)/(2*25**2))
        samples = [cv2.warpAffine(a,np.float32([[1,0,2],[0,1,0]]),(768,768)),
                   cv2.remap(a,(xx-5*weight).astype(np.float32),yy,cv2.INTER_LINEAR),
                   np.full_like(a,128)]
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory).resolve()/'candidate.png'
            for sample in samples:
                Image.fromarray(sample).save(file)
                data = file.read_bytes()
                row = copy.deepcopy(self.rows['stationary'])
                row['rgb'] = dict(path=str(file),bytes=len(data),sha256=hashlib.sha256(data).hexdigest())
                self.check(row,False)
            # Even identical blank images have no trackable anatomical proof.
            self.reference['rgb'] = row['rgb']
            self.check(row,False)

    def test_photo_and_geometry_provenance_cannot_be_transferred(self):
        candidate = self.rows['stationary']
        report = self.check(candidate,True)
        with self.assertRaises(ValueError):
            certified(report,self.reference,self.rows['moved'])
        changed = copy.deepcopy(self.reference)
        changed['landmarks'][1][0] += .01
        with self.assertRaises(ValueError):
            certified(report,changed,candidate)
        changed = copy.deepcopy(candidate)
        changed['rgb']['sha256'] = '0'*64
        with self.assertRaises(ValueError):
            measure(self.reference,changed)
        # A boolean cannot replace the three regional measurements.
        report['regions'] = []
        report['certified'] = True
        with self.assertRaises(ValueError):
            certified(report,self.reference,candidate)


if __name__ == '__main__':
    unittest.main()
