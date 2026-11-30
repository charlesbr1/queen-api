import unittest,tempfile,json,hashlib,subprocess,sys
from pathlib import Path
import numpy as np
from PIL import Image

class PaintMouthTests(unittest.TestCase):
 def test_locality_oral_preservation_and_frozen_colour_during_contour_changes(self):
  with tempfile.TemporaryDirectory()as tmp:
   p=Path(tmp);hashfile=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
   def save(name,array):
    file=p/name;Image.fromarray(array).save(file);return dict(file=name,sha256=hashfile(file))
   base=np.full((128,128,4),[180,140,120,255],dtype=np.uint8);mask=np.zeros((128,128,3),np.uint8)
   for y0,channel in [(45,0),(59,1)]:
    mask[y0:y0+12,35:93,channel]=255
    for x in range(35,93):base[y0:y0+12,x,:3]=[130+(x-35),65+(x-35)//3,75+(x-35)//3]
   reference=base.copy();reference[mask[:,:,0]>0,:3]=[60,9,30];reference[mask[:,:,1]>0,:3]=[75,12,36]
   # Photographic highlight variation makes the target material non-flat.
   reference[45:57,35:93,0]=np.arange(58)+35;reference[59:71,35:93,0]=np.arange(58)+45
   front=save('portrait-0.png',base);save('reference.png',reference);m=save('mask.png',mask)
   mouth=np.full((256,256,4),[150,80,90,255],np.uint8);mouth[128:,:,:3]=[240,230,220];mouth_mask=np.zeros((256,256,3),np.uint8);mouth_mask[10:55,30:225,0]=255;mouth_mask[70:120,30:225,1]=255
   mb=save('mouth-0.png',mouth);mm=save('mouth-mask.png',mouth_mask)
   inventory=dict(schema='queen.makeup.inventory.v1',baseSha256='a'*64,images=[dict(group='portrait',index=0,file=front['file'],sha256=front['sha256']),dict(group='mouth',index=0,file=mb['file'],sha256=mb['sha256'])]);(p/'inventory.json').write_text(json.dumps(inventory))
   recipe=dict(schema='queen.makeup.mouth-paint.v1',inventory='inventory.json',reference=dict(file='reference.png',sha256=hashfile(p/'reference.png')),referenceMask=m,calibrationMask=m,images=[dict(group='portrait',index=0,mask=m),dict(group='mouth',index=0,mask=mm)])
   file=p/'recipe.json';file.write_text(json.dumps(recipe));script=Path(__file__).with_name('paint_mouth.py')
   subprocess.run([sys.executable,str(script),'--recipe',str(file),'--out',str(p/'first')],check=True,capture_output=True)
   first=np.array(Image.open(p/'first/portrait-0.png'));support=np.any(mask>0,axis=2)
   self.assertTrue(np.array_equal(first[~support],base[~support]));self.assertTrue(np.array_equal(first[:,:,3],base[:,:,3]));self.assertFalse(np.array_equal(first[support],base[support]))
   painted_mouth=np.array(Image.open(p/'first/mouth-0.png'));self.assertTrue(np.array_equal(painted_mouth[128:],mouth[128:]));self.assertTrue(np.array_equal(painted_mouth[:,:,3],mouth[:,:,3]))
   transparent=np.dstack([mask,np.zeros(mask.shape[:2],np.uint8)])
   transparent_mask=save('transparent-mask.png',transparent);recipe['referenceMask']=transparent_mask;file.write_text(json.dumps(recipe))
   rejected=subprocess.run([sys.executable,str(script),'--recipe',str(file),'--out',str(p/'rejected')],capture_output=True,text=True)
   self.assertNotEqual(rejected.returncode,0);self.assertIn('Lip masks must be RGB',rejected.stderr)
   recipe['referenceMask']=m
   smaller=mask.copy();smaller[69:71]=0;recipe['images'][0]['mask']=save('smaller.png',smaller);file.write_text(json.dumps(recipe))
   subprocess.run([sys.executable,str(script),'--recipe',str(file),'--out',str(p/'second'),'--calibration',str(p/'first/calibration.json')],check=True,capture_output=True)
   second=np.array(Image.open(p/'second/portrait-0.png'));shared=np.any(smaller>0,axis=2)
   self.assertTrue(np.array_equal(first[shared],second[shared]));self.assertTrue(np.array_equal(second[~shared],base[~shared]))

if __name__=='__main__':unittest.main()
