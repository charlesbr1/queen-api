import copy
import hashlib
import json
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
from lip_boundaries import audit_native_mobile_boundary
import mouth_chart as atlas

FIXTURE = Path(__file__).parent / 'fixtures/native-lip-crosscheck'

def record(p):
    b = p.read_bytes()
    return dict(path=str(p.resolve()), sha256=hashlib.sha256(b).hexdigest(), bytes=len(b))

class NativePhotometricCrosscheck(unittest.TestCase):
    def run_audit(self, key, contact=False, alter_trace=None, alter_maps=None):
        fixture = json.loads((FIXTURE/'observations.json').read_text())
        trace = copy.deepcopy(fixture[key])
        trace.update(size=[200, 200], native=record(FIXTURE/'native-mouth.png'))
        if contact:
            trace['contact'] = True
            trace['lower'] = copy.deepcopy(trace['upper'])
        if alter_trace is not None:
            alter_trace(trace)
        def normalized(points):
            return ((np.asarray(points)+.5)*768/200-.5).tolist()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'trace.json'
            path.write_text(json.dumps(trace))
            row = dict(rgb=dict(sha256=trace['native']['sha256']), opening=0 if contact else 1,
                observedMobileLabialBoundary=dict(trace=record(path)),
                vision=dict(regions=dict(outerLips=normalized(fixture['visionOuterLips']))),
                mouth=dict(outer20=dict(points=normalized(fixture['outer20']))))
            before = copy.deepcopy(row)
            pixels = (FIXTURE/'native-mouth.png').read_bytes()
            lips = np.asarray(row['vision']['regions']['outerLips'])
            left, right = sorted([lips[13], lips[7]], key=lambda p:p[0])
            frame = np.r_[(left+right)/2, right-left]
            outer = atlas.to_local(row['mouth']['outer20']['points'], frame)
            curves = [atlas.to_local(normalized(trace[k]), frame) for k in ('upper','lower')]
            x = np.linspace(-.65,.65,256)
            maps = [np.stack((x,np.interp(x,c[:,0],c[:,1])),axis=1)
                    for c in (atlas.branches(outer)[0],curves[0],curves[1],atlas.branches(outer)[1])]
            if alter_maps is not None:
                alter_maps(maps, curves)
            result = audit_native_mobile_boundary(row, frame, x, maps)
            self.assertEqual(row, before)
            self.assertEqual(pixels, (FIXTURE/'native-mouth.png').read_bytes())
            self.assertFalse(result['traceChanged'])
            self.assertFalse(result['alphaChanged'])
            self.assertFalse(result['anatomicalClassification'])
            return result

    def test_native_bad_enamel_edge_is_detected_and_corrected_segment_clears(self):
        old = self.run_audit('old')
        corrected = self.run_audit('corrected')
        def central_upper(audit):
            return [p for b in audit['branches'] if b['branch']=='upper' for p in b['disagreements']
                    if 84 <= p['native'][0] <= 110]
        self.assertGreater(len(central_upper(old)), 0)
        self.assertEqual(central_upper(corrected), [])
        self.assertTrue(all(-p['rawShiftNativePx'] > p['uncertaintyNativePx'] for p in central_upper(old)))

    def test_dark_steep_return_remains_explicit_disagreement_not_an_auto_retrace(self):
        result = self.run_audit('corrected')
        self.assertEqual(result['status'], 'recorded-photometric-disagreement')
        self.assertGreater(result['disagreementCount'], 0)
        self.assertEqual(result['parameters']['decision'], 'raw-unsmoothed-column-shift')
        self.assertTrue(any(p['native'][0]>130 for b in result['branches'] for p in b['disagreements']))

    def test_each_asymmetric_branch_uses_its_own_native_contact_location(self):
        def asymmetric(maps, curves):
            # Upper samples a real closed extension; lower samples the open
            # centre. Comparing the two different Y values would invent a gap.
            maps[1][:] = curves[0][3]
            x = (curves[1][0,0]+curves[1][-1,0])/2
            maps[2][:] = [x, np.interp(x,curves[1][:,0],curves[1][:,1])]
        with patch('lip_boundaries.refine', return_value=(None,None,dict(rawShiftsPx=[-3.]*256,confident=[True]*256))):
            result = self.run_audit('corrected', alter_maps=asymmetric)
        upper,lower=result['branches']
        self.assertEqual(upper['sampledColumns'],0)
        self.assertEqual(upper['contactColumns'],256)
        self.assertEqual(upper['disagreements'],[])
        self.assertEqual(lower['sampledColumns'],256)
        self.assertGreater(len(lower['disagreements']),0)

    def test_interior_tangential_contact_is_not_foreign_oral_content(self):
        def tangent(trace):
            centre=trace['upper'][len(trace['upper'])//2][0]
            for upper,lower in zip(trace['upper'],trace['lower']):
                lower[1]=upper[1]+(lower[1]-upper[1])*((upper[0]-centre)/60)**2
        def at_tangent(maps,curves):
            maps[1][:]=curves[0][len(curves[0])//2]
            maps[2][:]=curves[1][len(curves[1])//2]
        with patch('lip_boundaries.refine', return_value=(None,None,dict(rawShiftsPx=[-3.]*256,confident=[True]*256))):
            result=self.run_audit('corrected',alter_trace=tangent,alter_maps=at_tangent)
        self.assertEqual(result['disagreementCount'],0)
        self.assertTrue(all(b['contactColumns']==256 for b in result['branches']))

    def test_closed_contact_is_not_mistaken_for_foreign_oral_contents(self):
        result = self.run_audit('corrected', contact=True)
        self.assertEqual(result['status'], 'closed-contact-no-oral-interior')
        self.assertEqual(result['disagreementCount'], 0)
        self.assertEqual(result['branches'], [])

if __name__ == '__main__':
    unittest.main()
