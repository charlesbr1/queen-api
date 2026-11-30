"""Derived matte masters have separate, strict authoring/runtime contracts."""
from pathlib import Path
import hashlib,json,sys,tempfile,types,unittest
from unittest.mock import patch
import cv2
import numpy as np
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'lib/portrait-build/python'),str(ROOT/'python')]
from rear_hair_separation import separate_rear_hair
from anatomical_exterior import refine_anatomical_exterior
from prepare import read_derived_master
import appearance_materials as appearance
import portrait_matte


def fixture():
    yy,xx=np.mgrid[:64,:64]
    labels=np.zeros((64,64),np.uint8)
    labels[8:54,8:48]=17
    labels[18:52,27:48]=1
    alpha=np.zeros_like(labels);alpha[labels>0]=255
    rgb=np.dstack([30+xx,40+yy,np.full_like(xx,80)]).astype(np.uint8)
    return np.dstack([rgb,alpha]),rgb,labels


class MatteHelpers(unittest.TestCase):
    def test_invalid_contract_is_explicit(self):
        photo,rgb,labels=fixture()
        for helper in [separate_rear_hair,refine_anatomical_exterior]:
            for args in [(photo.astype(float),rgb,labels),(photo,rgb[:20],labels),
                         (photo,rgb,labels.astype(float)),(photo,rgb,np.full_like(labels,19))]:
                with self.subTest(helper=helper.__name__),self.assertRaises(ValueError):helper(*args)

    def test_rear_guard_branches_preserve_inputs(self):
        photo,rgb,labels=fixture()
        cases=[]
        opaque=photo.copy();opaque[:,:,3]=255
        cases.append((opaque,labels,'No observed exterior/tissue boundary'))
        cases.append((photo,np.zeros_like(labels),'No observed exterior/tissue boundary'))
        cases.append((photo,np.where(labels==17,1,labels).astype(np.uint8),'No reliable opaque hair core'))
        enclosed=opaque.copy();enclosed[30:34,30:34,3]=0
        cases.append((enclosed,labels,'No observed frame-connected exterior'))
        for ph,lab,reason in cases:
            before=ph.copy();out,audit=separate_rear_hair(ph,rgb,lab)
            np.testing.assert_array_equal(out,ph);np.testing.assert_array_equal(ph,before)
            self.assertFalse(np.shares_memory(out,ph));self.assertEqual(audit['reason'],reason)

    def test_front_guard_branches_preserve_inputs(self):
        photo,rgb,labels=fixture()
        cases=[]
        opaque=photo.copy();opaque[:,:,3]=255
        cases.append((opaque,labels,'No protected tissue or observed empty background'))
        cases.append((photo,np.full_like(labels,17),'No protected tissue or observed empty background'))
        translucent=photo.copy();translucent[:,:,3]=np.minimum(translucent[:,:,3],120)
        cases.append((translucent,labels,'No frame-connected exterior or reliable opaque core'))
        for ph,lab,reason in cases:
            out,audit=refine_anatomical_exterior(ph,rgb,lab)
            np.testing.assert_array_equal(out,ph);self.assertFalse(np.shares_memory(out,ph));self.assertEqual(audit['reason'],reason)

    def test_solved_zero_alpha_cannot_tint_retained_rear_foreground(self):
        photo,rgb,labels=fixture();before=photo.copy()
        model=types.SimpleNamespace(estimate_alpha_cf=lambda im,tri,**kw:np.zeros(tri.shape),
                                   estimate_foreground_ml=lambda im,a:np.ones(im.shape))
        with patch.dict(sys.modules,{'pymatting':model}):out,audit=separate_rear_hair(photo,rgb,labels)
        self.assertTrue(audit['applied']);self.assertTrue(np.any((out[:,:,3]>0)&(out[:,:,3]<photo[:,:,3])))
        np.testing.assert_array_equal(out[out[:,:,3]>0,:3],photo[out[:,:,3]>0,:3])
        np.testing.assert_array_equal(photo,before);self.assertTrue(np.all(out[:,:,3]<=photo[:,:,3]))

    def test_front_preserves_core_and_unrelated_hair_with_one_final_quantization(self):
        photo,rgb,labels=fixture();before=photo.copy()
        model=types.SimpleNamespace(estimate_alpha_cf=lambda im,tri,**kw:np.where(tri==.5,.15,tri),
                                   estimate_foreground_ml=lambda im,a:np.ones(im.shape)*.7)
        with patch.dict(sys.modules,{'pymatting':model}):out,audit=refine_anatomical_exterior(photo,rgb,labels)
        self.assertTrue(audit['applied']);self.assertGreater(audit['changedAlphaPixels'],0)
        protected=cv2.dilate(((labels>0)&(labels!=17)).astype(np.uint8),np.ones((7,7),np.uint8))>0
        core=cv2.erode((photo[:,:,3]>250).astype(np.uint8),np.ones((9,9),np.uint8))>0
        np.testing.assert_array_equal(out[~protected],photo[~protected]);np.testing.assert_array_equal(out[core],photo[core])
        np.testing.assert_array_equal(photo,before);self.assertTrue(np.all(out[:,:,3]<=photo[:,:,3]))

    def test_front_refines_uncertain_external_hair_contact_without_changing_internal_roots(self):
        photo,rgb,labels=fixture()
        photo[:,:,:]=0;labels[:,:]=0
        labels[8:38,8:46]=17;labels[24:58,40:56]=1
        labels[38:56,36:40]=17
        photo[:,:,:3]=rgb;photo[:,:,3]=np.where(labels>0,255,0)
        photo[38:56,36:40,3]=200
        before=photo.copy()
        model=types.SimpleNamespace(estimate_alpha_cf=lambda im,tri,**kw:np.where(tri==.5,.15,tri),
                                   estimate_foreground_ml=lambda im,a:im.copy())
        with patch.dict(sys.modules,{'pymatting':model}):out,audit=refine_anatomical_exterior(photo,rgb,labels)
        self.assertTrue(audit['applied']);self.assertGreater(audit['extraContactPixels'],0)
        # (36,50) is outside the old 7x7 tissue dilation but touches the observed
        # exterior and lacks a nearby opaque hair core.
        self.assertLess(out[50,36,3],photo[50,36,3])
        # Reliable hair at the top and opaque internal hair/skin contact remain.
        np.testing.assert_array_equal(out[8:20,8:46],photo[8:20,8:46])
        np.testing.assert_array_equal(out[28:34,35:44],photo[28:34,35:44])
        np.testing.assert_array_equal(out[photo[:,:,3]==0],photo[photo[:,:,3]==0])
        np.testing.assert_array_equal(photo,before);self.assertTrue(np.all(out[:,:,3]<=photo[:,:,3]))

    def test_front_does_not_cut_contact_filament_when_matting_supports_its_coverage(self):
        photo,rgb,labels=fixture()
        photo[:,:,:]=0;labels[:,:]=0
        labels[8:38,8:46]=17;labels[24:58,40:56]=1;labels[38:56,36:40]=17
        photo[:,:,:3]=rgb;photo[:,:,3]=np.where(labels>0,255,0);photo[38:56,36:40,3]=200
        native=photo[:,:,3].astype(float)/255
        model=types.SimpleNamespace(estimate_alpha_cf=lambda im,tri,**kw:native.copy(),
                                   estimate_foreground_ml=lambda im,a:im.copy())
        with patch.dict(sys.modules,{'pymatting':model}):out,audit=refine_anatomical_exterior(photo,rgb,labels)
        self.assertGreater(audit['extraContactPixels'],0)
        np.testing.assert_array_equal(out,photo)

    def test_nonfinite_estimates_refused(self):
        photo,rgb,labels=fixture()
        model=types.SimpleNamespace(estimate_alpha_cf=lambda im,tri,**kw:np.full(tri.shape,np.nan),
                                   estimate_foreground_ml=lambda im,a:np.ones(im.shape))
        for helper in [separate_rear_hair,refine_anatomical_exterior]:
            with patch.dict(sys.modules,{'pymatting':model}),self.assertRaisesRegex(ValueError,'Non-finite'):
                helper(photo,rgb,labels)


class DerivedMasterContract(unittest.TestCase):
    def test_authenticated_rgba_and_shape_required(self):
        photo,_,_=fixture()
        with tempfile.TemporaryDirectory() as name:
            root=Path(name);file=root/'master.webp';Image.fromarray(photo).save(file,lossless=True,exact=True)
            record=dict(file=file.name,sha256=hashlib.sha256(file.read_bytes()).hexdigest())
            np.testing.assert_array_equal(read_derived_master(root,record,photo.shape),photo)
            for invalid in [None,{},dict(record,sha256='0'*64)]:
                with self.assertRaises(ValueError):read_derived_master(root,invalid,photo.shape)
            with self.assertRaisesRegex(ValueError,'Aligned RGBA'):read_derived_master(root,record,(32,64,4))
            Image.fromarray(photo[:,:,:3]).save(file,lossless=True,exact=True);record['sha256']=hashlib.sha256(file.read_bytes()).hexdigest()
            with self.assertRaisesRegex(ValueError,'Aligned RGBA'):read_derived_master(root,record,photo.shape)

    def test_parent_and_symlink_escape_refused_even_with_exact_hash(self):
        photo,_,_=fixture()
        with tempfile.TemporaryDirectory() as name:
            root=Path(name);stage=root/'stage';stage.mkdir();outside=root/'outside.webp'
            Image.fromarray(photo).save(outside,lossless=True,exact=True);digest=hashlib.sha256(outside.read_bytes()).hexdigest()
            (stage/'link.webp').symlink_to(outside)
            for file in ['../outside.webp','link.webp',str(outside)]:
                with self.assertRaisesRegex(ValueError,'escaped stage'):
                    read_derived_master(stage,dict(file=file,sha256=digest),photo.shape)

    def test_rear_material_requires_separated_master_without_coverage_growth(self):
        photo,_,_=fixture()
        with self.assertRaises(TypeError):appearance.hair_volume({}, {}, [photo], [], [])
        invalid=[photo.astype(float),photo[:3],photo[:,:,:3]]
        added=photo.copy();added[0,0,3]=255;invalid.append(added)
        for rear in invalid:
            with self.assertRaisesRegex(ValueError,'separated RGBA'):
                appearance.hair_volume({}, {}, [photo], [], [],rear_photo=rear)

    def test_cli_derives_both_masters_from_base_without_replacing_material_source(self):
        photo,rgb,labels=fixture();rear=photo.copy();rear[20:25,20:25,:]=0;front=photo.copy();front[20:25,40:45,:]=0
        with tempfile.TemporaryDirectory() as name:
            root=Path(name);out=root/'out';out.mkdir()
            for name,pixels in [('native',photo),('source',rgb),('labels',labels)]:Image.fromarray(pixels).save(root/(name+'.png'))
            row={key:str(root/(name+'.png'))for key,name in [('native','native'),('source','source'),('labels','labels')]}
            request=root/'input.json';request.write_text(json.dumps([row]))
            def rear_fn(base,source,lab):np.testing.assert_array_equal(base,photo);return rear,dict(applied=True)
            def front_fn(base,source,lab):np.testing.assert_array_equal(base,photo);return front,dict(applied=True)
            with patch.object(sys,'argv',['portrait_matte','--input',str(request),'--output',str(out)]),patch.object(portrait_matte,'refine',return_value=(photo.copy(),{})),patch.object(portrait_matte,'separate_rear_hair',side_effect=rear_fn),patch.object(portrait_matte,'refine_anatomical_exterior',side_effect=front_fn):
                portrait_matte.main()
            report=json.loads((out/'report.json').read_text())[0]
            np.testing.assert_array_equal(np.array(Image.open(out/report['file'])),photo)
            np.testing.assert_array_equal(read_derived_master(out,report['rearHair'],photo.shape),rear)
            np.testing.assert_array_equal(read_derived_master(out,report['frontalRuntime'],photo.shape),front)


if __name__=='__main__':unittest.main()
