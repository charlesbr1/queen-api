import unittest
import numpy as np
from paint_eyes import apply_pigment,under_eye_correction
import cv2

class EyePigmentTests(unittest.TestCase):
 def test_pearl_keeps_texture_and_obeys_the_same_protection_and_alpha(self):
  a=np.full((4,5,4),[150,110,95,255],np.uint8);a[:,:,0]+=np.arange(5,dtype=np.uint8)
  w=np.zeros((4,5,3),np.uint8);p=np.zeros((4,5),bool);pearl=np.zeros((4,5),np.uint8);pearl[1:3,1:4]=255
  b,support=apply_pigment(a,w,p,np.zeros((3,3)),pearl=pearl,pearl_lab=[4,-.5,-1])
  self.assertTrue(np.array_equal(a[~support],b[~support]));self.assertTrue(np.array_equal(a[:,:,3],b[:,:,3]));self.assertGreater(int(b[1,1,0]),int(a[1,1,0]));self.assertGreater(int(b[1,3,0]),int(b[1,1,0]))
  p[1,1]=True
  with self.assertRaisesRegex(ValueError,'protected'):apply_pigment(a,w,p,np.zeros((3,3)),pearl=pearl,pearl_lab=[4,0,0])
  p[:]=False;a[1,1,3]=0
  with self.assertRaisesRegex(ValueError,'transparent'):apply_pigment(a,w,p,np.zeros((3,3)),pearl=pearl,pearl_lab=[4,0,0])
  with self.assertRaisesRegex(ValueError,'calibration'):apply_pigment(a,w,p,np.zeros((3,3)),pearl=pearl,pearl_lab=[9,0,0])
 def test_protection_alpha_and_photographic_detail(self):
  a=np.full((6,8,4),[155,112,95,255],np.uint8);a[:,:,0]+=np.arange(8,dtype=np.uint8)
  weights=np.zeros((6,8,3),np.uint8);weights[2:4,2:6,0]=255
  protected=np.zeros((6,8),bool);protected[4:]=True;a[0,:,3]=128
  result,support=apply_pigment(a,weights,protected,[[-8,2,-4],[-4,0,-1],[-2,0,-1]])
  self.assertTrue(np.array_equal(a[~support],result[~support]));self.assertTrue(np.array_equal(a[:,:,3],result[:,:,3]));self.assertFalse(np.array_equal(a[support],result[support]));self.assertGreater(int(result[2,5,0])-int(result[2,2,0]),0)
 def test_iris_transparency_and_invalid_calibration_are_rejected(self):
  a=np.full((3,3,4),[160,120,100,255],np.uint8);w=np.zeros((3,3,3),np.uint8);w[1,1,0]=255;p=np.zeros((3,3),bool);p[1,1]=True
  with self.assertRaisesRegex(ValueError,'protected'):apply_pigment(a,w,p,[[-8,2,-4]]*3)
  p[:]=False;a[1,1,3]=0
  with self.assertRaisesRegex(ValueError,'transparent'):apply_pigment(a,w,p,[[-8,2,-4]]*3)
  with self.assertRaisesRegex(ValueError,'calibration'):apply_pigment(a,w,p,[[float('nan'),0,0]]*3)
class UnderEyeCorrectionTests(unittest.TestCase):
 def test_softens_dark_circles_on_light_and_deep_complexions_without_blurring(self):
  for tone in [[175,130,112],[85,58,46]]:
   with self.subTest(tone=tone):
    a=np.full((80,96,4),[*tone,255],np.uint8)
    a[28:46,29:67,:3]=np.rint(np.array(tone)*.78).astype(np.uint8)
    a[28:46,29:67:2,:3]+=2
    w=np.zeros((80,96,3),np.uint8);w[29:45,30:66,2]=255;p=np.zeros((80,96),bool)
    field=under_eye_correction(a,[[48,22,44,0]],{'mode':'adjacent-skin-soften-v1','strength':.30,'maxLShift':4.5})
    b,support=apply_pigment(a,w,p,np.zeros((3,3)),field)
    before=cv2.cvtColor(a[:,:,:3].astype(np.float32)/255,cv2.COLOR_RGB2LAB)
    after=cv2.cvtColor(b[:,:,:3].astype(np.float32)/255,cv2.COLOR_RGB2LAB)
    self.assertGreater(float(np.mean(after[:,:,0][support])),float(np.mean(before[:,:,0][support])))
    self.assertLess(float(np.mean(after[:,:,0][support])),float(np.mean(before[55:62,30:66,0])))
    self.assertTrue(np.array_equal(a[~support],b[~support]));self.assertTrue(np.array_equal(a[:,:,3],b[:,:,3]))
    self.assertGreater(abs(int(b[35,32,0])-int(b[35,33,0])),0)
 def test_refuses_unavailable_skin_reference_and_unbounded_lightening(self):
  a=np.zeros((80,96,4),np.uint8)
  with self.assertRaisesRegex(ValueError,'skin'):under_eye_correction(a,[[48,22,44,0]],{})
  with self.assertRaisesRegex(ValueError,'bounded'):under_eye_correction(a,[[48,22,44,0]],{'strength':.9})

if __name__=='__main__':unittest.main()
