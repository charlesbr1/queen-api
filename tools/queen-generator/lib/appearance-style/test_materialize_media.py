import tempfile,unittest,json,io,subprocess,sys,hashlib
from contextlib import redirect_stdout
from pathlib import Path
import numpy as np
from PIL import Image
from materialize_media import materialize_rgba,lip_review,main

class NativeChartTests(unittest.TestCase):
    def test_identical_exports_keep_role_paths_and_distinct_reviews(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'source.png';Image.new('RGBA',(4,4),(70,90,110,255)).save(source)
            other=root/'same-bytes.png';other.write_bytes(source.read_bytes())
            different=root/'different.png';Image.new('RGBA',(4,4),(70,90,111,255)).save(different)
            rows=[dict(group=group,index=0,input=str(image),output=str(root/(group+'-0.png')),
                       sourceSize=[4,4],virtualSize=[4,4],regions=regions)
                  for group,image,regions in [('portrait',source,None),('oral',other,None),
                    ('expressions',different,None),('face',source,[dict(source=[0,0,4,4],destination=[0,0])])]]
            request=root/'request.json';request.write_text(json.dumps(dict(images=rows)))
            stdout=io.StringIO()
            with redirect_stdout(stdout):main(request)
            result=json.loads(stdout.getvalue())
            self.assertFalse((root/'oral-0.png').exists())
            self.assertEqual(result[1]['file'],str(root/'portrait-0.png'))
            self.assertEqual(result[1]['sharedExportFrom']['group'],'portrait')
            self.assertEqual(result[1]['lipReview']['status'],'oral-chart-review-required')
            self.assertEqual(result[0]['lipReview']['status'],'manual-review-required')
            self.assertNotIn('sharedExportFrom',result[2])
            self.assertNotIn('sharedExportFrom',result[3])
            self.assertFalse(any(p.is_symlink()for p in root.iterdir()))
    def test_edits_keep_role_when_inventory_source_is_shared(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'portrait-0.png';Image.new('RGBA',(4,4),(70,90,110,255)).save(source)
            edited=root/'edited';edited.mkdir();image=Image.open(source);image.putpixel((1,1),(71,90,110,255));image.save(edited/'expressions-0.png')
            source_hash=hashlib.sha256(source.read_bytes()).hexdigest()
            inventory=dict(baseSha256='a'*64,images=[dict(group=g,index=0,file=source.name,sha256=source_hash)for g in ['portrait','expressions']])
            request=root/'request.json';request.write_text(json.dumps(dict(inventory=inventory,inventoryDirectory=str(root),edited=str(edited),reference=str(source),id='test',name='test',category='eyes',out=str(root/'draft'))))
            subprocess.run([sys.executable,str(Path(__file__).with_name('draft_edits.py')),str(request)],check=True,capture_output=True)
            edits=json.loads((root/'draft/edits.json').read_text())['images']
            self.assertEqual([(e['group'],e['index'])for e in edits],[('expressions',0)])
            self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(),source_hash)
    def test_regional_chart_exact_integer_copy_and_transparent_padding(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'atlas.png'
            source=np.zeros((3,5,4),np.uint8)
            source[:]=[70,90,110,255]
            source[1,1]=[101,52,13,128]
            source[1,3]=[255,0,0,0]
            Image.fromarray(source).save(p)
            regions=[dict(source=[0,0,2,3],destination=[1,2]),dict(source=[3,0,2,3],destination=[5,2])]
            actual=materialize_rgba(p,[5,3],[8,8],regions)
            self.assertEqual(actual.shape,(8,8,4))
            self.assertTrue(np.array_equal(actual[3,2],source[1,1]))
            self.assertTrue(np.array_equal(actual[2:5,1:3],source[:,:2]))
            self.assertTrue(np.array_equal(actual[3,5],[0,0,0,0]))
            self.assertEqual(int(np.count_nonzero(actual[:,:,3])),11)
            with self.assertRaisesRegex(ValueError,'dimensions'):
                materialize_rgba(p,[4,3],[8,8],regions)
            with self.assertRaisesRegex(ValueError,'outside'):
                materialize_rgba(p,[5,3],[4,4],regions)
    def test_lip_reference_absent_for_an_eyes_only_chart(self):
        rgba=np.zeros((32,32,4),np.uint8);rgba[1:8,4:28]=255
        reference=dict(frame=[16,23,10,0],outer20=[[-.5,-.1],[.5,-.1],[.5,.2],[-.5,.2]])
        report=lip_review(rgba,dict(group='expressions'),reference)
        self.assertEqual(report['status'],'absent-from-mouth-reference')
        self.assertFalse(report['automaticPainting'])
        report=lip_review(rgba,dict(group='oral'),reference)
        self.assertEqual(report['status'],'oral-chart-review-required')

if __name__=='__main__':unittest.main()
