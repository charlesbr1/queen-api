import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from prepare_observed_contact_photo import native_skin_contact_confidence

class NativeSkinOwnershipTests(unittest.TestCase):
    def setUp(self):
        self.policy=dict(kind='joint-observed-skin-interior-preservation-v1',fullContactPixels=8,preserveInteriorPixels=24)
        self.actual=np.full((100,100),17,np.uint8);self.actual[10:90,10:90]=1
        self.source=self.actual.copy()
    def test_interior_base_preserved_contact_retained(self):
        q=native_skin_contact_confidence(self.actual,self.source,self.policy)
        self.assertEqual(q[50,50],0);self.assertEqual(q[12,50],1);self.assertEqual(q[0,50],1)
        self.assertTrue(0<q[25,50]<1)
    def test_disagreement_keeps_native_boundary(self):
        self.source[:,40:60]=17
        q=native_skin_contact_confidence(self.actual,self.source,self.policy)
        self.assertEqual(q[50,50],1)
    def test_no_label_or_rgb_mutation(self):
        a=self.actual.copy();b=self.source.copy();native_skin_contact_confidence(a,b,self.policy)
        np.testing.assert_array_equal(a,self.actual);np.testing.assert_array_equal(b,self.source)
    def test_unknown_or_unbounded_policy_refused(self):
        for p in [{**self.policy,'foo':1},{**self.policy,'preserveInteriorPixels':200},{**self.policy,'kind':'generic-skin-removal'}]:
            with self.assertRaises(Exception):native_skin_contact_confidence(self.actual,self.source,p)

if __name__=='__main__':unittest.main()
