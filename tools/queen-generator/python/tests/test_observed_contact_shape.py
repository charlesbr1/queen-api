import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fit_observed_skin_contacts import contact_residual
class ContactShapeTests(unittest.TestCase):
 def test_affine_photographic_difference_does_not_move_jaw(self):
  y=np.arange(100,dtype=float);d=.1*y-7;r,c=contact_residual(y,d,{'affineRegistrationNuisance':[10,90]});self.assertLess(np.abs(r).max(),1e-12)
 def test_shape_survives_without_linear_component(self):
  y=np.arange(101,dtype=float);shape=np.sin(y*np.pi/25);r,c=contact_residual(y,shape+.2*y+9,{'affineRegistrationNuisance':[0,100]});self.assertGreater(np.ptp(r),1.8);self.assertLess(abs(r.mean()),1e-12);self.assertLess(abs(np.dot(r,y-y.mean())),1e-9)
 def test_legacy_profile_exact(self):
  y=np.arange(30,dtype=float);d=np.sin(y);r,c=contact_residual(y,d,{});self.assertIs(r,d);self.assertIsNone(c)
 def test_unmeasured_interval_refused(self):
  with self.assertRaises(Exception):contact_residual(np.arange(30),np.ones(30),{'affineRegistrationNuisance':[-1,40]})
if __name__=='__main__':unittest.main()
