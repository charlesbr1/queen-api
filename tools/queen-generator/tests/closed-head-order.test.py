"""Numeric closed-contour ordering; no Livia RGB or model is loaded."""
import copy
import json
import sys
import unittest
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-authoring/python'))
from closed_head_contour import ordered_contact_projection
FIXTURE=json.loads((ROOT/'tests/fixtures/closed-head-order-livia.json').read_text())


def setup():
    return {'regions':{'outerLips':copy.deepcopy(FIXTURE['outerLips'])}},np.asarray(FIXTURE['derivedInner']),FIXTURE['limit']


class ClosedOrder(unittest.TestCase):
    def test_real_livia_cross_is_bounded_and_positive_after_q14(self):
        vision,inner,limit=setup();old=inner.copy();out,audit=ordered_contact_projection(vision,inner,limit)
        self.assertTrue(audit['changed']);self.assertLess(audit['minimumGapBeforePx'],-.6)
        self.assertGreater(audit['minimumQuantizedGapPx'],0)
        self.assertLess(audit['maximumNormalDisplacementPx'],.43)
        self.assertLess(audit['maximumNormalDisplacementPx'],limit)
        self.assertFalse(audit['inferredPhysicalContact']);np.testing.assert_array_equal(inner,old)
        np.testing.assert_array_equal(ordered_contact_projection(vision,inner,limit)[0],out)

    def test_all_originally_admissible_regression_outputs_are_exact(self):
        cases=json.loads((ROOT/'tests/fixtures/closed-head-contours/cases.json').read_text())['cases']
        n=0
        for case in cases:
            if not case['changed']:continue
            out,audit=ordered_contact_projection(case['vision'],np.array(case['expectedInner']),2.)
            np.testing.assert_array_equal(out,case['expectedInner']);self.assertFalse(audit['changed']);n+=1
        self.assertEqual(n,4)

    def test_fixed_corners_longitudinal_positions_and_displacement_bound(self):
        vision,inner,limit=setup();v=copy.deepcopy(vision);out,audit=ordered_contact_projection(vision,inner,limit)
        self.assertEqual(vision,v)
        c=np.array(v['regions']['outerLips'])[[13,7]];axis=c[1]-c[0];axis/=np.linalg.norm(axis)
        np.testing.assert_allclose((out-inner)@axis,0,atol=5e-14)
        self.assertLessEqual(np.linalg.norm(out-inner,axis=1).max(),limit)

    def test_no_new_aperture_on_already_ordered_contour(self):
        vision,inner,limit=setup();p=inner.copy();p[:3,1]-=3
        out,audit=ordered_contact_projection(vision,p,limit)
        np.testing.assert_array_equal(out,p);self.assertFalse(audit['changed'])

    def test_envelope_not_extended_to_make_livia_pass(self):
        vision,inner,limit=setup()
        with self.assertRaisesRegex(ValueError,'exceeds corroborated envelope'):
            ordered_contact_projection(vision,inner,.2)

    def test_unordered_or_nonfinite_controls_are_refused(self):
        vision,inner,limit=setup();bad=inner.copy();bad[0]=bad[1]
        with self.assertRaisesRegex(ValueError,'not ordered'):ordered_contact_projection(vision,bad,limit)
        bad=inner.copy();bad[0,0]=float('nan')
        with self.assertRaisesRegex(ValueError,'Finite'):ordered_contact_projection(vision,bad,limit)
        with self.assertRaisesRegex(ValueError,'Finite'):ordered_contact_projection(vision,inner,float('inf'))

    def test_failed_solver_cannot_be_accepted(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        vision,inner,limit=setup()
        with patch('scipy.optimize.minimize',return_value=SimpleNamespace(success=False,x=np.zeros(6))):
            with self.assertRaisesRegex(ValueError,'did not converge'):ordered_contact_projection(vision,inner,limit)


if __name__=='__main__':unittest.main()
