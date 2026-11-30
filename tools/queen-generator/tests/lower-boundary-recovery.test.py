import sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-build/python'))
from lower_boundary_recovery import lower_with_recovery,LOWER_INNER
from oral_measurement_error import OralMeasurementFailure
import mouth_chart as chart

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.image=Path(self.temp.name)/'source.png'
        Image.fromarray(np.full((100,100,3),[180,90,100],np.uint8)).save(self.image)
        points=np.full((478,3),.5)
        outer=[chart.OUTER[i] for i in [0,19,18,17,16,15,14,13,12,11,10]]
        points[outer,0]=np.linspace(.25,.75,11);points[outer,1]=.68
        points[LOWER_INNER,0]=np.linspace(.25,.75,11);points[LOWER_INNER,1]=.61
        self.row=dict(landmarks=points.tolist(),rgb={'path':str(self.image)},vision={'regions':{'innerLips':[[37,48],[50,47],[63,48],[63,55],[50,55],[37,55]]}})
        self.seam=dict(frame=[50.,50.,50.,0.],sourceLowerY=.1)
        self.calls=[]
    def tearDown(self):self.temp.cleanup()
    def refine(self,image,frame,x,outer,inner):
        transition=np.stack([x,np.full(len(x),.22)],-1)
        return transition,transition,dict(shiftsPx=[-6.25]*256,confidentColumns=256)
    def measure(self,seam):
        self.calls.append(seam['sourceLowerY'])
        return dict(incisalY=.05,visibleHeight=.02 if seam['sourceLowerY']==.1 else .08,sourceMouthWidth=50.)
    def qualify(self,result):
        height=result['visibleHeight']*result['sourceMouthWidth']
        if height<2.5:raise OralMeasurementFailure('Original crown gate','lower-crown',heightPixels=height,minimumPixels=2.5)
        return result
    def test_original_pass_is_preserved_without_recovery_or_source_read(self):
        original={'untouched':object()}
        with patch('lower_boundary_recovery.refine',side_effect=AssertionError('must not run')):
            self.assertIs(lower_with_recovery({},self.seam,lambda _:original,lambda x:x),original)
    def test_single_candidate_rechecks_the_original_gate(self):
        before=self.image.read_bytes()
        with patch('lower_boundary_recovery.refine',side_effect=self.refine):
            result=lower_with_recovery(self.row,self.seam,self.measure,self.qualify)
        self.assertEqual(self.calls,[.1,.22]);self.assertEqual(self.seam['sourceLowerY'],.1)
        self.assertEqual(self.image.read_bytes(),before)
        self.assertTrue(result['lowerBoundaryLocalization']['usedForAcceptance'])
        self.assertFalse(result['lowerBoundaryLocalization']['existingThresholdsRelaxed'])
    def test_failed_candidate_retains_original_refusal_and_does_not_retry(self):
        def measure(seam):
            r=self.measure(seam);r['visibleHeight']=.04;return r
        with patch('lower_boundary_recovery.refine',side_effect=self.refine):
            with self.assertRaises(OralMeasurementFailure) as caught:lower_with_recovery(self.row,self.seam,measure,self.qualify)
        self.assertEqual(str(caught.exception),'Original crown gate');self.assertEqual(len(self.calls),2)
        e=caught.exception.evidence['lowerBoundaryLocalizationAttempt']
        self.assertEqual(e['reason'],'unchanged-gate-refused');self.assertEqual(e['candidateRefusal']['minimumPixels'],2.5)
    def test_correction_cannot_relocate_an_existing_incisal_edge(self):
        def measure(seam):
            r=self.measure(seam)
            if seam['sourceLowerY']!=.1:r['incisalY']+=.04
            return r
        with patch('lower_boundary_recovery.refine',side_effect=self.refine):
            with self.assertRaises(OralMeasurementFailure) as caught:lower_with_recovery(self.row,self.seam,measure,self.qualify)
        self.assertEqual(caught.exception.evidence['lowerBoundaryLocalizationAttempt']['reason'],'existing-incisal-edge-moved')
    def test_independent_contour_must_confirm_photometry(self):
        points=np.array(self.row['landmarks']);points[LOWER_INNER,1]=.54;self.row['landmarks']=points.tolist()
        with patch('lower_boundary_recovery.refine',side_effect=self.refine):
            with self.assertRaises(OralMeasurementFailure) as caught:lower_with_recovery(self.row,self.seam,self.measure,self.qualify)
        self.assertEqual(len(self.calls),1)
        self.assertEqual(caught.exception.evidence['lowerBoundaryLocalizationAttempt']['reason'],'independent-contour-does-not-confirm-correction')
    def test_upper_enamel_failure_cannot_be_fixed_by_lower_recovery(self):
        def measure(_):raise OralMeasurementFailure('Upper palette unavailable','upper-enamel-palette')
        with patch('lower_boundary_recovery.refine',side_effect=AssertionError('must not run')):
            with self.assertRaises(OralMeasurementFailure) as caught:lower_with_recovery(self.row,self.seam,measure,self.qualify)
        self.assertEqual(caught.exception.evidence,{'stage':'upper-enamel-palette'})

if __name__=='__main__':unittest.main()
