"""Direct crop sampling, pixel-centre lineage and unchanged square behaviour."""
from pathlib import Path
import hashlib
import json
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import observed_oral_crop as crop
import native_cavity_chart as cavity
import mouth_chart as chart
import upper_incisal_2d
import cropped_incisal_2d


def rec(path):
    b=path.read_bytes()
    return dict(path=str(path),sha256=hashlib.sha256(b).hexdigest(),bytes=len(b))


class CropTests(unittest.TestCase):
    def test_pixel_centres_round_trip_not_corner_or_resize_shift(self):
        m=crop.PixelMap([1254,1254],[535,794,751,870],[2114,744])
        p=np.array([[0,0],[2113,743],[1003.25,540.75]])
        expected=(p+.5)*np.array([216/2114,76/744])+[534.5,793.5]
        np.testing.assert_allclose(m.parent(p),expected,atol=1e-12,rtol=0)
        np.testing.assert_allclose(m.crop(expected),p,atol=2e-12,rtol=0)
        np.testing.assert_allclose(m.native(m.normalized(p)),p,atol=3e-12,rtol=0)
        for args in [([1254,1253],[0,0,100,100],[100,100]),([1254]*2,[1.2,0,100,100],[100,100]),([1254]*2,[0,0,1255,100],[100,100])]:
            with self.subTest(args=args),self.assertRaises(ValueError):crop.PixelMap(*args)

    def test_chart_colours_come_from_actual_crop_and_inverse(self):
        m=crop.PixelMap([768,768],[250,300,500,450],[500,300])
        y,x=np.meshgrid(np.arange(300),np.arange(500),indexing='ij')
        rgb=np.stack([x%256,y%256,(x+y)%256],-1).astype('uint8')
        frame=np.array([380.,380.,100.,14.])
        upper=np.array([[20.,150.],[100.,50.],[400.,50.],[480.,150.]])
        lower=np.array([[20.,150.],[100.,250.],[400.,250.],[480.,150.]])
        rgba,_,_,info=cavity.extract(rgb,frame,frame,frame,frame,.01,upper,lower,pixel_map=m)
        h,w=rgba.shape[:2];left,top,_,_=info['bounds']
        grid=np.stack(np.meshgrid(left+(np.arange(w)+.5)*.01,top+(np.arange(h)+.5)*.01),-1)
        native=m.native(chart.to_pixels(grid,frame))
        np.testing.assert_array_equal(rgba[...,:3],chart.remap(rgb,native))
        self.assertLess(info['inverseTransformResidual'],1e-12)
        with self.assertRaises(ValueError):
            cavity.extract(rgb,frame,frame,frame,frame,.01,upper,lower)
        upper[0]=[-1,150];lower[0]=upper[0]
        with self.assertRaises(ValueError):
            cavity.extract(rgb,frame,frame,frame,frame,.01,upper,lower,pixel_map=m)

    def test_datum_replays_same_physical_contrast_without_parent_sampling(self):
        rgb=np.full((768,768,3),220,np.uint8);rgb[384:]=40
        ann=dict(xRange=[350,410],yRange=[379,389],probeX=[365,393],interincisalGapX=[377,381])
        legacy=upper_incisal_2d.measure(rgb,ann)
        m=crop.PixelMap([768,768],[250,350,500,430],[250,80])
        acquired=rgb[350:430,250:500].copy()
        actual=cropped_incisal_2d.measure(acquired,ann,pixel_map=m)
        self.assertTrue(actual['qualifiedNumerically'])
        self.assertEqual(actual['curve'],legacy['curve'])
        self.assertEqual(actual['point'],legacy['point'])
        # A measurement window outside the observed crop fails, never reads the
        # missing parent or returns an invented zero-valued edge.
        ann['yRange']=[340,389]
        with self.assertRaises(ValueError):cropped_incisal_2d.measure(acquired,ann,pixel_map=m)

    def fixture(self,root):
        def js(name,data):
            p=root/name;p.write_text(json.dumps(data));return rec(p)
        parent=root/'parent.png';Image.new('RGB',(768,768),(40,50,60)).save(parent)
        target=root/'target.png';Image.new('RGB',(240,80),(40,50,60)).save(target)
        native=root/'native.png';Image.new('RGB',(480,160),(150,140,130)).save(native)
        prompt=root/'prompt.txt';prompt.write_text('Edit just the observed teeth.')
        norm=js('norm.json',dict(operation='square-lanczos-to-768-v1',source=rec(parent),output=rec(parent)))
        measured=js('measure.json',dict(rows=[dict(id='parent',rgb=rec(parent))]))
        provenance=js('crop.json',dict(source=rec(parent),bounds=[250,350,490,430],outputSize=[240,80]))
        request=js('request.json',dict(prompt=prompt.read_text(),referenced_image_paths=[str(target)]))
        generation=js('generation.json',dict(backend='built-in image_gen',preservedNativeCopy=rec(native),toolRequest=request,prompt=rec(prompt),nativeBytesUnmodified=True,originalBuiltInOutput=rec(native),referencedInputs=[rec(target)]))
        data=dict(kind='observed-oral-crop-source-v1',coordinateConvention='pixel-centres',parentRectangleConvention='half-open-pixel-edges',nativePixelsUnmodified=True,native=rec(native),parent=rec(parent),parentSize=[768,768],nativeSize=[480,160],parentRectangle=[250,350,490,430],parentNormalization=norm,parentMeasurement=measured,parentRowId='parent',targetCrop=rec(target),targetCropProvenance=provenance,generation=generation,request=request,prompt=rec(prompt))
        return data,js

    def test_crop_preserves_square_rejections_and_raw_probe_evidence(self):
        annotation=dict(xRange=[350,410],yRange=[379,391],probeX=[365,393],interincisalGapX=[377,381])
        m=crop.PixelMap([768,768],[250,350,500,430],[250,80])
        weak=np.full((768,768,3),128,np.uint8)
        ambiguous=np.full((768,768,3),220,np.uint8)
        ambiguous[384:386]=40;ambiguous[388:]=40
        discontinuous=np.full((768,768,3),220,np.uint8)
        discontinuous[384:]=40;discontinuous[384:388,367:374]=220
        for rgb in [weak,ambiguous,discontinuous]:
            legacy=upper_incisal_2d.measure(rgb,annotation)
            actual=cropped_incisal_2d.measure(rgb[350:430,250:500].copy(),annotation,pixel_map=m)
            self.assertFalse(actual['qualifiedNumerically'])
            for key in ['policy','curve','probes','failures','edgeCoverage','maximumNeighbourJumpNative','maximumUnresolvedRunNative','point']:
                self.assertEqual(actual[key],legacy[key],key)

    def test_provenance_rejects_changed_hash_dimensions_and_crop(self):
        with tempfile.TemporaryDirectory() as temp:
            data,js=self.fixture(Path(temp));crop.load(js('source.json',data))
            for change in [dict(nativeSize=[479,160]),dict(parentRectangle=[251,350,490,430])]:
                with self.subTest(change=change),self.assertRaises(ValueError):crop.load(js('bad.json',{**data,**change}))
            data['native']={**data['native'],'sha256':'0'*64}
            with self.assertRaises(ValueError):crop.load(js('bad.json',data))

    def test_rebound_parent_normalization_cannot_inherit_another_eye_frame(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);data,js=self.fixture(root)
            wrong=root/'wrong-normalized.png'
            Image.new('RGB',(768,768),(70,80,90)).save(wrong)
            # All declared hashes and the measured row agree, but these are not
            # the pixels obtained from the bound parent. The frame must fail.
            data['parentNormalization']=js('norm.json',dict(operation='square-lanczos-to-768-v1',source=data['parent'],output=rec(wrong)))
            data['parentMeasurement']=js('measure.json',dict(rows=[dict(id='parent',rgb=rec(wrong))]))
            with self.assertRaisesRegex(ValueError,'normalization pixels differ'):
                crop.load(js('source.json',data))

    def test_targeted_edit_authenticates_prior_crop_without_claiming_a_new_parent_input(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);previous,js=self.fixture(root);binding=js('previous-source.json',previous)
            native=root/'edited.png';Image.new('RGB',(480,160),(170,150,130)).save(native)
            prompt=previous['prompt'];request=js('edit-request.json',dict(prompt=Path(prompt['path']).read_text(),referenced_image_paths=[previous['native']['path']]))
            generation=js('edit-generation.json',dict(backend='built-in image_gen',preservedNativeCopy=rec(native),toolRequest=request,prompt=prompt,nativeBytesUnmodified=True,originalBuiltInOutput=rec(native),referencedInputs=[previous['native']]))
            edited={**previous,'native':rec(native),'request':request,'generation':generation,'previousSource':binding}
            crop.load(js('edited-source.json',edited))
            without={k:v for k,v in edited.items() if k!='previousSource'}
            with self.assertRaisesRegex(ValueError,'did not use'):crop.load(js('without-lineage.json',without))
            bad={**edited,'previousSource':{**binding,'sha256':'0'*64}}
            with self.assertRaisesRegex(ValueError,'provenance changed'):crop.load(js('wrong-lineage.json',bad))
            with self.assertRaisesRegex(ValueError,'Bounded'):crop.load(js('too-deep.json',edited),5)

    def test_uniform_calibration_preserves_axes_and_exact_inverse(self):
        m=crop.PixelMap([1254,1254],[535,794,751,870],[2114,744])
        original=crop.PixelMap([1254,1254],[535,794,751,870],[2114,744])
        m.calibrate(.92,[1050,600]);p=np.array([[900.,300.],[900.,600.],[1200.,600.]])
        np.testing.assert_allclose(m.crop(m.parent(p)),p,atol=2e-12,rtol=0)
        np.testing.assert_allclose(np.diff(m.parent(p),axis=0),.92*np.diff(original.parent(p),axis=0),atol=2e-12,rtol=0)
        for scale in [0.,-.1,3.,float('nan')]:
            with self.assertRaises(ValueError):m.calibrate(scale,[1050,600])

    def test_calibration_authenticates_native_pair_and_replays_span_ratio(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);data,js=self.fixture(root);base=js('uncalibrated.json',data)
            proof=dict(kind='observed-crop-uniform-scale-calibration-v1',native=data['native'],referenceNative=data['native'],uncalibratedSource=base,referenceSource=base,labels=['left-central-junction','central-midline','right-central-junction'],sourcePointsNative=[[20,80],[120,80],[220,80]],referencePointsNative=[[70,80],[120,80],[170,80]],centreNative=[120,80],scale=.5)
            with patch('photographic_oral_scene.canthal_frame',return_value=np.array([380.,380.,100.,0.])):
                result=crop.load(js('calibrated.json',{**data,'scaleCalibration':js('calibration.json',proof)}))
                self.assertEqual(result[0].calibration_scale,.5)
                for changes in [dict(scale=.6),dict(native={**data['native'],'sha256':'0'*64}),dict(labels=['a','b','c'])]:
                    with self.subTest(changes=changes),self.assertRaises(ValueError):crop.load(js('bad-calibrated.json',{**data,'scaleCalibration':js('bad-calibration.json',{**proof,**changes})}))

if __name__=='__main__':unittest.main()
