import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import numpy as np
from photo_preparation import REGIONS,eyes,transform_points
from head_photo_preparation import plan_head_affine

def fixture():
 v={'imageSize':[600,800],'regions':{k:[[300.,400.] for _ in range(n)] for k,n in REGIONS.items()}}
 v['regions']['leftPupil']=[[260.,300.]];v['regions']['rightPupil']=[[340.,300.]]
 v['regions']['faceContour']=[[240.+i*7.5,430.] for i in range(17)]
 ref={'imageSize':[1024,1024],'regions':{k:[[512.,500.] for _ in range(n)] for k,n in REGIONS.items()}}
 ref['regions']['leftPupil']=[[420.,460.]];ref['regions']['rightPupil']=[[604.,460.]]
 a=np.zeros((800,600),np.uint8);a[120:501,180:421]=255
 return v,ref,a

class HeadTests(unittest.TestCase):
 def test_reference_eye_scale_and_head_coverage(self):
  v,r,a=fixture();M,f,_,_=plan_head_affine(v,a,r)
  self.assertAlmostEqual(f['actualEyeDistance'],184.);self.assertEqual(f['headOnlyZoomOutRatio'],1.)
  self.assertEqual(f['metrics']['protectedHead']['cutPixels'],0)
  self.assertTrue(f['gatePass']);np.testing.assert_allclose(transform_points(M,eyes(v)).mean(0),f['targetEyeMidpoint'])
 def test_lower_body_does_not_determine_zoom(self):
  v,r,a=fixture();_,base,_,_=plan_head_affine(v,a,r)
  a[550:800,:]=255;_,body,_,_=plan_head_affine(v,a,r)
  self.assertEqual(base['actualScale'],body['actualScale'])
  self.assertGreater(body['metrics']['significantPerson']['bottomCutPixels'],0)
  self.assertEqual(body['metrics']['significantPerson']['nonBottomLateralCutPixels'],0)
 def test_remote_weak_alpha_not_head_size_constraint(self):
  v,r,a=fixture();_,base,_,_=plan_head_affine(v,a,r)
  a[0,0]=2;before=a.copy();_,weak,_,_=plan_head_affine(v,a,r)
  self.assertEqual(base['actualScale'],weak['actualScale']);self.assertEqual(weak['metrics']['weakHeadOutsideProtection']['maxCutAlpha'],2)
  np.testing.assert_array_equal(a,before)
 def test_large_head_uses_head_only_reduction(self):
  v,r,a=fixture();v['regions']['faceContour']=[[250.+i*6.,680.] for i in range(17)]
  a[40:730,150:451]=255;_,f,_,_=plan_head_affine(v,a,r)
  self.assertLess(f['headOnlyZoomOutRatio'],1.);self.assertEqual(f['metrics']['protectedHead']['cutPixels'],0)
  a[750:,:]=255;_,f2,_,_=plan_head_affine(v,a,r)
  self.assertEqual(f['actualScale'],f2['actualScale'])
 def test_unsatisfiable_body_side_crop_is_reported(self):
  v,r,a=fixture();a[471:,:]=255;_,f,_,_=plan_head_affine(v,a,r)
  self.assertFalse(f['bottomOnlyCropRecenter']['satisfiableWithoutBodyZoom'])
  self.assertFalse(f['gates']['significantPersonNoLateralCropBeforeBottom'])
  self.assertEqual(f['headOnlyZoomOutRatio'],1.)
 def test_bottom_margin_can_make_room_without_changing_head_scale(self):
  v,r,a=fixture();a[475:,:]=255;before=a.copy();_,f,_,_=plan_head_affine(v,a,r)
  self.assertTrue(f['gatePass']);self.assertEqual(f['headOnlyZoomOutRatio'],1.)
  self.assertEqual(f['metrics']['protectedHead']['cutPixels'],0)
  self.assertEqual(f['metrics']['significantPerson']['nonBottomLateralCutPixels'],0)
  self.assertGreaterEqual(f['metrics']['protectedMinimumCanvasMarginPx'],4.)
  self.assertGreater(f['bottomOnlyCropRecenter']['bottomMarginRelaxationPx'],0.)
  np.testing.assert_array_equal(a,before)
if __name__=='__main__':unittest.main()
