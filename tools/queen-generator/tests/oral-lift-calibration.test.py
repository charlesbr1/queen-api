import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from calibrate import upper_articulation


class UpperCrownArticulation(unittest.TestCase):
    def test_measures_visible_enamel_without_inventing_a_narrow_crown(self):
        with tempfile.TemporaryDirectory() as directory:
            rows=[]
            for width in [-1,0,1]:
                for opening in [.5,1]:
                    image=np.full((32,32,3),[120,40,40],np.uint8)
                    height=0 if width==-1 else (4 if opening==.5 else 12)
                    if height:image[21-height:21,8:18]=[220,210,200]
                    file=Path(directory)/f'{width}-{opening}.png';Image.fromarray(image).save(file)
                    rows.append(dict(id=file.stem,width=width,opening=opening,rgb=dict(path=str(file),sha256='a'*64)))
            edge=dict(sourceMouthWidth=30,points=[dict(pixel=[x,20],searchY=[0,20]) for x in [8,10,12,14,16]])
            with patch('calibrate.measure_seam',return_value={}),patch('calibrate.measure_incisal',return_value=edge):
                result=upper_articulation(rows)
            self.assertEqual([r['status'] for r in result[:2]],['unobservable','unobservable'])
            self.assertTrue(all('heightPixels' not in r for r in result[:2]))
            self.assertEqual([r['heightPixels'] for r in result[2:]],[4,12,4,12])
            self.assertTrue(all(r['uncertaintyPixels']==2 and r['sourceSha256']=='a'*64 for r in result))
            with self.assertRaisesRegex(ValueError,'Missing or ambiguous'):
                upper_articulation(rows[1:])


if __name__=='__main__':unittest.main()
