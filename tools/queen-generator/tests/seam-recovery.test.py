"""Recover an upper lip shadow only with independent upper dental support."""
import json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-build/python'))
from oral_seam import measure
from incisal_edge import measure as incisal
from upper_crown import upper_crown
import enamel
from oral_measurement_error import OralMeasurementFailure

class UpperShadow(unittest.TestCase):
    def photo(self, variant='upper'):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        image=np.zeros((100,120,3),dtype=np.uint8);image[:]=[150,55,65]
        image[32:34,30:91]=[8,5,6]
        image[50:56,30:91]=[35,20,23]
        if variant=='upper':image[40:50,30:91]=[205,195,185]
        elif variant=='pink':image[40:50,30:91]=[220,130,155]
        elif variant=='glint':image[45:46,30:91]=[205,195,185]
        elif variant=='lower-only':image[60:67,30:91]=[205,195,185]
        elif variant=='two-columns':image[40:50,49:58]=[205,195,185]
        elif variant=='valid-original':
            image[32:34,30:91]=[150,55,65]
            image[40:50,30:91]=[205,195,185]
        # Real enamel has luminance variation: the unchanged strict palette
        # quantile intentionally refuses a perfectly uniform reference.
        if variant in {'upper','valid-original','two-columns'}:
            left,right=(49,58) if variant=='two-columns' else (30,91)
            for y in range(40,50):image[y,left:right]=[175+4*(y-40),165+4*(y-40),155+4*(y-40)]
        file=Path(temp.name)/'synthetic.png';Image.fromarray(image).save(file)
        outer=[[0,0] for _ in range(14)];outer[13]=[20,50];outer[7]=[100,50]
        return dict(id='synthetic',rgb=dict(path=str(file),sha256='fixture'),vision=dict(regions=dict(outerLips=outer,innerLips=[[40,30],[60,30],[80,30],[80,70],[60,70],[40,70]]))),image

    def test_shadow_above_upper_teeth_is_relocalized_with_original_gates(self):
        row,image=self.photo();before=image.copy();result=measure(row)
        proof=result['cavityLocalization'];self.assertEqual(proof['maximumAlternatives'],1)
        self.assertLess(proof['originalDarkSplitY'],0)
        self.assertGreaterEqual(result['sourceDarkSplitY'],0)
        self.assertFalse(proof['existingThresholdsRelaxed']);self.assertFalse(proof['sourcePixelsChanged'])
        edge=incisal(row,result);self.assertLessEqual(edge['medianNegativeLumaSlope'],-5)
        self.assertGreaterEqual(enamel.palette(image,edge)['samples'],5)
        crown=upper_crown(row,edge);self.assertEqual(crown['columns'],5);self.assertEqual(crown['heightPixels'],10)
        self.assertTrue(np.array_equal(image,before));json.dumps(result,allow_nan=False)

    def test_an_existing_valid_measurement_is_not_replaced(self):
        row,_=self.photo('valid-original');result=measure(row)
        self.assertNotIn('cavityLocalization',result)
        self.assertNotIn('cavityLocalizationAttempt',result)
        self.assertGreaterEqual(result['sourceDarkSplitY'],0)

    def test_pink_tissue_is_not_promoted_to_enamel(self):
        row,_=self.photo('pink');self.assertNotIn('cavityLocalization',measure(row))

    def test_one_pixel_glints_do_not_establish_a_crown(self):
        row,_=self.photo('glint');self.assertNotIn('cavityLocalization',measure(row))

    def test_a_lower_only_row_cannot_be_relabelled_as_upper(self):
        row,_=self.photo('lower-only');self.assertNotIn('cavityLocalization',measure(row))

    def test_two_columns_do_not_satisfy_the_three_column_gate(self):
        row,_=self.photo('two-columns');self.assertNotIn('cavityLocalization',measure(row))

    def test_failed_alternative_keeps_every_original_coordinate_and_reaches_palette_refusal(self):
        for variant in ['pink','glint','lower-only','two-columns']:
            with self.subTest(variant=variant):
                row,image=self.photo(variant)
                with patch('seam_recovery.recover_upper_seam',side_effect=lambda row,original,image: original):
                    original=measure(row)
                result=measure(row)
                proof=result.pop('cavityLocalizationAttempt')
                self.assertEqual(result,original)
                self.assertEqual(proof['reason'],'insufficient-upper-half-crown-support')
                self.assertLess(proof['supportedColumns'],3)
                self.assertEqual(len(proof['upperBandProbes']),5)
                self.assertFalse(proof['usedForAcceptance'])
                self.assertFalse(proof['existingThresholdsRelaxed'])
                self.assertEqual(proof['maximumAlternatives'],1)
                result['cavityLocalizationAttempt']=proof
                with self.assertRaises(OralMeasurementFailure) as caught:
                    enamel.palette(image,incisal(row,result))
                self.assertEqual(caught.exception.evidence['stage'],'upper-enamel-palette')
                self.assertEqual(caught.exception.evidence['cavityLocalizationAttempt'],proof)
                json.dumps(caught.exception.evidence,allow_nan=False)

if __name__=='__main__':unittest.main()
