import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from prepare_observed_inner_hairline import inner_foreground_clearance,native_skin_contact_confidence

class InnerHairlineTests(unittest.TestCase):
    def test_inner_skin_preserves_native_hairline_but_background_and_features_are_excluded(self):
        labels=np.zeros((40,60),np.uint8);labels[5:35,5:25]=1;labels[5:35,25:45]=17;labels[10:30,48:58]=2
        distance=inner_foreground_clearance(labels)
        self.assertGreater(distance[20,20],4);self.assertGreater(distance[20,30],4)
        self.assertEqual(distance[20,50],0);self.assertEqual(distance[0,0],0)
    def test_wider_inner_contact_still_preserves_deep_interior(self):
        labels=np.zeros((100,100),np.uint8);labels[5:95,5:95]=1
        p=dict(kind='joint-observed-skin-interior-preservation-v1',fullContactPixels=4,preserveInteriorPixels=24)
        w=native_skin_contact_confidence(labels,labels,p)
        self.assertEqual(w[50,50],0);self.assertEqual(w[6,50],1);self.assertGreater(w[15,50],0);self.assertLess(w[15,50],1)
    def test_unknown_or_non_native_labels_are_refused(self):
        for a in [np.array([[19]],np.uint8),np.array([[1]],float)]:
            with self.assertRaisesRegex(ValueError,'semantic'):inner_foreground_clearance(a)

if __name__=='__main__':unittest.main()
