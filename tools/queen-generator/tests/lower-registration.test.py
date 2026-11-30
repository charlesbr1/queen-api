import math,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from lower_registration import lower_registration,reader_transport

class Registration(unittest.TestCase):
    def test_inverse_transport_preserves_each_measured_fraction(self):
        for height in [.02,.03,.065]:
            arch=dict(incisalY=.17,visibleHeight=height)
            r=lower_registration(arch)
            for o,f,y in zip(r['openings'],r['exposureFractions'],r['openingAttachmentY']):
                t=reader_transport(o)
                rendered=y-t['recession']+t['reveal']-arch['incisalY']
                self.assertAlmostEqual(rendered,height*f)
            self.assertEqual(r['openingAttachmentY'][0],r['measuredAttachmentY'][0])
            self.assertFalse(r['sourceCrownResized'])
    def test_no_registration_can_manufacture_a_crown(self):
        for height in [0,-1,float('nan')]:
            with self.assertRaises(ValueError):lower_registration(dict(incisalY=.2,visibleHeight=height))
        with self.assertRaises(ValueError):reader_transport(float('nan'))

if __name__=='__main__':unittest.main()
