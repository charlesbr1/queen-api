import sys,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from donor_lower_crown import check_completion,complete_lower_arch
from oral_measurement_error import OralMeasurementFailure

class CompletionTests(unittest.TestCase):
    def setUp(self):
        self.original=dict(sourceMouthWidth=120,visibleHeight=.035,incisalY=.14,crownBoundary=dict(validColumns=69,censoredColumns=57))
        self.candidate=dict(self.original,visibleHeight=.055,crownBoundary=dict(validColumns=69,censoredColumns=5))
    def test_uncensored_source_is_preserved_without_other_measurement(self):
        with patch('oral_seam.measure',side_effect=AssertionError('Unexpected extra measurement')):
            self.assertIs(complete_lower_arch({},self.candidate,None,None),self.candidate)
    def test_complete_native_enamel_can_resolve_censored_height(self):
        r=check_completion(self.original,self.candidate)
        self.assertFalse(r['sourcePixelsChanged']);self.assertFalse(r['existingThresholdsRelaxed'])
        self.assertEqual(r['maximumAlternatives'],1)
    def test_longer_window_cannot_accept_still_censored_crowns(self):
        self.candidate['crownBoundary']['censoredColumns']=40
        with self.assertRaisesRegex(OralMeasurementFailure,'still truncates'):check_completion(self.original,self.candidate)
    def test_another_enamel_component_cannot_relocate_incisal_edge(self):
        self.candidate['incisalY']+=.02
        with self.assertRaisesRegex(OralMeasurementFailure,'incisal edge moved'):check_completion(self.original,self.candidate)
    def test_uncertainty_is_not_extra_crown(self):
        self.candidate['visibleHeight']=.04
        with self.assertRaisesRegex(OralMeasurementFailure,'No resolved'):check_completion(self.original,self.candidate)
    def test_existing_height_cap_is_retained(self):
        self.candidate['visibleHeight']=.08
        with self.assertRaisesRegex(OralMeasurementFailure,'height cap'):check_completion(self.original,self.candidate)

if __name__=='__main__':unittest.main()
