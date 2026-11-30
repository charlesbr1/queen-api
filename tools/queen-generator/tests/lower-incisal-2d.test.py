import copy,unittest
import numpy as np
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from lower_incisal_2d import measure

class NativeIncisalTests(unittest.TestCase):
 def setUp(self):self.a=dict(xRange=[599,625],yRange=[845,855],probeX=[608,616],interincisalGapX=[611,613])
 def photo(self):
  a=np.zeros((1254,1254,3),np.uint8);a[:]=[110,55,50];return a
 def test_warm_observed_edge_localizes_without_a_crown_height_requirement(self):
  a=self.photo();a[850:]=[160,121,113];r=measure(a,self.a);self.assertTrue(r['qualifiedNumerically']);self.assertLessEqual(abs(r['point'][1]-849.5),.8125);self.assertEqual(r['point'][0],612)
 def test_two_observed_edges_define_same_midpoint_under_translation(self):
  a=self.photo();a[850:]=[160,121,113];b=self.photo();b[853:]=[160,121,113];ann=copy.deepcopy(self.a);ann['yRange']=[y+3 for y in ann['yRange']];r=measure(a,self.a);s=measure(b,ann);self.assertTrue(s['qualifiedNumerically']);self.assertAlmostEqual(s['point'][1]-r['point'][1],3)
 def test_flat_dark_and_reversed_edges_are_refused(self):
  a=self.photo();self.assertFalse(measure(a,self.a)['qualifiedNumerically']);a[850:]=[40,20,10];self.assertFalse(measure(a,self.a)['qualifiedNumerically'])
 def test_isolated_wet_glint_is_not_a_continuous_dental_edge(self):
  a=self.photo();a[850:853,607:610]=[220,215,210];r=measure(a,self.a);self.assertFalse(r['qualifiedNumerically']);self.assertIn('insufficient-visible-edge-coverage',r['failures'])
 def test_two_competing_parallel_edges_remain_ambiguous(self):
  a=self.photo();a[:]=[20,20,20];a[848:]=[80,80,80];a[852:]=[140,140,140];r=measure(a,self.a);self.assertFalse(r['qualifiedNumerically']);self.assertIn('central-probe-not-independently-resolved',r['failures'])
 def test_missing_one_central_inciser_cannot_be_replaced_by_lateral_points(self):
  a=self.photo();a[850:,:611]=[160,121,113];r=measure(a,self.a);self.assertFalse(r['qualifiedNumerically']);self.assertIsNone(r['point']);self.assertIn('central-probe-not-independently-resolved',r['failures'])
 def test_edge_outside_declared_anatomical_window_is_refused(self):
  a=self.photo();a[840:]=[160,121,113];self.assertFalse(measure(a,self.a)['qualifiedNumerically'])
 def test_invalid_anatomical_annotation_is_refused(self):
  a=self.photo()
  for change in [dict(probeX=[616,608]),dict(yRange=[850,849]),dict(xRange=[float('nan'),625])]:
   ann={**self.a,**change}
   with self.assertRaises(ValueError):measure(a,ann)

if __name__=='__main__':unittest.main()
