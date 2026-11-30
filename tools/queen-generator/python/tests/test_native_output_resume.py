"""Exercise both real CLIs after an image-before-receipt crash, without MLX."""
import contextlib
import io
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import generate_raw_photo_views as raw
import generate_expression_views as expressions


class NativeOutputResumeTests(unittest.TestCase):
    def test_both_helpers_quarantine_only_orphans_and_authenticate_new_pixels(self):
        for helper in (raw, expressions):
            with self.subTest(helper=helper.__name__), tempfile.TemporaryDirectory() as directory:
                root=Path(directory); output=root/'output'; output.mkdir()
                photo=root/'source.png'; Image.new('RGB',(1024,1024),'gray').save(photo)
                source={'path':str(photo),'sha256':raw.fixed.sha256(photo)}
                if helper is raw:
                    source['role']='original-head-photo'; frame={'pointId':9,'yaw':0,'pitch':-10,'prompt':'Lift the head.'}
                    manifest={'schema':raw.SCHEMA,'source':source,'frames':[frame]}; filename=raw.filename(frame)
                    report={'recipe':raw.generation_recipe(),'sourceSha256':source['sha256'],'frames':[]}
                else:
                    frame={'id':'frontal-mouth','input':{**source,'role':'original-photo'},'expression':{'jawOpen':1},'prompt':'Open the mouth.'}
                    manifest={'schema':expressions.SCHEMA,'rootPhoto':source,'frames':[frame]}; filename=frame['id']+'.png'
                    report={'recipe':expressions.generation_recipe(),'rootPhoto':source,'frames':[]}
                file=output/filename; Image.new('RGB',(768,768),'red').save(file); orphan_hash=raw.fixed.sha256(file)
                (output/'receipt.json').write_text(json.dumps(report)); request=root/'manifest.json'; request.write_text(json.dumps(manifest))
                calls=[]
                class Result:
                    def save(self,path,overwrite=False):
                        target=path
                        if not overwrite and target.exists():target=path.with_stem(path.stem+'_1')
                        Image.new('RGB',(768,768),'green').save(target); return target
                class Model:
                    def __init__(self,**kwargs):calls.append('load')
                    def generate_image(self,**kwargs):calls.append('generate');return Result()
                config=types.ModuleType('mflux.models.common.config');config.ModelConfig=types.SimpleNamespace(flux2_klein_4b=lambda:None)
                variants=types.ModuleType('mflux.models.flux2.variants');variants.Flux2KleinEdit=Model
                memory=types.ModuleType('mflux.utils.runtime_memory');memory.RuntimeMemory=types.SimpleNamespace(snapshot=lambda _:types.SimpleNamespace(to_metadata=lambda:{}))
                modules={name:types.ModuleType(name) for name in ['mflux','mflux.models','mflux.models.common','mflux.models.flux2','mflux.utils']}
                modules.update({x.__name__:x for x in [config,variants,memory]})
                with patch.dict(sys.modules,modules),patch.object(helper,'version',return_value=raw.fixed.MODEL_PACKAGE_VERSION),patch.object(raw.fixed,'cached_model_snapshot',return_value=root),patch.object(sys,'argv',['helper','--manifest',str(request),'--output',str(output),'--resume']),contextlib.redirect_stdout(io.StringIO()):
                    helper.main()
                    receipt=json.loads((output/'receipt.json').read_text()); self.assertEqual(receipt['status'],'complete')
                    self.assertEqual(receipt['frames'][0]['sha256'],raw.fixed.sha256(file));self.assertNotEqual(raw.fixed.sha256(file),orphan_hash)
                    self.assertFalse(file.with_stem(file.stem+'_1').exists())
                    held=list(output.glob('interrupted-*.png'));self.assertEqual(len(held),1);self.assertEqual(raw.fixed.sha256(held[0]),orphan_hash)
                    record=json.loads(held[0].with_suffix('.json').read_text());self.assertEqual(record['sha256'],orphan_hash)
                    helper.main();self.assertEqual(calls,['load','generate'])
                    file.write_bytes(b'tampered')
                    with self.assertRaises(ValueError):helper.main()
                    self.assertEqual(len(list(output.glob('interrupted-*.png'))),1)
                    self.assertEqual(calls,['load','generate'])

    def test_renamed_save_is_rejected_before_receipt_binding(self):
        with tempfile.TemporaryDirectory() as directory:
            file=Path(directory)/'native.png'; file.write_bytes(b'orphan')
            result=types.SimpleNamespace(save=lambda **_:file.with_stem('native_1'))
            with self.assertRaisesRegex(ValueError,'exact requested output'):raw.save_native_frame(result,file)
            self.assertEqual(file.read_bytes(),b'orphan')

    def test_links_and_directories_are_not_quarantined(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory); original=root/'source.png';original.write_bytes(b'protected')
            linked=root/'linked.png';linked.symlink_to(original)
            with self.assertRaisesRegex(ValueError,'linked'):raw.quarantine_unreceipted([linked])
            folder=root/'folder.png';folder.mkdir()
            with self.assertRaisesRegex(ValueError,'regular file'):raw.quarantine_unreceipted([folder])
            self.assertEqual(original.read_bytes(),b'protected');self.assertTrue(linked.is_symlink());self.assertTrue(folder.is_dir())


if __name__=='__main__':unittest.main()
