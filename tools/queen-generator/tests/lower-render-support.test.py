"""Source qualification must account for visibility in the unchanged V1 chart."""
import copy
import math
import sys
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-build/python'))
from lower_render_support import lower_arch_render_support, ORAL_ATLAS_INTERVAL, supported_crown_height
from oral_measurement_error import OralMeasurementFailure

def reference(width):
    points=[[0.,0.] for _ in range(14)];points[13]=[10.,20.];points[7]=[10.+width,20.]
    return dict(vision=dict(regions=dict(outerLips=points)))

class LowerSupport(unittest.TestCase):
    def test_registration_recovers_only_the_measured_crown(self):
        arch=dict(sourceMouthWidth=138.56773552838604,incisalY=.21195086053937456,visibleHeight=.020947940213633248)
        before=copy.deepcopy(arch)
        with self.assertRaises(OralMeasurementFailure) as caught:
            lower_arch_render_support(arch,reference(math.hypot(120.609375,.84375)))
        e=caught.exception.evidence
        self.assertGreater(e['measuredCrownPixels'],2.5)
        self.assertLess(e['uncalibratedExposedCrownPixels'],1.1)
        self.assertGreater(e['estimatedExposedCrownPixels'],2.5)
        self.assertLess(e['estimatedExposedCrownPixels'],2.6)
        self.assertLess(e['fullySupportedCrownPixels'],2.5)
        self.assertEqual(e['minimumVisiblePixels'],2.5)
        self.assertFalse(e['sourceCrownResized'])
        self.assertFalse(e['visualAccepted']);self.assertEqual(arch,before)

    def test_sufficient_source_passes_without_changing_its_dimensions(self):
        arch=dict(sourceMouthWidth=140.,incisalY=.2,visibleHeight=.06)
        e=lower_arch_render_support(arch,reference(120.))
        self.assertAlmostEqual(e['estimatedExposedCrownPixels'],7.2)
        self.assertTrue(e['necessaryConditionOnly']);self.assertTrue(e['archiveCoordinatesChanged'])
        self.assertEqual(arch,dict(sourceMouthWidth=140.,incisalY=.2,visibleHeight=.06))

    def test_native_frame_not_material_photo_width_controls_visibility(self):
        arch=dict(sourceMouthWidth=280.,incisalY=.2,visibleHeight=.03)
        with self.assertRaises(OralMeasurementFailure):lower_arch_render_support(arch,reference(80.))
        result=lower_arch_render_support(arch,reference(200.))
        self.assertAlmostEqual(result['estimatedExposedCrownPixels'],6.)

    def test_old_minimum_is_retained_in_output_pixels_without_relaxation(self):
        threshold=2.5/120. + 2*ORAL_ATLAS_INTERVAL
        with self.assertRaises(OralMeasurementFailure):
            lower_arch_render_support(dict(sourceMouthWidth=120.,incisalY=.2,visibleHeight=threshold-1e-8),reference(120.))
        result=lower_arch_render_support(dict(sourceMouthWidth=120.,incisalY=.2,visibleHeight=threshold+1e-8),reference(120.))
        self.assertGreaterEqual(result['fullySupportedCrownPixels'],2.5)

    def test_bilinear_core_bound_holds_across_all_subtexel_phases(self):
        # A synthetic measured enamel interval, with outside texels treated as
        # unknown. The fully supported linear interpolation lies between its
        # first and last enamel sample centres. Exercise independent phases.
        for height_steps in [0, .2, 1, 1.9, 2, 2.1, 3.7, 9.2, 15]:
            for phase in [i/101 for i in range(101)]:
                centres=[i+phase for i in range(-1,18) if 0 <= i+phase <= height_steps]
                actual=max(centres)-min(centres) if centres else 0
                bound=supported_crown_height(height_steps*ORAL_ATLAS_INTERVAL)/ORAL_ATLAS_INTERVAL
                self.assertLessEqual(bound,actual+1e-12)

    def test_invalid_measurements_never_become_passes(self):
        for width,height in [(0,.06),(140,0),(140,float('nan')),(float('inf'),.06)]:
            with self.assertRaises(ValueError):
                lower_arch_render_support(dict(sourceMouthWidth=width,incisalY=.2,visibleHeight=height),reference(120.))

    def test_contract_still_matches_the_reader_source(self):
        # Fail explicitly on a consumer change; this is not a tunable cosmetic
        # gain. The real V1 render comparison is retained with the experiment.
        base=ROOT.parents[1]/'packages/queen-client/src/head/stable-appearance'
        renderer=(base/'MouthBankRenderer.mjs').read_text()
        reveal=(base/'oral-refinements.mjs').read_text()
        self.assertTrue('128.5+127.*clamp(t,0.,1.)' in renderer, 'V1 oral atlas interval changed')
        self.assertIn('/.65',renderer)
        self.assertIn('lower.head[1]+=.025*open*open*(3-2*open)',renderer)
        self.assertIn('this.#portraitRefinements.oralSpace?1.25:1',renderer)
        self.assertIn('enabled ? .010 * t * t * (3 - 2 * t) : 0',reveal)

if __name__=='__main__':unittest.main()
