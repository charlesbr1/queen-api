"""Bound native lip boundary replay and material sampling, independent of a subject."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from reviewed_lip_boundaries import load_reviewed_boundary, apply_reviewed_front_rows
import lip_boundaries as lips
import mouth_chart as chart

class ReviewedLipTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name).resolve();self.i=0
        image=self.root/'native.png';Image.new('RGB',(768,768),(121,65,73)).save(image)
        self.native=self.record(image);helper=self.write({'helper':True});overlay=self.write({'overlay':True})
        self.contour=dict(kind='observed-native-cavity-contour-v1',native=self.native,sourceRgbSha256=self.native['sha256'],size=[768,768],coordinateConvention='pixel-centres',interpolation='piecewise-linear',upper=[[300,500],[350,495],[400,500]],lower=[[300,500],[350,530],[400,500]],uncertaintyPx=2,annotationMethod='visual-native-boundary-trace')
        self.cr=self.write(self.contour)
        self.review=dict(kind='observed-native-cavity-boundary-review-v1',contour=self.cr,native=self.native,overlay=overlay,boundaryVisuallyReviewed=True,photographedEnamelPreserved=True)
        self.norm=self.write(dict(schema='queen.assisted-photo-normalization.v1',operation='square-lanczos-to-768-v1',source=self.native,output=self.native,originalPreserved=True,creativeRetouch=False,helper=helper))
        self.row=dict(opening=1,reference=False,rgb=self.native,observedCavityBoundary=dict(kind='reviewed-native-cavity-chart-v1',sourceRgbSha256=self.native['sha256'],contour=self.cr,review=self.write(self.review),normalization=self.norm,nativeSize=[768,768],upper768=self.contour['upper'],lower768=self.contour['lower']))
    def tearDown(self):self.temp.cleanup()
    def record(self,p):
        data=p.read_bytes();return dict(path=str(p),bytes=len(data),sha256=hashlib.sha256(data).hexdigest())
    def write(self,v):
        p=self.root/(str(self.i)+'.json');self.i+=1;p.write_text(json.dumps(v));return self.record(p)
    def test_native_replay_exact_and_closed_binding_refused(self):
        u,l=load_reviewed_boundary(self.row);np.testing.assert_array_equal(u,self.contour['upper']);np.testing.assert_array_equal(l,self.contour['lower'])
        for key,value in [('opening',0),('reference',True)]:
            row=copy.deepcopy(self.row);row[key]=value
            with self.assertRaises(ValueError):load_reviewed_boundary(row)
    def test_derived_coordinates_and_source_hash_cannot_be_relabelled(self):
        for mutate in [lambda r:r['observedCavityBoundary']['upper768'][1].__setitem__(1,494),lambda r:r['rgb'].__setitem__('sha256','f'*64),lambda r:r['observedCavityBoundary'].__setitem__('nativeSize',[767,768])]:
            r=copy.deepcopy(self.row);mutate(r)
            with self.assertRaises(ValueError):load_reviewed_boundary(r)
    def test_native_string_boolean_outside_and_crossed_coordinates_rejected(self):
        for value in ['350',True,-.1,769]:
            c=copy.deepcopy(self.contour);c['upper'][1][0]=value;r=copy.deepcopy(self.row);r['observedCavityBoundary']['contour']=self.write(c)
            review=copy.deepcopy(self.review);review['contour']=r['observedCavityBoundary']['contour'];r['observedCavityBoundary']['review']=self.write(review)
            with self.assertRaises(ValueError):load_reviewed_boundary(r)
    def test_raw_rows_cannot_change_and_legacy_noop_is_exact(self):
        raw=[dict(rgb={'sha256':str(i)},opening=0,reference=False,vision={'raw':i}) for i in range(9)]
        self.assertIs(apply_reviewed_front_rows(raw,None,None),raw)
        with self.assertRaises(ValueError):apply_reviewed_front_rows(raw,raw,None)
    def test_reviewed_material_bypasses_refine_and_samples_the_same_transition(self):
        outer=np.array([[-.5,0],*[(x,-.2) for x in np.linspace(-.4,.4,9)],[.5,0],*[(x,.4) for x in np.linspace(.4,-.4,9)]])
        frame=np.array([350,500,120,0]);inner=np.array([[-.5,0],[-.25,-.1],[0,-.1],[.25,-.1],[.5,0],[.25,.2],[0,.2],[-.25,.2]])
        ref=dict(frame=frame,outer20=outer,inner8=inner)
        row=copy.deepcopy(self.row);row['vision']={'regions':{'outerLips':[[350,500] for _ in range(14)],'innerLips':chart.to_pixels(inner[[1,2,3,5,6,7]],frame).tolist()}};row['vision']['regions']['outerLips'][13]=[290,500];row['vision']['regions']['outerLips'][7]=[410,500];row['mouth']={'outer20':{'points':chart.to_pixels(outer,frame).tolist()}}
        image=np.full((768,768,3),[121,65,73],np.uint8)
        with patch.object(lips,'refine',side_effect=AssertionError('old refine must not run')):
            rgba,f,x,u,l,a=lips.lip_material(image,row,ref,ref)
        self.assertFalse(a['innerRefineApplied']);np.testing.assert_array_equal(rgba[:,:,:3],np.broadcast_to([121,65,73],rgba[:,:,:3].shape))
        for transition,branch in [(u,self.contour['upper']),(l,self.contour['lower'])]:
            pixels=chart.to_pixels(transition,f);np.testing.assert_allclose(pixels[:,1],np.interp(pixels[:,0],np.array(branch)[:,0],np.array(branch)[:,1]),atol=1e-10)
        for col in [0,255]:self.assertEqual(u[col,1],l[col,1])

if __name__=='__main__':unittest.main()
