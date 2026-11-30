"""Expression preparation must consume the same pinned recipes as acquisition.

No model is loaded. Descriptor structure is covered by backend tests; this
suite exercises the actual downstream generation() consumer and its lineage.
"""
import copy
import json
import sys
import tempfile
import unittest
from PIL import Image
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import flux3_backend as flux3
import flux3_mlx_backend as mlx
from prepare_expression_tracks import generation, record

class ExpressionPreparationRecipe(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.receipt = self.root / 'expression.json'
        self.root_hash, self.rgb_hash = 'a' * 64, 'b' * 64
        self.frame = dict(generationId='mouth', channel='jawOpen', anchor=0,
                          rgb=dict(sha256=self.rgb_hash))
        self.anchor = dict(rgb=dict(sha256=self.root_hash))

    def check(self, recipe, change=None, *, descriptors=True):
        data = dict(schema='queen.face.expression-generation.v1', status='complete',
                    targetPackUsed=False, posedGuideUsed=False,
                    rootPhoto=dict(sha256=self.root_hash), recipe=recipe,
                    frames=[dict(id='mouth', sha256=self.rgb_hash,
                                 input=dict(role='original-photo', sha256=self.root_hash),
                                 expression=dict(jawOpen=1))])
        if change: change(data)
        self.receipt.write_text(json.dumps(data))
        with ExitStack() as stack:
            if descriptors:
                stack.enter_context(patch.object(flux3, 'descriptor', return_value={}))
                stack.enter_context(patch.object(mlx, 'descriptor', return_value={}))
            generation({**self.frame, 'generationReceipt': record(self.receipt)},
                       self.root_hash, self.anchor)

    def recipes(self):
        bound = dict(path=str(self.root / 'not-a-backend.json'), sha256='c' * 64, bytes=4)
        with patch.object(flux3, 'descriptor', return_value={}), patch.object(mlx, 'descriptor', return_value={}):
            return [flux3.generation_recipe(bound, weights='bfloat16'),
                    flux3.generation_recipe(bound, weights=flux3.INT8_POLICY),
                    *[mlx.generation_recipe(bound, bits=n) for n in (4, 6, 8)]]

    def test_all_explicit_flux3_backends_reach_preparation(self):
        for recipe in self.recipes():
            with self.subTest(backend=recipe['backend'], quantization=recipe.get('weightQuantization')):
                self.check(recipe)

    def test_sampling_and_expression_mode_remain_pinned(self):
        for recipe in self.recipes():
            for key, value in [('seed',42), ('inputMode','original-photo-only'),
                               ('steps',4), ('guidance',1), ('revision','main'),
                               ('model','unknown'), ('maskMethod','local')]:
                with self.subTest(backend=recipe['backend'],key=key), self.assertRaises(ValueError):
                    self.check({**recipe, key:value})

    def test_descriptor_and_quantization_evidence_are_checked(self):
        for recipe in self.recipes():
            with self.assertRaises((ValueError,FileNotFoundError)):
                self.check(recipe, descriptors=False)
        q = copy.deepcopy(self.recipes()[-1])
        q['weightQuantization']['helper']['sha256'] = '0' * 64
        with self.assertRaises(ValueError): self.check(q)
        q = copy.deepcopy(self.recipes()[-1]); q['weightQuantization']['groupSize']=32
        with self.assertRaises(ValueError): self.check(q)

    def test_flux3_cannot_inherit_a_legacy_receipt(self):
        def legacy(data):
            data.pop('schema'); data.update(data.pop('recipe'))
            data.update(rawPhotoOnly=True, rows=[dict(id='mouth',sha256=self.rgb_hash,
                mouthOpen=True,inputs=[dict(sha256=self.root_hash)])])
        with self.assertRaises(ValueError): self.check(self.recipes()[0], legacy)

    def test_lineage_channel_image_and_native_flags_still_reject_changes(self):
        def alter_root(d):d['rootPhoto']['sha256']='d'*64
        def alter_image(d):d['frames'][0]['sha256']='d'*64
        def alter_input(d):d['frames'][0]['input']['sha256']='d'*64
        def alter_channel(d):d['frames'][0]['expression']={'blink':1}
        def alter_role(d):d['frames'][0]['input']['role']='warped-guide'
        def duplicate(d):d['frames'].append(copy.deepcopy(d['frames'][0]))
        for change in [alter_root,alter_image,alter_input,alter_channel,alter_role,duplicate,
                       lambda d:d.update(targetPackUsed=True),lambda d:d.update(posedGuideUsed=True),
                       lambda d:d.update(status='running')]:
            with self.subTest(change=change.__name__),self.assertRaises(ValueError):
                self.check(self.recipes()[-1],change)

    def test_flux2_modern_and_legacy_receipts_remain_supported(self):
        recipe=dict(model='AbstractFramework/flux.2-klein-4b-4bit',
            revision='4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd', steps=4,guidance=1,seed=86)
        self.check(recipe)
        def legacy(d):
            d.pop('schema'); d.update(d.pop('recipe')); d['modelRevision']=d.pop('revision')
            d.update(rawPhotoOnly=True,rows=[dict(id='mouth',sha256=self.rgb_hash,
                mouthOpen=True,inputs=[dict(sha256=self.root_hash)])])
        self.check(recipe,legacy)
        with self.assertRaises(ValueError):self.check({**recipe,'steps':16})

    def test_native_acquisition_requires_pinned_validator_and_replays_pixels(self):
        native=self.root/'native.png';rgb=self.root/'normalized.png';normal=self.root/'normalization.json'
        Image.new('RGB',(800,800),(70,80,90)).save(native)
        with Image.open(native) as im:im.resize((768,768),Image.Resampling.LANCZOS).save(rgb)
        normal.write_text('{}');node=self.root/'node';node.write_bytes(b'pinned-node')
        receipt=dict(schema='queen.native-expression-generation.v1',source=dict(native=record(native),normalization=record(normal)))
        self.receipt.write_text(json.dumps(receipt));frame={**self.frame,'rgb':record(rgb),'generationReceipt':record(self.receipt)}
        with self.assertRaisesRegex(ValueError,'pinned Node'):generation(frame,self.root_hash,self.anchor)
        # The JS suite tests the real lineage validator; here isolate the native
        # consumer's additional pixel check after successful JS validation.
        with patch('prepare_expression_tracks.subprocess.run') as validate:
            generation(frame,self.root_hash,self.anchor,record(node));self.assertEqual(validate.call_count,1)
            with Image.open(rgb) as im:
                changed=im.copy();changed.putpixel((400,400),(0,0,0));changed.save(rgb)
            frame['rgb']=record(rgb)
            with self.assertRaisesRegex(ValueError,'normalization pixels'):generation(frame,self.root_hash,self.anchor,record(node))

if __name__=='__main__':unittest.main()
