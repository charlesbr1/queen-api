import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from donor_warm_crown import warm_contact

class WarmCrownTests(unittest.TestCase):
 def setUp(self):
  self.y=np.linspace(0,.16,129);self.rgb=np.tile([200.,170.,155.],(len(self.y),1));t=np.clip((self.y-.11)/.02,0,1);self.rgb[:,1]=170-60*t;self.rgb[:,2]=155-30*t
 def call(self,**kw):
  a=dict(enamel_end=.04,boundary=.12,independent=.125,width=120,minimum_green=60);a.update(kw);return warm_contact(self.rgb,self.y,**a)
 def test_warm_photographed_contact_requires_both_colour_and_independent_boundary(self):
  self.assertIsNotNone(self.call());self.assertIsNone(self.call(independent=.15));self.assertIsNone(self.call(boundary=.08));self.assertIsNone(self.call(enamel_end=.119))
 def test_pink_tissue_dark_gaps_and_isolated_reflections_cannot_extend_a_crown(self):
  for colour in ([200,100,130],[30,20,10]):
   before=self.rgb.copy();self.rgb[30:40]=colour;self.assertIsNone(self.call());self.rgb=before
  self.rgb[:,1:]=[120,130];self.assertIsNone(self.call())
 def test_no_root_sign_change_or_unresolved_window_means_no_correction(self):
  self.rgb[:]=[200,170,155];self.assertIsNone(self.call());self.assertIsNone(self.call(boundary=.159))
if __name__=='__main__':unittest.main()
