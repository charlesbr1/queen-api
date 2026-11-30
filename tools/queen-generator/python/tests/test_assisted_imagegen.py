"""Assisted receipts remain explicit and bind the pixels actually consumed."""
import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'python'))
sys.path.insert(0, str(ROOT/'lib/portrait-build/python'))
from assisted_imagegen import photograph, prepared_root, expression
from oral_donor import crop_coordinates, sample_crop


class AssistedImageGen(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.original = self.write('original', b'original photo fixture')
        Image.new('RGB', (1024, 1024), (135, 120, 90)).save(self.root/'guide.png')
        self.guide = self.record(self.root/'guide.png')
        self.prep = self.write('preparation.json', dict(schema='queen.head.photo-preparation.v1',
            inputs=dict(input=self.original), outputs=dict(neutralGrayGuide=self.guide)))

    def record(self, p):
        b=p.read_bytes()
        return dict(path=str(p), sha256=hashlib.sha256(b).hexdigest(), bytes=len(b))

    def write(self, name, value):
        p=self.root/name
        p.write_bytes(value if isinstance(value, bytes) else json.dumps(value).encode())
        return self.record(p)

    def photo(self, name='photo', parent=None, change=None):
        folder=self.root/name;folder.mkdir()
        pixels=Image.new('RGB',(1254,1254),(170,125,95))
        pixels.save(folder/'native.png')
        pixels.resize((768,768),Image.Resampling.LANCZOS).save(folder/'normalized.png')
        prompt=self.write(name+'/prompt.txt',b'Open the mouth, preserve identity.')
        request=dict(backend='built-in image_gen',sourcePhotoSha256=self.original['sha256'],
            source=self.guide,promptSha256=prompt['sha256'],expression=dict(jawOpen=1,mouthWidth=0))
        if parent:
            request.update(source=json.loads(Path(parent['output']['path']).read_text())['image'],
                parentImageId=parent['id'],parentImageEvidence=parent)
        if change:change(request)
        output=dict(schema='queen.assistant-imagegen-output.v1',backend='built-in image_gen',image=self.record(folder/'native.png'))
        normalization=dict(schema='queen.assisted-photo-normalization.v1',operation='square-lanczos-to-768-v1',
            creativeRetouch=False,source=output['image'],output=self.record(folder/'normalized.png'))
        return dict(id=name,prompt=prompt,request=self.write(name+'/request.json',request),
            output=self.write(name+'/output.json',output),normalization=self.write(name+'/normalization.json',normalization))

    def validate(self,e):
        return photograph(e,self.original['sha256'],self.guide['sha256'])

    def test_normalization_and_recursive_parent(self):
        prepared_root(self.original,self.guide,self.prep)
        self.validate(self.photo('child',self.photo('parent')))

    def approved_preparation(self, **changes):
        base=self.write('approved-base',b'corrected original pixels')
        composition=self.write('composition.json',dict(schema='queen.assisted-local-base-composition.v1',source=self.original,output=base))
        approval=dict(schema='queen.assisted-base-approval.v1',original=self.original,approvedBase=base,composition=composition,baseApproved=True,posesAuthorized=True,fullPortraitConfirmationPending=False,fullPortraitUserReply='Portrait complet validé')
        approval.update(changes)
        prepared=self.write('base-preparation.json',dict(schema='queen.head.photo-preparation.v1',inputs=dict(input=base),outputs=dict(neutralGrayGuide=self.guide)))
        return self.write('approved-preparation.json',dict(schema='queen.assisted-approved-base-preparation.v1',originalSource=self.original,baseApproval=self.write('approval.json',approval),preparation=prepared,neutralGrayGuide=self.guide))

    def test_approved_base_requires_complete_consent_and_bound_composition(self):
        prepared_root(self.original,self.guide,self.approved_preparation())
        for changes in [dict(posesAuthorized=False),dict(fullPortraitConfirmationPending=True),dict(fullPortraitUserReply=''),dict(approvedBase=self.original),dict(original=self.guide)]:
            with self.subTest(changes=changes),self.assertRaises(ValueError):
                prepared_root(self.original,self.guide,self.approved_preparation(**changes))
        with self.assertRaisesRegex(ValueError,'preparation differs'):
            approved=self.approved_preparation()
            prepared_root(self.original,self.guide,self.record(self.root/'base-preparation.json'))

    def test_source_and_prompt_tampering_rejected(self):
        for key,value in [('sourcePhotoSha256','0'*64),('promptSha256','0'*64),('backend','flux')]:
            with self.subTest(key=key),self.assertRaises(ValueError):
                self.validate(self.photo(key,change=lambda r:r.update({key:value})))
        e=self.photo('changed-prompt')
        Path(e['prompt']['path']).write_text('different instructions')
        with self.assertRaises(ValueError):self.validate(e)

    def test_rebound_normalization_cannot_hide_changed_pixels(self):
        e=self.photo();n=json.loads(Path(e['normalization']['path']).read_text())
        p=Path(n['output']['path']);Image.new('RGB',(768,768),'blue').save(p)
        n['output']=self.record(p);e['normalization']=self.write('photo/normalization.json',n)
        with self.assertRaisesRegex(ValueError,'pixels differ'):self.validate(e)

    def test_unrelated_parent_cannot_supply_image(self):
        parent=self.photo('parent')
        e=self.photo('child',parent,change=lambda r:r.update(source=self.guide))
        with self.assertRaisesRegex(ValueError,'parent image differs'):self.validate(e)

    def test_supporting_anatomy_requires_same_lineage_and_exact_inputs(self):
        support=self.photo('anatomy')
        image=json.loads(Path(support['output']['path']).read_text())['image']
        fields=dict(referenceImages=[dict(role='oral-anatomy',evidence=support)],
                    referencedImagePaths=[self.guide['path'],image['path']])
        self.validate(self.photo('valid-reference',change=lambda r:r.update(fields)))
        for i,changes in enumerate([
                dict(referencedImagePaths=[image['path'],self.guide['path']]),
                dict(referenceImages=[dict(role='unbound',evidence=support)]),
                dict(referenceImages=[dict(role='oral-anatomy',evidence=support)]*4)]):
            with self.subTest(i=i),self.assertRaises(ValueError):
                self.validate(self.photo('invalid-reference-'+str(i),change=lambda r:r.update({**fields,**changes})))
        foreign=self.photo('foreign',change=lambda r:r.update(sourcePhotoSha256='f'*64))
        with self.assertRaises(ValueError):
            self.validate(self.photo('foreign-reference',change=lambda r:r.update(referenceImages=[dict(role='oral-anatomy',evidence=foreign)])))

    def test_expression_requires_completed_correct_channel_and_anchor(self):
        e=self.photo();_,_,n=self.validate(e)
        frame=dict(id='jaw',anchor=0,channel='jawOpen',amount=1,rgb=n['output'],generationId=e['id'])
        receipt=dict(schema='queen.assisted-expression-generation.v1',status='complete',
            autonomousGenerationClaim=False,rootPhoto=self.guide,sourcePhoto=self.original,
            photoPreparation=self.prep,frame={k:v for k,v in frame.items() if k!='generationId'})
        receipt['frame']['evidence']=e
        expression(receipt,frame,self.guide['sha256'],{})
        for key,value in [('status','running'),('autonomousGenerationClaim',True)]:
            with self.subTest(key=key),self.assertRaises(ValueError):
                expression({**receipt,key:value},frame,self.guide['sha256'],{})
        changed=copy.deepcopy(frame);changed['channel']='blink'
        with self.assertRaises(ValueError):expression(receipt,changed,self.guide['sha256'],{})

    def test_native_pixel_centres_and_unsupported_edges(self):
        points=np.array([[[0.,0.],[384.,384.],[767.,767.],[-2.,0.]]])
        np.testing.assert_array_equal(crop_coordinates(points,[0,0,768,768]),points)
        expected=(points+.5)*(1254/768)-.5
        np.testing.assert_allclose(crop_coordinates(points,[0,0,768,768],1254),expected)
        texture=np.full((1254,1254,3),127,np.uint8);mask=np.ones((768,768),np.float32)
        result=sample_crop(texture,mask,points,[0,0,768,768])
        np.testing.assert_array_equal(result[0,:,3],[255,255,255,0])
        with self.assertRaises(ValueError):sample_crop(texture[:100],mask,points,[0,0,768,768])


if __name__=='__main__':unittest.main()
