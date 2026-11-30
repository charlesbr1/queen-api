import json,sys,unittest
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-build/python'))
from lower_boundary_evidence import lower_boundary_evidence,LOWER

class BoundaryEvidenceTests(unittest.TestCase):
    def fixture(self):
        image=np.full((100,100,3),[110,45,55],np.uint8)
        image[58:62,35:66]=[205,195,185]
        p=np.full((478,3),.5)
        p[LOWER,0]=np.linspace(.25,.75,len(LOWER));p[LOWER,1]=.64
        return {'landmarks':p.tolist()},image,np.array([50.,50.,50.,0.]),.1,dict(chroma=[.05,.1],green=195)
    def test_independent_band_outside_window_is_evidence_only(self):
        args=self.fixture();before=args[1].copy();r=lower_boundary_evidence(*args)
        self.assertEqual(r['status'],'supported-band-outside-vision-window')
        self.assertGreaterEqual(r['validColumns'],37)
        self.assertFalse(r['usedForAcceptance']);self.assertFalse(r['originalWindowChanged'])
        np.testing.assert_array_equal(args[1],before);json.dumps(r,allow_nan=False)
    def test_pink_highlight_is_not_a_supported_band(self):
        args=self.fixture();args[1][58:62,35:66]=[240,120,140]
        self.assertEqual(lower_boundary_evidence(*args)['status'],'no-supported-band')
    def test_pixels_beyond_independent_inner_lip_are_excluded(self):
        args=list(self.fixture());p=np.array(args[0]['landmarks']);p[LOWER,1]=.58;args[0]={'landmarks':p.tolist()}
        self.assertEqual(lower_boundary_evidence(*args)['status'],'no-supported-band')
    def test_missing_or_folded_landmarks_are_not_invented(self):
        args=list(self.fixture());args[0]={};self.assertEqual(lower_boundary_evidence(*args)['status'],'unavailable')
        args=list(self.fixture());p=np.array(args[0]['landmarks']);p[LOWER[4],0]=.9;args[0]={'landmarks':p.tolist()}
        self.assertEqual(lower_boundary_evidence(*args)['reason'],'folded-independent-inner-contour')
    def test_diagnostic_band_cannot_turn_a_refusal_into_acceptance(self):
        import tempfile
        from unittest.mock import patch
        from PIL import Image
        from calibrate import measure_lower_row
        from oral_measurement_error import OralMeasurementFailure
        row,image,frame,hi,colour=self.fixture()
        with tempfile.TemporaryDirectory() as folder:
            source=Path(folder)/'source.png';Image.fromarray(image).save(source)
            row.update(id='synthetic',rgb={'path':str(source)})
            seam=dict(frame=frame.tolist(),sourceDarkSplitY=-.1,sourceLowerY=hi+.75/50)
            with patch('calibrate.measure_seam',return_value=seam), patch('calibrate.measure_incisal',return_value={'medianIncisalYInSourceMouthFrame':-.1}), patch('calibrate.enamel.palette',return_value=colour):
                with self.assertRaises(OralMeasurementFailure) as caught:measure_lower_row(row)
            self.assertEqual(caught.exception.evidence['stage'],'lower-enamel')
            self.assertEqual(caught.exception.evidence['validColumns'],0)
            self.assertEqual(caught.exception.evidence['lowerBoundaryCrossCheck']['status'],'supported-band-outside-vision-window')
            self.assertFalse(caught.exception.evidence['lowerBoundaryCrossCheck']['usedForAcceptance'])

    def test_original_bound_cannot_be_extended_without_disagreement(self):
        args=list(self.fixture());args[3]=.28
        self.assertEqual(lower_boundary_evidence(*args)['status'],'no-additional-window')

if __name__=='__main__':unittest.main()
