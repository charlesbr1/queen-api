import unittest
import numpy as np
import tempfile,json,hashlib,subprocess,sys
from pathlib import Path
from PIL import Image
from materialize_media import labial_source_coverage,lip_review

class LabialSupportTest(unittest.TestCase):
    def atlas(self):
        a=np.zeros((256,256,4),np.uint8);a[:128,30:225,3]=255
        return a
    def test_exterior_transparency_and_rounded_edges_are_valid(self):
        a=self.atlas();a[:64,30:35,3]=0;a[64:128,220:225,3]=0
        self.assertTrue(labial_source_coverage(a)['continuous'])
    def test_single_internal_vertical_cut_is_not_an_exterior_margin(self):
        a=self.atlas();a[:64,110,3]=0;r=labial_source_coverage(a)
        self.assertFalse(r['continuous']);self.assertEqual(r['branches'][0]['internalMissingColumns'],[110])
    def test_disconnected_island_does_not_hide_a_broad_cut(self):
        a=self.atlas();a[64:128,50:70,3]=0;r=labial_source_coverage(a)
        self.assertFalse(r['continuous']);self.assertEqual(r['branches'][1]['internalMissingColumns'],list(range(50,70)))
    def test_missing_band_is_rejected_but_the_oral_half_is_not_examined(self):
        a=self.atlas();self.assertTrue(labial_source_coverage(a)['continuous']);a[64:128,:,3]=0
        self.assertFalse(labial_source_coverage(a)['continuous'])
    def test_photographed_jewelry_is_not_misclassified_as_a_broken_lip_band(self):
        result=lip_review(np.zeros((256,256,4),np.uint8),dict(group='mouth',role='labial-attachment'),None)
        self.assertEqual(result['status'],'labial-attachment-not-lip-paint');self.assertNotIn('sourceCoverage',result)
    def test_portrait_only_edit_cannot_bypass_an_unedited_broken_atlas(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);edited=root/'edited';edited.mkdir()
            portrait=np.full((256,256,4),180,np.uint8);portrait[:,:,3]=255
            Image.fromarray(portrait).save(root/'portrait-0.png');portrait[0,0,0]=70
            Image.fromarray(portrait).save(edited/'portrait-0.png')
            atlas=self.atlas();atlas[:64,110,3]=0;Image.fromarray(atlas).save(root/'mouth-0.png')
            entries=[dict(group=g,index=0,file=g+'-0.png',sha256=hashlib.sha256((root/(g+'-0.png')).read_bytes()).hexdigest()) for g in ('portrait','mouth')]
            request=dict(out=str(root/'review'),category='mouth',inventoryDirectory=str(root),edited=str(edited),inventory=dict(images=entries,baseSha256='a'*64))
            file=root/'request.json';file.write_text(json.dumps(request))
            result=subprocess.run([sys.executable,str(Path(__file__).with_name('draft_edits.py')),str(file)],capture_output=True,text=True)
            self.assertNotEqual(result.returncode,0);self.assertIn('whole .queen',result.stderr)
            self.assertFalse((root/'review/edits.json').exists())

if __name__=='__main__':unittest.main()
