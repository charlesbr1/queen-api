import sys,unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from lip_outer_transition import locate_outer_transition,refine_outer

class OuterLipTests(unittest.TestCase):
    def fixture(self):
        d=np.arange(0,10.001,.25)
        skin=np.array([[10,20],[10,20],[10,20],[10,20]],float)
        lip=np.array([[25,10],[25,10],[25,10],[25,10]],float)
        rgb=np.broadcast_to(skin,(len(d),4,2)).copy()
        rgb[d>=3,0]=lip[0] # connected skin rim with three pixels of contamination
        rgb[:,1]=lip[1]  # existing valid edge must stay fixed
        rgb[8,2]=lip[2]  # an isolated wrinkle is not a supported transition
        return d,skin,lip,rgb
    def test_finds_connected_skin_edge_without_moving_an_existing_lip_or_accepting_noise(self):
        d,skin,lip,samples=self.fixture()
        shifts,resolved,_=locate_outer_transition(samples,skin,lip,d,np.full(4,20.),np.ones(4,bool))
        np.testing.assert_array_equal(shifts[:2],[3,0]);np.testing.assert_array_equal(resolved,[True,True,False,False])
    def test_never_searches_past_measured_tissue_or_forces_low_contrast_acceptance(self):
        d,skin,lip,samples=self.fixture();lip[3]=skin[3]+.2;samples[:,3]=lip[3]
        _,resolved,_=locate_outer_transition(samples,skin,lip,d,np.array([3.,20,20,20]),np.ones(4,bool))
        self.assertFalse(resolved[0]);self.assertFalse(resolved[3])
        for bad in [np.full_like(samples,np.nan),samples[:-1]]:
            with self.assertRaises(ValueError):locate_outer_transition(bad,skin,lip,d,np.full(4,20.),np.ones(4,bool))
    def test_nonoral_columns_are_not_invented_as_lip_observations(self):
        d,skin,lip,samples=self.fixture()
        shifts,resolved,_=locate_outer_transition(samples,skin,lip,d,np.full(4,20.),np.zeros(4,bool))
        np.testing.assert_array_equal(shifts,np.zeros(4));self.assertTrue(resolved.all())
    def test_skin_probe_contaminated_by_white_roll_is_remeasured_without_changing_tissue_or_thresholds(self):
        image=np.full((100,100,3),[220,170,160],dtype=np.uint8);image[46:]=[180,85,95]
        before=image.copy();x=np.linspace(-.65,.65,256)
        outer=np.stack((x,np.zeros(256)),axis=1);inner=outer+[0,.2]
        result,coverage,e=refine_outer(image,np.array([50,50,60,0]),x,outer,inner,inward_sign=1)
        selected=np.abs(x)<.4
        self.assertGreater(len(e['skinRemeasuredColumnIndices']),100)
        self.assertTrue(np.all(np.array(e['adjacentSkinContrastLab'])[selected]<3))
        self.assertTrue(np.all(np.array(e['remeasuredSkinContrastLab'])[selected]>=3))
        np.testing.assert_allclose(coverage[selected],1,rtol=0,atol=1e-12);np.testing.assert_array_equal(result,outer)
        np.testing.assert_array_equal(image,before)
        # A second ambiguous reference must still refuse the native column.
        image[:]=[180,85,95]
        _,coverage,e=refine_outer(image,np.array([50,50,60,0]),x,outer,inner,inward_sign=1)
        self.assertEqual(e['skinRemeasuredColumnIndices'],[])
        self.assertTrue(np.all(coverage[selected]==0))
    def test_geometry_excludes_ambiguous_or_extrapolated_material_columns(self):
        image=np.zeros((100,100,3),dtype=np.uint8);image[:]=[220,170,160];image[53:]=[180,85,95]
        x=np.linspace(-.65,.65,256);outer=np.stack((x,np.zeros(256)),axis=1);inner=outer+[0,.2]
        _,_,e=refine_outer(image,np.array([50,50,60,0]),x,outer,inner,inward_sign=1)
        used=np.ones(256,bool);used[e['geometryFallbackColumnIndices']]=False
        self.assertGreater(used.sum(),100)
        delta=np.array(e['deltaY']);self.assertTrue(np.all(delta[~used]==0))
        self.assertTrue(np.all(np.abs(np.array(e['sourceX'])[used])<.49))
        self.assertTrue(np.all((delta[used]>=0)&(delta[used]*60<=10)))
        self.assertGreater(np.median(delta[used])*60,1)
    def test_crossing_contours_cannot_supply_outward_geometry_for_either_lip(self):
        # Photometrically supported diagonal samples can cross in Y at a corner.
        # The material stays the same; only safely inward samples affect shape.
        image=np.full((100,100,3),128,dtype=np.uint8)
        x=np.linspace(-.65,.65,256);outer=np.stack((x,np.zeros(256)),axis=1)
        inner=outer+np.array([.08,.1]);inner[218:221,1]=[-.001,0,.001]
        frame=np.array([50,50,60,0])
        supported=(np.full(256,2.),np.ones(256,bool),np.full(256,10.))
        results=[]
        with patch('lip_outer_transition.locate_outer_transition',return_value=supported):
            for sign in (1,-1):
                result,coverage,e=refine_outer(image,frame,x,outer,inner,inward_sign=sign)
                results.append((result,coverage))
                fallback=set(e['geometryFallbackColumnIndices']);delta=np.array(e['deltaY'])
                self.assertTrue(np.all(delta*sign>=0));self.assertTrue(np.all(np.abs(delta)*60<=10))
                self.assertIn(219,fallback)
                self.assertIn(218 if sign==1 else 220,fallback)
                self.assertNotIn(220 if sign==1 else 218,fallback)
                self.assertEqual(delta[218 if sign==1 else 220],0)
                self.assertGreater(delta[220 if sign==1 else 218]*sign,0)
        for a,b in zip(*results):np.testing.assert_array_equal(a,b)
    def test_geometry_branch_is_explicit(self):
        with self.assertRaises(ValueError):
            refine_outer(None,None,None,None,None,inward_sign=0)
if __name__=='__main__':unittest.main()
