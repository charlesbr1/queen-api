import copy
import math
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from expression_measurements import measure_blink, require_blink, require_mouth


def eyes(left=1, right=1):
    def polygon(height):
        return [[0, 0], [20, -12 * height], [40, -12 * height],
                [60, 0], [40, 3 * height], [20, 3 * height]]
    return {'regions': {'leftEye': polygon(left), 'rightEye': polygon(right)}}


class ExpressionMeasurements(unittest.TestCase):
    def test_narrow_synthetic_lash_bands_count_as_closed(self):
        for left, right in [(.20, .25), (.30, .34)]:
            anchor, expression = eyes(), eyes(left, right)
            report = require_blink(anchor, expression, 1)
            self.assertTrue(report['accepted'])
            self.assertLessEqual(max(report['normalizedAperture']), .075)
            with self.assertRaises(ValueError): require_blink(anchor, anchor, 1)

    def test_half_open_and_winking_eyes_cannot_pass_as_fully_closed(self):
        # Include narrow eyes whose absolute area alone would pass the cap.
        for opening in [.45, .7, 1, 1.4]:
            for left, right in [(opening*.5, opening*.5), (opening*.41, opening*.41),
                                (opening*.1, opening), (opening, opening*.1)]:
                with self.assertRaises(ValueError): require_blink(eyes(opening, opening), eyes(left, right), 1)

    def test_open_mouth_requires_visible_gap_and_native_change(self):
        def mouth(height):
            return {'regions': {'innerLips': eyes(height)['regions']['leftEye']}}
        self.assertTrue(require_mouth(mouth(.05), mouth(1), 1)['accepted'])
        for start, end in [(.05,.05), (.05,.3), (1,1)]:
            with self.assertRaises(ValueError): require_mouth(mouth(start), mouth(end), 1)
        for amount in [0,2,float('nan')]:
            with self.assertRaises(ValueError): require_mouth(mouth(.05), mouth(1), amount)

    def ambiguous(self):
        return {
            'anchor': eyes(1.6, 1.6),
            'expression': eyes(.52, .51),
            'secondary': [
                {'faces': 1, 'eyeAperture': [.20, .21], 'blinkCoefficients': [.10, .10]},
                {'faces': 1, 'eyeAperture': [.020, .025], 'blinkCoefficients': [.80, .82]},
            ],
        }

    def test_independent_native_contours_confirm_closed_lash_band(self):
        f = self.ambiguous()
        with self.assertRaises(ValueError): require_blink(f['anchor'], f['expression'], 1)
        report = require_blink(f['anchor'], f['expression'], 1, f['secondary'])
        self.assertEqual(report['acceptance'], 'corroborated-native-closed-lash-band')
        self.assertEqual(report['independentMeasurement']['expression'], f['secondary'][1])

    def test_ambiguous_closure_requires_two_independent_measurements(self):
        f = self.ambiguous()
        with self.assertRaises(ValueError): require_blink(f['anchor'], f['expression'], 1)
        report = require_blink(f['anchor'], f['expression'], 1, f['secondary'])
        self.assertEqual(report['acceptance'], 'corroborated-native-closed-lash-band')
        for eye in range(2):
            partial = copy.deepcopy(f['secondary'])
            partial[1]['eyeAperture'][eye] = .08
            with self.assertRaises(ValueError): require_blink(f['anchor'], f['expression'], 1, partial)
        # A relative opening beyond the primary gate is still rejected even
        # when a conflicting secondary measurement reports a closed eye.
        with self.assertRaises(ValueError): require_blink(eyes(), eyes(.41, .41), 1, f['secondary'])

    def test_independent_confirmation_never_accepts_partial_or_unchanged_eye(self):
        f = self.ambiguous()
        for amount, expression in [(.5, f['expression']), (1, f['anchor'])]:
            with self.assertRaises(ValueError): require_blink(f['anchor'], expression, amount, f['secondary'])

    def test_independent_confirmation_requires_two_closed_observable_eyes(self):
        f = self.ambiguous()
        mutations = [lambda s:s[1]['eyeAperture'].__setitem__(0,.12),
                     lambda s:s[1]['blinkCoefficients'].__setitem__(1,.2),
                     lambda s:s[0]['blinkCoefficients'].__setitem__(1,.5),
                     lambda s:s[0]['eyeAperture'].__setitem__(0,.01),
                     lambda s:s[1].__setitem__('faces',2),
                     lambda s:s[1]['eyeAperture'].__setitem__(0,float('nan')),
                     lambda s:s[1].__setitem__('blinkCoefficients',[])]
        for mutate in mutations:
            secondary = copy.deepcopy(f['secondary']); mutate(secondary)
            with self.assertRaises(ValueError): require_blink(f['anchor'], f['expression'], 1, secondary)

    def test_closed_lash_band_on_wide_eyes(self):
        anchor, expression = eyes(1.4, 1.4), eyes(.30, .37)
        self.assertTrue(require_blink(anchor, expression, 1)['accepted'])
        self.assertFalse(measure_blink(anchor, expression, .5)['accepted'])
        self.assertFalse(measure_blink(anchor, anchor, 1)['accepted'])

    def test_closed_and_partial_have_distinct_acceptance(self):
        self.assertTrue(require_blink(eyes(), eyes(.08, .10), 1)['accepted'])
        self.assertTrue(require_blink(eyes(), eyes(.51, .48), .5)['accepted'])
        for actual in [eyes(.8, .8), eyes(.1, .1), eyes(.5, .95)]:
            self.assertFalse(measure_blink(eyes(), actual, .5)['accepted'])
            with self.assertRaises(ValueError): require_blink(eyes(), actual, .5)

    def test_pose_translation_scale_and_roll_do_not_change_gate(self):
        frame = eyes(.45, .52)
        moved = copy.deepcopy(frame)
        for polygon in moved['regions'].values():
            for p in polygon:
                x, y = p
                p[:] = [103 + 2.3 * (x * math.cos(.7) - y * math.sin(.7)),
                        201 + 2.3 * (x * math.sin(.7) + y * math.cos(.7))]
        a, b = measure_blink(eyes(), frame, .5), measure_blink(eyes(), moved, .5)
        self.assertEqual(a['accepted'], b['accepted'])
        for x, y in zip(a['relativeAperture'], b['relativeAperture']): self.assertAlmostEqual(x, y)

    def test_unobservable_or_nonfinite_eyes_are_not_accepted(self):
        with self.assertRaises(ValueError): require_blink(eyes(0, 1), eyes(.1, .1), 1)
        bad = eyes(); bad['regions']['rightEye'][2][0] = float('nan')
        with self.assertRaises(ValueError): require_blink(eyes(), bad, 1)


if __name__ == '__main__': unittest.main()
