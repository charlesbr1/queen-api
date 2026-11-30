import json,sys,unittest
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'python'))
from fit_expression_meshes import ordered_native_mouth,seam
REGIONS=['faceContour','leftEye','rightEye','leftPupil','rightPupil','leftEyebrow','rightEyebrow','nose','noseCrest','outerLips','innerLips','medianLine']
class NativeReferenceOrder(unittest.TestCase):
 def setUp(self):self.fixtures=json.loads((ROOT/'tests/fixtures/native-reference-order.json').read_text())
 def points(self,f):return np.concatenate([f['vision']['regions'][k] for k in REGIONS]).astype(float)
 def test_real_native_reference_crossing_and_other_four_byte_identical(self):
  changed=[]
  for f in self.fixtures:
   original=self.points(f);before=original.copy();result,audit=ordered_native_mouth(original)
   np.testing.assert_array_equal(original,before);np.testing.assert_array_equal(result[:71],original[:71]);np.testing.assert_array_equal(result[77:],original[77:])
   if audit['changed']:
    changed.append(f['anchor']);self.assertLess(audit['maximumNormalDisplacementPx'],.16)
   else:np.testing.assert_array_equal(result,original)
   self.assertFalse(audit['inferredPhysicalContact']);self.assertFalse(audit['sourceRgbEdited'])
   if np.mean(result[[76,75,74],1]-result[[71,72,73],1])<.75:result=seam(result,list(range(71,77)))
   q=np.rint((result[[70,71,72,73,64,74,75,76]]+.5)/768*16384)/16384*768
   direction=q[4]-q[0];scale=np.linalg.norm(direction);u=direction/scale;v=np.array([-u[1],u[0]])
   xy=np.column_stack(((q-(q[0]+q[4])/2)@u,(q-(q[0]+q[4])/2)@v));upper=xy[:5];lower=xy[[0,7,6,5,4]]
   self.assertTrue((np.diff(upper[:,0])>0).all());self.assertTrue((np.diff(lower[:,0])>0).all())
   for x in xy[:,0]:self.assertGreaterEqual(np.interp(x,lower[:,0],lower[:,1])-np.interp(x,upper[:,0],upper[:,1]),-scale*1e-8)
  self.assertEqual(changed,[1])
 def test_real_aperture_is_not_replaced_by_a_closed_seam(self):
  p=self.points(self.fixtures[4]);result,audit=ordered_native_mouth(p)
  np.testing.assert_array_equal(p,result);self.assertFalse(audit['changed'])
 def test_large_crossing_and_fold_fail_without_widening_the_bound(self):
  original=self.points(self.fixtures[1])
  for mode in ['cross','fold']:
   p=original.copy()
   if mode=='cross':
    # Keep the average aperture open: test a local crossing, not the existing
    # closed-seam strip whose serialization is already valid.
    p[71,1]+=5;p[75,1]+=5
    self.assertGreater(np.mean(p[[76,75,74],1]-p[[71,72,73],1]),.75)
   else:p[72,0]=p[71,0]-20
   with self.assertRaises(ValueError):ordered_native_mouth(p)
if __name__=='__main__':unittest.main()
